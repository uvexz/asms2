package agent

import (
	"bufio"
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"encoding/pem"
	"errors"
	"io"
	"log"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	esmtp "github.com/emersion/go-smtp"
	dkim "github.com/toorop/go-dkim"
)

func makeDSNMessage(finalRecipient, statusCode, action string) string {
	boundary := "b-dsn-test"
	return strings.Join([]string{
		"From: Mail Delivery System <Mailer-Daemon@remote.test>",
		"To: <postmaster@example.com>",
		"Subject: Undelivered Mail Returned to Sender",
		"Content-Type: multipart/report; report-type=delivery-status; boundary=\"" + boundary + "\"",
		"",
		"--" + boundary,
		"Content-Type: text/plain; charset=utf-8",
		"",
		"This is a bounce report.",
		"--" + boundary,
		"Content-Type: message/delivery-status",
		"",
		"Reporting-MTA: dns; mx.remote.test",
		"",
		"Final-Recipient: rfc822; " + finalRecipient,
		"Action: " + action,
		"Status: " + statusCode,
		"",
		"--" + boundary + "--",
		"",
	}, "\r\n")
}

func makeOOOMessage() string {
	return strings.Join([]string{
		"From: Bob <bob@target.test>",
		"To: bounces+someone@example.com",
		"Auto-Submitted: auto-replied",
		"Subject: Out of office",
		"",
		"I am on vacation until next week.",
		"",
	}, "\r\n")
}

func setupDynForTest(t *testing.T, m *Manager, webhookURL string) {
	t.Helper()
	if webhookURL == "" {
		webhookURL = "https://app.example.com/api/webhooks/vps/ep1"
	}
	_, err := m.UpdateDynamicConfig(ConfigUpdateRequest{
		Version:        1,
		WebhookURL:     webhookURL,
		WebhookSecret:  "wh-secret-123456",
		PublicHostname: "mail.example.com",
		Domains:        []string{"example.com"},
	})
	if err != nil {
		t.Fatal(err)
	}
}

func readSpoolJobKinds(t *testing.T, dir string) map[string]int {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	kinds := map[string]int{}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(dir, e.Name()))
		if err != nil {
			t.Fatal(err)
		}
		var job WebhookJob
		if err := json.Unmarshal(raw, &job); err == nil {
			kinds[job.Kind]++
		}
	}
	return kinds
}

func TestOversizeSMTPReturns552OverWire(t *testing.T) {
	m := newTestManager(t, StaticConfig{})
	setupDynForTest(t, m, "")
	srv := NewSMTPServer(m, m.static)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go func() { _ = srv.Serve(ln) }()
	defer func() { _ = srv.Close() }()

	conn, err := net.DialTimeout("tcp", ln.Addr().String(), 3*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(15 * time.Second))
	br := bufio.NewReader(conn)
	readReply := func() string {
		var last string
		for {
			l, err := br.ReadString('\n')
			if err != nil {
				t.Fatalf("smtp read err: %v last=%q", err, last)
			}
			l = strings.TrimRight(l, "\r\n")
			last = l
			if len(l) >= 3 && (len(l) == 3 || l[3] == ' ') {
				return l
			}
		}
	}
	if l := readReply(); !strings.HasPrefix(l, "220 ") {
		t.Fatalf("banner: %s", l)
	}
	_, _ = io.WriteString(conn, "EHLO sender.test\r\n")
	if l := readReply(); !strings.HasPrefix(l, "250 ") {
		t.Fatalf("ehlo: %s", l)
	}
	_, _ = io.WriteString(conn, "MAIL FROM:<big@outside.test>\r\n")
	if l := readReply(); !strings.HasPrefix(l, "250 ") {
		t.Fatalf("mail from: %s", l)
	}
	_, _ = io.WriteString(conn, "RCPT TO:<user@example.com>\r\n")
	if l := readReply(); !strings.HasPrefix(l, "250 ") {
		t.Fatalf("rcpt: %s", l)
	}
	_, _ = io.WriteString(conn, "DATA\r\n")
	if l := readReply(); !strings.HasPrefix(l, "354 ") {
		t.Fatalf("data cmd: %s", l)
	}
	// 使用 76 字节正常行（带 CRLF），确保触发的是 3.5MB 字节上限而非单行长度上限
	lineBuf := bytes.Repeat([]byte("A"), 76)
	var payload bytes.Buffer
	for payload.Len() < maxInboundRawBytes+4096 {
		payload.Write(lineBuf)
		payload.WriteString("\r\n")
	}
	if _, err := conn.Write(payload.Bytes()); err != nil {
		t.Fatal(err)
	}
	_, _ = io.WriteString(conn, "\r\n.\r\n")
	if l := readReply(); !strings.HasPrefix(l, "552 ") {
		t.Fatalf("expected 552 for oversize DATA, got: %s", l)
	}
}

func TestBounceAddressDSNvsOOOAndSpoof(t *testing.T) {
	m := newTestManager(t, StaticConfig{})
	setupDynForTest(t, m, "")
	validBounceRcpt := "bounces+vps_" + strings.Repeat("ab", 12) + "@example.com"

	runInbound := func(envFrom, rcpt, raw string) error {
		s := &inboundSession{m: m}
		_ = s.Mail(envFrom, nil)
		if err := s.Rcpt(rcpt, nil); err != nil {
			return err
		}
		return s.Data(strings.NewReader(raw))
	}

	// 1. OOO 自动回复（即使 envelope from 为空也带 Auto-Submitted: auto-replied）-> 普通入站，0 个 status
	if err := runInbound("", validBounceRcpt, makeOOOMessage()); err != nil {
		t.Fatal(err)
	}
	kinds := readSpoolJobKinds(t, m.webhookDir())
	if kinds["inbound"] != 1 || kinds["status"] != 0 {
		t.Fatalf("OOO must be inbound only, got %v", kinds)
	}

	// 2. 普通来信/伪造头欺骗（非空 envelope sender 带 X-Failed-Recipients）-> 普通入站，不伪造退信
	spoof := "From: evil@outside.test\r\nSubject: Hello\r\nX-Failed-Recipients: a@b.test\r\nContent-Type: text/plain\r\n\r\nnormal body\r\n"
	if err := runInbound("evil@outside.test", validBounceRcpt, spoof); err != nil {
		t.Fatal(err)
	}
	kinds = readSpoolJobKinds(t, m.webhookDir())
	if kinds["inbound"] != 2 || kinds["status"] != 0 {
		t.Fatalf("spoofed header from non-null sender must not bounce, got %v", kinds)
	}

	// 3. DSN Action: delayed (4.x) -> 延迟通知不是退信
	delayDSN := makeDSNMessage("bob@target.test", "4.4.1", "delayed")
	if err := runInbound("", validBounceRcpt, delayDSN); err != nil {
		t.Fatal(err)
	}
	kinds = readSpoolJobKinds(t, m.webhookDir())
	if kinds["status"] != 0 {
		t.Fatalf("delayed DSN must not mark bounced, got %v", kinds)
	}

	// 4. 真实 DSN Action: failed -> 1 个 status(bounced)，不新增 inbound
	failedDSN := makeDSNMessage("bob@target.test", "5.1.1", "failed")
	if err := runInbound("", validBounceRcpt, failedDSN); err != nil {
		t.Fatal(err)
	}
	kinds = readSpoolJobKinds(t, m.webhookDir())
	if kinds["status"] != 1 || kinds["inbound"] != 3 {
		t.Fatalf("permanent DSN must produce exactly 1 status and no new inbound, got %v", kinds)
	}

	// 5. 顶层 Content-Type: message/delivery-status（非 multipart 封装）同样可识别 Action: failed
	topLevelDSN := strings.Join([]string{
		"From: Mailer-Daemon@remote.test",
		"To: bounces@example.com",
		"Content-Type: message/delivery-status",
		"",
		"Reporting-MTA: dns; mx.remote.test",
		"",
		"Final-Recipient: rfc822; bob@target.test",
		"Action: failed",
		"Status: 5.1.2",
		"",
	}, "\r\n")
	if err := runInbound("", validBounceRcpt, topLevelDSN); err != nil {
		t.Fatal(err)
	}
	kinds = readSpoolJobKinds(t, m.webhookDir())
	if kinds["status"] != 2 || kinds["inbound"] != 3 {
		t.Fatalf("top-level delivery-status failed DSN not detected, got %v", kinds)
	}
}

func TestWebhookDLQReplayRetryAfterAndTTL(t *testing.T) {
	mode := "400"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		switch mode {
		case "400":
			w.WriteHeader(400)
		case "401":
			w.WriteHeader(401)
		case "429":
			w.Header().Set("Retry-After", "120")
			w.WriteHeader(429)
		default:
			w.WriteHeader(200)
		}
	}))
	defer srv.Close()

	m := newTestManager(t, StaticConfig{})
	setupDynForTest(t, m, srv.URL)

	// 400 直接进死信
	_ = m.enqueueStatusWebhook("vps_aaaaaaaaaaaaaaaaaaaaaaaa", "failed", "x")
	m.syncWebhooksOnce(context.Background(), 8)
	if m.pendingWebhookCount() != 0 {
		t.Fatalf("400 should move to DLQ immediately, pending=%d", m.pendingWebhookCount())
	}
	entries, _ := os.ReadDir(m.webhookDeadDir())
	if len(entries) != 1 {
		t.Fatalf("expected 1 dead letter file, got %d", len(entries))
	}

	// 切回 200 后重放死信 -> 正常投递清空死信
	mode = "200"
	n, err := m.ReplayDeadWebhooks()
	if err != nil || n != 1 {
		t.Fatalf("replay n=%d err=%v", n, err)
	}
	if m.pendingWebhookCount() != 1 {
		t.Fatal("replayed task should be active")
	}
	m.syncWebhooksOnce(context.Background(), 8)
	if m.pendingWebhookCount() != 0 {
		t.Fatal("replayed task should drain on 200")
	}

	// 429 Retry-After 生效
	mode = "429"
	_ = m.enqueueStatusWebhook("vps_bbbbbbbbbbbbbbbbbbbbbbbb", "delivered", "")
	m.syncWebhooksOnce(context.Background(), 8)
	m.mu.Lock()
	var nextAt int64
	for _, meta := range m.webhookMeta {
		nextAt = meta.NextAttemptAt
	}
	m.mu.Unlock()
	if delta := nextAt - time.Now().Unix(); delta < 100 {
		t.Fatalf("expected Retry-After 120s honored, got delta=%d", delta)
	}
	// 清理该任务文件避免干扰后续
	m.mu.Lock()
	for id := range m.webhookMeta {
		_ = os.Remove(m.webhookJobFile(id))
		m.removeWebhookMetaLocked(id)
	}
	m.mu.Unlock()

	// 401 不立即死信，但超过 TTL 后转死信
	mode = "401"
	_ = m.enqueueStatusWebhook("vps_cccccccccccccccccccccccc", "delivered", "")
	m.syncWebhooksOnce(context.Background(), 8)
	if m.pendingWebhookCount() != 1 {
		t.Fatal("401 should stay active for retry within TTL")
	}
	m.mu.Lock()
	for id := range m.webhookMeta {
		raw, err := os.ReadFile(m.webhookJobFile(id))
		if err != nil {
			continue
		}
		var job WebhookJob
		_ = json.Unmarshal(raw, &job)
		job.CreatedAt = time.Now().Add(-webhookRetryTTL - time.Minute).Unix()
		job.NextAttemptAt = time.Now().Add(-time.Second).Unix()
		rawNew, _ := json.Marshal(job)
		_ = os.WriteFile(m.webhookJobFile(id), rawNew, 0o600)
		meta := m.webhookMeta[id]
		meta.NextAttemptAt = job.NextAttemptAt
		meta.CreatedAt = job.CreatedAt
		m.webhookMeta[id] = meta
	}
	m.mu.Unlock()
	m.syncWebhooksOnce(context.Background(), 8)
	if m.pendingWebhookCount() != 0 {
		t.Fatal("expired 401 task should move to DLQ after TTL")
	}
}

func TestDomainAllowlistLifecycleAndPersistence(t *testing.T) {
	m := newTestManager(t, StaticConfig{PublicHostname: "mail.example.com"})
	setupDynForTest(t, m, "")
	if _, err := m.ensureDomain("Example.com"); err != nil {
		t.Fatal(err)
	}
	if !m.IsDomainAllowed("example.com") || !m.DomainAllowedForSend("example.com") {
		t.Fatal("newly created domain should be in allowlist")
	}

	// 停用后本地 domain 文件仍在，但 SMTP 与发件均不允许
	if _, err := m.SetDomainDisabled("example.com", true); err != nil {
		t.Fatal(err)
	}
	if m.IsDomainAllowed("example.com") || m.DomainAllowedForSend("example.com") {
		t.Fatal("disabled domain must not be allowed for SMTP or send")
	}
	if _, err := m.enqueueOutbound(OutboundMessage{
		From:           EmailAddress{Address: "a@example.com"},
		To:             []EmailAddress{{Address: "b@target.test"}},
		Text:           "x",
		IdempotencyKey: "send-from-disabled",
	}); err == nil {
		t.Fatal("send from disabled domain must be rejected")
	}

	// 重启后不复活（AllowlistInitialized 已置位）
	m2, err := LoadManager(StaticConfig{DataDir: m.dataDir, APIToken: m.static.APIToken})
	if err != nil {
		t.Fatal(err)
	}
	if m2.IsDomainAllowed("example.com") {
		t.Fatal("disabled domain must stay disallowed after restart")
	}

	// 删除幂等 + 路径穿越拒绝
	if err := m2.DeleteDomain("example.com"); err != nil {
		t.Fatal(err)
	}
	if err := m2.DeleteDomain("example.com"); err != nil {
		t.Fatal(err)
	}
	if _, err := m2.GetDomain("example.com"); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected not exist after delete, got %v", err)
	}
	if _, err := m2.GetDomain("../outbound/anything"); !errors.Is(err, ErrInvalidDomain) {
		t.Fatalf("expected ErrInvalidDomain for traversal, got %v", err)
	}
}

type flexibleResolver struct {
	mx    map[string][]*net.MX
	mxErr map[string]error
	txt   map[string][]string
}

func (f *flexibleResolver) LookupMX(_ context.Context, name string) ([]*net.MX, error) {
	if err := f.mxErr[name]; err != nil {
		return nil, err
	}
	return f.mx[name], nil
}

func (f *flexibleResolver) LookupTXT(_ context.Context, name string) ([]string, error) {
	return f.txt[name], nil
}

func TestOutboundProgressPersistedAcrossDomainsAndRestart(t *testing.T) {
	m := newTestManager(t, StaticConfig{})
	setupDynForTest(t, m, "")
	if _, err := m.ensureDomain("from.test"); err != nil {
		t.Fatal(err)
	}
	m.resolver = &flexibleResolver{mx: map[string][]*net.MX{
		"d1.test": {{Host: "mx1.d1.test", Pref: 10}},
		"d2.test": {{Host: "mx2.d2.test", Pref: 10}},
	}}

	var mu sync.Mutex
	d1Deliveries := 0
	m.deliverMX = func(_ context.Context, mxHost, port, helo, bounceFrom string, rcpts []string, rawMIME []byte) mxResult {
		mu.Lock()
		defer mu.Unlock()
		if mxHost == "mx1.d1.test" {
			d1Deliveries++
			return mxResult{Delivered: rcpts}
		}
		return mxResult{Err: errors.New("451 mx2 temporary failure")}
	}

	_, err := m.enqueueOutbound(OutboundMessage{
		From:           EmailAddress{Address: "sender@from.test"},
		To:             []EmailAddress{{Address: "u1@d1.test"}, {Address: "u2@d2.test"}},
		Text:           "body",
		IdempotencyKey: "cross-domain-key-1",
	})
	if err != nil {
		t.Fatal(err)
	}
	m.syncOutboundOnce(context.Background(), 8)

	// 磁盘上的 d1 收件人已持久化为 delivered
	m.mu.Lock()
	var queuedID string
	for id := range m.outboundMeta {
		queuedID = id
	}
	m.mu.Unlock()
	job1, err := m.readOutboundJob(queuedID)
	if err != nil {
		t.Fatal(err)
	}
	if job1.Status != "queued" || job1.Recipients["u1@d1.test"] != "delivered" || job1.Recipients["u2@d2.test"] != "pending" {
		t.Fatalf("unexpected persisted progress: %+v", job1)
	}
	if d1Deliveries != 1 {
		t.Fatalf("expected 1 delivery to d1, got %d", d1Deliveries)
	}

	// 模拟进程重启：重新 LoadManager，d2 恢复成功；u1 绝不能收到第二封
	m2, err := LoadManager(StaticConfig{DataDir: m.dataDir, APIToken: m.static.APIToken})
	if err != nil {
		t.Fatal(err)
	}
	m2.resolver = m.resolver
	var d1AfterRestart int
	m2.deliverMX = func(_ context.Context, mxHost, port, helo, bounceFrom string, rcpts []string, rawMIME []byte) mxResult {
		if mxHost == "mx1.d1.test" {
			d1AfterRestart++
		}
		return mxResult{Delivered: rcpts}
	}
	jobReloaded, err := m2.readOutboundJob(queuedID)
	if err != nil {
		t.Fatal(err)
	}
	m2.processOutboundJob(context.Background(), jobReloaded)
	if d1AfterRestart != 0 {
		t.Fatalf("d1 recipient must NOT be re-sent after restart, got %d extra deliveries", d1AfterRestart)
	}
	jobFinal, _ := m2.readOutboundJob(queuedID)
	if jobFinal.Status != "delivered" || !jobFinal.StatusNotified {
		t.Fatalf("expected final delivered statusNotified, got %+v", jobFinal)
	}
	if _, err := os.Stat(m2.outboundEMLFile(queuedID)); !os.IsNotExist(err) {
		t.Fatal("eml file should be removed after completion")
	}
}

func TestStatusWebhookNotifyRetryDoesNotResendMail(t *testing.T) {
	m := newTestManager(t, StaticConfig{})
	setupDynForTest(t, m, "")
	_, _ = m.ensureDomain("from.test")
	m.resolver = &flexibleResolver{mx: map[string][]*net.MX{"t.test": {{Host: "mx.t.test", Pref: 10}}}}

	deliverCalls := 0
	m.deliverMX = func(_ context.Context, mxHost, port, helo, bounceFrom string, rcpts []string, rawMIME []byte) mxResult {
		deliverCalls++
		return mxResult{Delivered: rcpts}
	}
	// 让 Webhook 磁盘预算为 1 字节 -> 状态 Webhook 入队失败
	m.mu.Lock()
	m.static.WebhookMaxBytes = 1
	m.mu.Unlock()

	job, err := m.enqueueOutbound(OutboundMessage{
		From:           EmailAddress{Address: "a@from.test"},
		To:             []EmailAddress{{Address: "b@t.test"}},
		Text:           "x",
		IdempotencyKey: "notify-retry-key",
	})
	if err != nil {
		t.Fatal(err)
	}
	m.syncOutboundOnce(context.Background(), 8)
	diskJob, _ := m.readOutboundJob(job.ID)
	if diskJob.Status != "delivered" || diskJob.StatusNotified {
		t.Fatalf("expected delivered status persisted despite webhook failure, got %+v", diskJob)
	}
	if _, err := os.Stat(m.outboundEMLFile(job.ID)); !os.IsNotExist(err) {
		t.Fatal("eml should be removed after terminal status persisted")
	}

	// 恢复预算并把补发时间提前到现在，跑队列：只补状态 Webhook，不重发邮件
	m.mu.Lock()
	m.static.WebhookMaxBytes = 10 << 30
	m.mu.Unlock()
	diskJob.NextAttemptAt = time.Now().Unix()
	_ = m.saveOutboundProgress(diskJob)
	m.syncOutboundOnce(context.Background(), 8)

	if deliverCalls != 1 {
		t.Fatalf("mail must not be resent when retrying status webhook, deliverCalls=%d", deliverCalls)
	}
	finalJob, _ := m.readOutboundJob(job.ID)
	if !finalJob.StatusNotified {
		t.Fatal("StatusNotified should be true after retry")
	}
	if got := readSpoolJobKinds(t, m.webhookDir())["status"]; got != 1 {
		t.Fatalf("expected 1 status webhook spooled, got %d", got)
	}
}

func TestMXLookupErrorsNullMXAndNXDomainFallback(t *testing.T) {
	runCase := func(name string, resolver DNSResolver) (OutboundJob, string) {
		m := newTestManager(t, StaticConfig{})
		setupDynForTest(t, m, "")
		_, _ = m.ensureDomain("from.test")
		m.resolver = resolver
		seenMXHost := ""
		m.deliverMX = func(_ context.Context, mxHost, port, helo, bounceFrom string, rcpts []string, rawMIME []byte) mxResult {
			seenMXHost = mxHost
			return mxResult{Delivered: rcpts}
		}
		job, err := m.enqueueOutbound(OutboundMessage{
			From:           EmailAddress{Address: "a@from.test"},
			To:             []EmailAddress{{Address: "user@" + name}},
			Text:           "x",
			IdempotencyKey: "mx-case-" + name,
		})
		if err != nil {
			t.Fatal(err)
		}
		m.syncOutboundOnce(context.Background(), 8)
		disk, _ := m.readOutboundJob(job.ID)
		return disk, seenMXHost
	}

	// DNS 临时超时：不能回退 A 记录直投，保持 queued 稍后重试
	dnsTimeout := &net.DNSError{Err: "timeout", Name: "timeout.test", IsTimeout: true}
	j1, mxHost1 := runCase("timeout.test", &flexibleResolver{mxErr: map[string]error{"timeout.test": dnsTimeout}})
	if j1.Status != "queued" || mxHost1 != "" || j1.Recipients["user@timeout.test"] != "pending" {
		t.Fatalf("temporary DNS failure must retry without A fallback, got status=%s mxHost=%s", j1.Status, mxHost1)
	}

	// Null MX：立即 bounced，不等 24h
	j2, mxHost2 := runCase("nullmx.test", &flexibleResolver{mx: map[string][]*net.MX{"nullmx.test": {{Host: ".", Pref: 0}}}})
	if j2.Status != "bounced" || mxHost2 != "" || j2.Recipients["user@nullmx.test"] != "bounced" {
		t.Fatalf("Null MX must bounce immediately, got %+v mxHost=%s", j2, mxHost2)
	}

	// NXDOMAIN（IsNotFound）：按 RFC 5321 回退域名 A/AAAA 投递
	j3, mxHost3 := runCase("nomx.test", &flexibleResolver{mxErr: map[string]error{"nomx.test": &net.DNSError{Err: "no such host", IsNotFound: true}}})
	if j3.Status != "delivered" || mxHost3 != "nomx.test" {
		t.Fatalf("NXDOMAIN should fall back to domain A, got status=%s mxHost=%s", j3.Status, mxHost3)
	}
}

func genTestTLSFiles(t *testing.T, hostIP net.IP) (certFile, keyFile string, pool *x509.CertPool) {
	t.Helper()
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	tmpl := &x509.Certificate{
		SerialNumber:          big.NewInt(1),
		Subject:               pkix.Name{CommonName: "127.0.0.1"},
		NotBefore:             time.Now().Add(-time.Hour),
		NotAfter:              time.Now().Add(24 * time.Hour),
		IPAddresses:           []net.IP{hostIP},
		KeyUsage:              x509.KeyUsageDigitalSignature | x509.KeyUsageKeyEncipherment,
		ExtKeyUsage:           []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		BasicConstraintsValid: true,
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &priv.PublicKey, priv)
	if err != nil {
		t.Fatal(err)
	}
	certFile = filepath.Join(t.TempDir(), "cert.pem")
	keyFile = filepath.Join(t.TempDir(), "key.pem")
	certPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
	ecDER, _ := x509.MarshalECPrivateKey(priv)
	keyPEM := pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: ecDER})
	if err := os.WriteFile(certFile, certPEM, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(keyFile, keyPEM, 0o600); err != nil {
		t.Fatal(err)
	}
	cert, _ := x509.ParseCertificate(der)
	pool = x509.NewCertPool()
	pool.AddCert(cert)
	return certFile, keyFile, pool
}

type tlsTrackingBackend struct {
	mu            sync.Mutex
	tlsCount      int
	plainCount    int
	tlsMessages   int
	plainMessages int
}

func (b *tlsTrackingBackend) NewSession(c *esmtp.Conn) (esmtp.Session, error) {
	isTLS := false
	if c != nil {
		_, isTLS = c.TLSConnectionState()
	}
	return &tlsTrackingSession{b: b, isTLS: isTLS}, nil
}

type tlsTrackingSession struct {
	b     *tlsTrackingBackend
	isTLS bool
}

func (s *tlsTrackingSession) Reset()        {}
func (s *tlsTrackingSession) Logout() error { return nil }
func (s *tlsTrackingSession) Mail(string, *esmtp.MailOptions) error {
	return nil
}
func (s *tlsTrackingSession) Rcpt(string, *esmtp.RcptOptions) error { return nil }
func (s *tlsTrackingSession) Data(r io.Reader) error {
	_, _ = io.ReadAll(r)
	s.b.mu.Lock()
	if s.isTLS {
		s.b.tlsMessages++
	} else {
		s.b.plainMessages++
	}
	s.b.mu.Unlock()
	return nil
}

func startTLSMXServer(t *testing.T, certFile, keyFile string, b *tlsTrackingBackend) (port string, cleanup func()) {
	t.Helper()
	cert, err := tls.LoadX509KeyPair(certFile, keyFile)
	if err != nil {
		t.Fatal(err)
	}
	srv := esmtp.NewServer(b)
	srv.TLSConfig = &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS12}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go func() { _ = srv.Serve(ln) }()
	_, p, _ := net.SplitHostPort(ln.Addr().String())
	return p, func() { _ = srv.Close() }
}

func TestOutboundSTARTTLSRealTLSAndNoPlaintextDowngrade(t *testing.T) {
	// A: 信任自签证书 -> 通过加密 TLS 会话送达
	certFile, keyFile, pool := genTestTLSFiles(t, net.IPv4(127, 0, 0, 1))
	b := &tlsTrackingBackend{}
	port, cleanup := startTLSMXServer(t, certFile, keyFile, b)
	defer cleanup()

	m := newTestManager(t, StaticConfig{})
	setupDynForTest(t, m, "")
	_, _ = m.ensureDomain("from.test")
	m.smtpPort = port
	m.outboundRootCAs = pool
	m.resolver = &flexibleResolver{mx: map[string][]*net.MX{"target.test": {{Host: "127.0.0.1", Pref: 10}}}}

	job, err := m.enqueueOutbound(OutboundMessage{
		From:           EmailAddress{Address: "a@from.test"},
		To:             []EmailAddress{{Address: "bob@target.test"}},
		Text:           "encrypted hello",
		IdempotencyKey: "tls-success-key",
	})
	if err != nil {
		t.Fatal(err)
	}
	m.syncOutboundOnce(context.Background(), 8)
	b.mu.Lock()
	tlsMsgs, plainMsgs := b.tlsMessages, b.plainMessages
	b.mu.Unlock()
	if tlsMsgs != 1 || plainMsgs != 0 {
		t.Fatalf("expected delivery over TLS session, got tls=%d plain=%d", tlsMsgs, plainMsgs)
	}
	dj, _ := m.readOutboundJob(job.ID)
	if dj.Status != "delivered" {
		t.Fatalf("expected delivered, got %+v", dj)
	}

	// B: 不信任自签证书 -> 拒绝向明文降级（防 MITM 伪造证书触发降级），任务保留重试且不发出 DATA
	b2 := &tlsTrackingBackend{}
	port2, cleanup2 := startTLSMXServer(t, certFile, keyFile, b2)
	defer cleanup2()
	m.smtpPort = port2
	m.outboundRootCAs = nil
	job2, err := m.enqueueOutbound(OutboundMessage{
		From:           EmailAddress{Address: "a@from.test"},
		To:             []EmailAddress{{Address: "bob2@target.test"}},
		Text:           "must not go plaintext",
		IdempotencyKey: "tls-no-downgrade-key",
	})
	if err != nil {
		t.Fatal(err)
	}
	m.syncOutboundOnce(context.Background(), 8)
	b2.mu.Lock()
	plainMsgs2 := b2.plainMessages
	tlsMsgs2 := b2.tlsMessages
	b2.mu.Unlock()
	if plainMsgs2 != 0 || tlsMsgs2 != 0 {
		t.Fatalf("expected no delivery on untrusted cert, got plain=%d tls=%d", plainMsgs2, tlsMsgs2)
	}
	dj2, err := m.readOutboundJob(job2.ID)
	if err != nil {
		t.Fatal(err)
	}
	if dj2.Status != "queued" || dj2.LastError == "" || dj2.Recipients["bob2@target.test"] != "pending" {
		t.Fatalf("expected queued with pending recipient and lastError after TLS failure, got %+v", dj2)
	}
}

func TestConcurrentConfigSyncAndSMTPSTARTTLSNoRace(t *testing.T) {
	certFile, keyFile, _ := genTestTLSFiles(t, net.IPv4(127, 0, 0, 1))
	m := newTestManager(t, StaticConfig{})
	cfg := m.static
	cfg.TLSCertFile = certFile
	cfg.TLSKeyFile = keyFile
	setupDynForTest(t, m, "")
	srv := NewSMTPServer(m, cfg)
	srv.ErrorLog = log.New(io.Discard, "", 0)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go func() { _ = srv.Serve(ln) }()
	defer func() { _ = srv.Close() }()

	h := NewHTTPHandler(m, cfg, func() {
		_ = RefreshSMTPSecurity(srv, m, cfg)
	})

	var wg sync.WaitGroup
	for g := 0; g < 4; g++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < 12; i++ {
				conn, err := net.DialTimeout("tcp", ln.Addr().String(), 2*time.Second)
				if err != nil {
					return
				}
				_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
				br := bufio.NewReader(conn)
				readLine := func() {
					_, _ = br.ReadString('\n')
				}
				readLine() // banner
				_, _ = io.WriteString(conn, "EHLO t.test\r\n")
				for {
					l, err := br.ReadString('\n')
					if err != nil || strings.HasPrefix(l, "250 ") {
						break
					}
				}
				_, _ = io.WriteString(conn, "STARTTLS\r\n")
				readLine() // 220
				tlsConn := tls.Client(conn, &tls.Config{InsecureSkipVerify: true, MinVersion: tls.VersionTLS12})
				if tlsConn.Handshake() == nil {
					_, _ = io.WriteString(tlsConn, "EHLO t.test\r\n")
					_, _ = bufio.NewReader(tlsConn).ReadString('\n')
				}
				_ = conn.Close()
			}
		}()
	}
	for i := 0; i < 10; i++ {
		body := `{"version":1,"webhookUrl":"https://app.example.com/api/webhooks/vps/ep1","webhookSecret":"wh-secret-123456","publicHostname":"mail.example.com","domains":["example.com"]}`
		req := httptest.NewRequest(http.MethodPut, "/v1/config", strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+m.static.APIToken)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("config update failed: %d %s", rec.Code, rec.Body.String())
		}
	}
	wg.Wait()
}

func TestHTTPValidationAuthRateLimitAndCRLFRejected(t *testing.T) {
	m := newTestManager(t, StaticConfig{})
	h := NewHTTPHandler(m, m.static, nil)
	token := m.static.APIToken

	putConfig := func(body string) int {
		req := httptest.NewRequest(http.MethodPut, "/v1/config", strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec.Code
	}
	base := `"webhookUrl":"https://app.example.com/hook","webhookSecret":"secret-12345678","publicHostname":"mail.example.com","domains":[]`
	if code := putConfig(`{"version":2,` + base + `}`); code != 400 {
		t.Fatalf("version 2 should be rejected, got %d", code)
	}
	httpNonLoopback := `{"version":1,"webhookUrl":"http://public.example.com/hook","webhookSecret":"secret-12345678","publicHostname":"mail.example.com","domains":[]}`
	if code := putConfig(httpNonLoopback); code != 400 {
		t.Fatalf("http non-loopback webhookUrl should be rejected, got %d", code)
	}
	httpLoopback := `{"version":1,"webhookUrl":"http://127.0.0.1:9000/hook","webhookSecret":"secret-12345678","publicHostname":"mail.example.com","domains":[]}`
	if code := putConfig(httpLoopback); code != 200 {
		t.Fatalf("http loopback webhookUrl should be allowed, got %d", code)
	}

	// CRLF 地址 / header key 注入拒绝
	sendCases := []string{
		`{"from":{"address":"a@example.com\r\nX-Inject: 1"},"to":[{"address":"b@t.test"}],"text":"x","idempotencyKey":"k-inject-1"}`,
		`{"from":{"address":"a@example.com"},"to":[{"address":"b@t.test"}],"headers":{"X-Good\r\nBcc":"evil@x.test"},"text":"x","idempotencyKey":"k-inject-2"}`,
	}
	for _, body := range sendCases {
		req := httptest.NewRequest(http.MethodPost, "/v1/send", strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for CRLF injection, got %d: %s", rec.Code, rec.Body.String())
		}
	}
	if m.pendingOutboundCount() != 0 {
		t.Fatal("injected messages must not be queued")
	}

	// 单 IP 连续 20 次失败鉴权后第 21 次 429
	remote := "203.0.113.55:4567"
	for i := 0; i < 20; i++ {
		req := httptest.NewRequest(http.MethodGet, "/v1/status", nil)
		req.RemoteAddr = remote
		req.Header.Set("Authorization", "Bearer wrong-token")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("attempt %d expected 401, got %d", i, rec.Code)
		}
	}
	req := httptest.NewRequest(http.MethodGet, "/v1/status", nil)
	req.RemoteAddr = remote
	req.Header.Set("Authorization", "Bearer wrong-token")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("21st failed auth expected 429, got %d", rec.Code)
	}
}

func TestValidHostnameRulesAndInlineMIME(t *testing.T) {
	valid := []string{"example.com", "mail.example.com.", "Example.COM", "example.xn--fiqs8s", "a-b.c-d.com"}
	invalid := []string{"a..b.com", ".example.com", "-a.com", "a.-b.com", "a.b-.com", "example", "a_b.example.com", "a.123", "a.c!"}
	for _, v := range valid {
		if !ValidHostname(v) {
			t.Errorf("expected valid: %s", v)
		}
	}
	for _, v := range invalid {
		if ValidHostname(v) {
			t.Errorf("expected invalid: %s", v)
		}
	}

	m := newTestManager(t, StaticConfig{})
	rec, err := m.ensureDomain("example.com")
	if err != nil {
		t.Fatal(err)
	}
	priv, _ := m.domainKeyPEM("example.com")
	msg := OutboundMessage{
		From: EmailAddress{Address: "a@example.com"},
		To:   []EmailAddress{{Address: "b@t.test"}},
		HTML: "<img src=\"cid:logo1\">",
		Attachments: []OutboundAttachment{
			{Filename: "logo.png", ContentType: "image/png", ContentID: "logo1", Content: "aGk="},
			{Filename: "doc.txt", ContentType: "text/plain", Content: "aGV5"},
		},
		IdempotencyKey: "mime-inline-key",
	}
	raw, err := buildAndSignMIME(msg, "vps_inline", priv)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(raw, []byte("multipart/related")) || !bytes.Contains(raw, []byte("Content-ID: <logo1>")) || !bytes.Contains(raw, []byte("multipart/mixed")) {
		t.Fatalf("expected multipart/related + multipart/mixed structure, got:\n%s", string(raw[:min(800, len(raw))]))
	}
	// 移除 Bcc 不被写入 & DKIM 仍通过
	dnsOpt := dkim.DNSOptLookupTXT(func(name string) ([]string, error) {
		return []string{dkimRecordTag + rec.PublicKey}, nil
	})
	if res, err := dkim.Verify(&raw, dnsOpt); err != nil || res != dkim.SUCCESS {
		t.Fatalf("DKIM verify failed after MIME structure change: res=%v err=%v", res, err)
	}
}

func TestConnectionLimitListenerRejectsExtraConnections(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	ll := NewConnectionLimitListener(ln, 1, 1).(*limitListener)
	defer ll.Close()
	go func() {
		for {
			c, err := ll.Accept()
			if err != nil {
				return
			}
			// 保持连接由测试客户端关闭触发释放
			go func(conn net.Conn) {
				buf := make([]byte, 1)
				_, _ = conn.Read(buf)
				_ = conn.Close()
			}(c)
		}
	}()

	c1, err := net.Dial("tcp", ln.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer c1.Close()
	// 给服务端 Accept 一点时间完成计数
	time.Sleep(50 * time.Millisecond)
	c2, err := net.Dial("tcp", ln.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	_ = c2.SetReadDeadline(time.Now().Add(2 * time.Second))
	msg, err := bufio.NewReader(c2).ReadString('\n')
	if err != nil || !strings.HasPrefix(msg, "421 ") {
		t.Fatalf("expected 421 from limit listener, got %q err=%v", msg, err)
	}
	_ = c2.Close()
	_ = c1.Close()
	time.Sleep(50 * time.Millisecond)
	ll.mu.Lock()
	active := ll.active
	ll.mu.Unlock()
	if active != 0 {
		t.Fatalf("expected all slots released after close, active=%d", active)
	}
}

package agent

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	esmtp "github.com/emersion/go-smtp"
	dkim "github.com/toorop/go-dkim"
)

type fakeResolver struct {
	mx  map[string][]*net.MX
	txt map[string][]string
}

func (f *fakeResolver) LookupMX(_ context.Context, name string) ([]*net.MX, error) {
	return f.mx[NormalizeHostname(name)], nil
}

func (f *fakeResolver) LookupTXT(_ context.Context, name string) ([]string, error) {
	return f.txt[NormalizeHostname(name)], nil
}

func newTestManager(t *testing.T, cfg StaticConfig) *Manager {
	t.Helper()
	if cfg.DataDir == "" {
		cfg.DataDir = t.TempDir()
	}
	if cfg.APIToken == "" {
		cfg.APIToken = "test-api-token-123456"
	}
	m, err := LoadManager(cfg)
	if err != nil {
		t.Fatalf("LoadManager: %v", err)
	}
	m.resolver = &fakeResolver{mx: map[string][]*net.MX{}, txt: map[string][]string{}}
	// 本地测试 MX 常指向 127.0.0.1 临时监听端口；生产 LoadManager 默认 false。
	m.allowPrivateMX = true
	return m
}

func TestHTTPAuthAndDynamicConfigPersistence(t *testing.T) {
	m := newTestManager(t, StaticConfig{})
	h := NewHTTPHandler(m, m.static, nil)

	body := `{"version":1,"webhookUrl":"https://app.example.com/api/webhooks/vps/ep1","webhookSecret":"wh-secret-1234567890","publicHostname":"mail.example.com","domains":["example.com","sub.example.com"]}`

	// 未带 Token -> 401
	unauth := httptest.NewRequest(http.MethodPut, "/v1/config", strings.NewReader(body))
	recUnauth := httptest.NewRecorder()
	h.ServeHTTP(recUnauth, unauth)
	if recUnauth.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401, got %d", recUnauth.Code)
	}

	// 错误 Token -> 401
	wrongTok := httptest.NewRequest(http.MethodPut, "/v1/config", strings.NewReader(body))
	wrongTok.Header.Set("Authorization", "Bearer wrong-token")
	recWrong := httptest.NewRecorder()
	h.ServeHTTP(recWrong, wrongTok)
	if recWrong.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401, got %d", recWrong.Code)
	}

	req := httptest.NewRequest(http.MethodPut, "/v1/config", strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+m.static.APIToken)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), "wh-secret-1234567890") {
		t.Fatalf("response must not echo webhook secret: %s", rec.Body.String())
	}

	// 重载后动态配置仍在，且 API Token 仍是静态 Token
	m2, err := LoadManager(StaticConfig{DataDir: m.dataDir, APIToken: m.static.APIToken})
	if err != nil {
		t.Fatalf("reload: %v", err)
	}
	dyn := m2.DynamicSnapshot()
	if dyn.PublicHostname != "mail.example.com" || dyn.WebhookSecret != "wh-secret-1234567890" || len(dyn.Domains) != 2 {
		t.Fatalf("unexpected persisted config: %+v", dyn)
	}
	if !m2.IsDomainAllowed("sub.example.com") || m2.IsDomainAllowed("evil.com") {
		t.Fatal("domain allowlist mismatch")
	}
}

func TestDomainLifecycleAndDNSVerification(t *testing.T) {
	m := newTestManager(t, StaticConfig{PublicHostname: "mail.example.com"})
	if _, err := m.UpdateDynamicConfig(ConfigUpdateRequest{
		WebhookURL:     "https://app.example.com/api/webhooks/vps/ep1",
		WebhookSecret:  "secret-123456",
		PublicHostname: "mail.example.com",
	}); err != nil {
		t.Fatal(err)
	}

	rec, err := m.ensureDomain("Example.COM")
	if err != nil {
		t.Fatal(err)
	}
	if rec.Hostname != "example.com" || len(rec.Records) != 4 || rec.Records[0].Value != "mail.example.com" {
		t.Fatalf("unexpected records: %+v", rec.Records)
	}

	fake := m.resolver.(*fakeResolver)
	fake.mx["example.com"] = []*net.MX{{Host: "mail.example.com.", Pref: 10}}
	fake.txt["example.com"] = []string{"v=spf1 mx ~all"}
	fake.txt["asms._domainkey.example.com"] = []string{`"v=DKIM1; k=rsa; `, `"p=` + rec.PublicKey + `"`}

	verified, err := m.VerifyDomain(context.Background(), "example.com")
	if err != nil {
		t.Fatal(err)
	}
	// DMARC 未配置不阻塞 verified，但 DMARC 记录状态应为 pending
	if verified.Status != "verified" || verified.Records[3].Status != "pending" {
		t.Fatalf("expected verified with pending DMARC, got %+v", verified)
	}

	// 修改域名指向其它 MX 后应回到 pending
	fake.mx["example.com"] = []*net.MX{{Host: "other.example.net.", Pref: 10}}
	pending, err := m.VerifyDomain(context.Background(), "example.com")
	if err != nil || pending.Status != "pending" {
		t.Fatalf("expected pending after MX change, got %s (%v)", pending.Status, err)
	}

	// 磁盘上可读取到 DKIM 私钥
	keyPEM, err := m.domainKeyPEM("example.com")
	if err != nil || !bytes.Contains(keyPEM, []byte("PRIVATE KEY")) {
		t.Fatalf("private key missing: %v", err)
	}
}

func TestBuildAndSignMIMEWithDKIMVerify(t *testing.T) {
	m := newTestManager(t, StaticConfig{})
	rec, err := m.ensureDomain("example.com")
	if err != nil {
		t.Fatal(err)
	}
	priv, _ := m.domainKeyPEM("example.com")

	msg := OutboundMessage{
		From:           EmailAddress{Address: "alice@example.com", Name: "爱丽丝"},
		To:             []EmailAddress{{Address: "bob@target.test", Name: "Bob"}},
		Bcc:            []EmailAddress{{Address: "secret-bcc@target.test"}},
		Subject:        "测试主题 Hello",
		Text:           "plain body",
		HTML:           "<p>html body</p>",
		Headers:        map[string]string{"Message-ID": "<msg-123@example.com>", "In-Reply-To": "<parent@x>"},
		IdempotencyKey: "idem-1",
		Attachments: []OutboundAttachment{{
			Filename: "hello.txt", ContentType: "text/plain", Content: base64.StdEncoding.EncodeToString([]byte("attachment content")),
		}},
	}
	raw, err := buildAndSignMIME(msg, "vps_test123", priv)
	if err != nil {
		t.Fatalf("buildAndSignMIME: %v", err)
	}
	if bytes.Contains(raw, []byte("Bcc:")) {
		t.Fatal("MIME header must not contain Bcc")
	}

	dnsOpt := dkim.DNSOptLookupTXT(func(name string) ([]string, error) {
		return []string{dkimRecordTag + rec.PublicKey}, nil
	})
	res, err := dkim.Verify(&raw, dnsOpt)
	if err != nil || res != dkim.SUCCESS {
		t.Fatalf("DKIM verify failed: res=%v err=%v", res, err)
	}
}

func TestSMTPSessionRoutingAndWebhookPush(t *testing.T) {
	received := make(chan InboundWebhookPayload, 4)
	sigOK := make(chan bool, 4)
	const whSecret = "wh-sign-secret-abcdef"

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		payload, _ := io.ReadAll(r.Body)
		id := r.Header.Get("webhook-id")
		ts := r.Header.Get("webhook-timestamp")
		var tsInt int64
		_, _ = fmtSscan(ts, &tsInt)
		expected := SignStandardWebhook(id, tsInt, payload, whSecret)
		sigOK <- expected == r.Header.Get("webhook-signature")
		var in InboundWebhookPayload
		_ = json.Unmarshal(payload, &in)
		received <- in
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	m := newTestManager(t, StaticConfig{})
	_, _ = m.UpdateDynamicConfig(ConfigUpdateRequest{
		WebhookURL: srv.URL, WebhookSecret: whSecret, PublicHostname: "mail.example.com", Domains: []string{"example.com"},
	})

	backend := &SMTPBackend{m: m}
	sess, _ := backend.NewSession(nil)
	s := sess.(*inboundSession)

	if err := s.Rcpt("user@evil-domain.test", nil); err == nil {
		t.Fatal("expected unconfigured domain to be rejected")
	} else if se, ok := err.(*esmtp.SMTPError); !ok || se.Code != 554 {
		t.Fatalf("expected 554 SMTPError, got %v", err)
	}
	if err := s.Mail("Sender <alice@outside.test>", nil); err != nil {
		t.Fatal(err)
	}
	_ = s.Mail("", nil) // 空 MAIL FROM 也应允许
	_ = s.Mail("bounce-sender@outside.test", nil)
	if err := s.Rcpt("Known@example.com", nil); err != nil {
		t.Fatal(err)
	}
	if err := s.Rcpt("unknown-alias@example.com", nil); err != nil {
		t.Fatal("configured domain should accept unknown aliases (catch-all)")
	}
	if err := s.Data(strings.NewReader("From: Alice <alice@outside.test>\r\nTo: known@example.com\r\nSubject: Hi\r\nMessage-ID: <m1@outside.test>\r\n\r\nHello world")); err != nil {
		t.Fatalf("Data: %v", err)
	}

	m.syncWebhooksOnce(context.Background(), 8)
	select {
	case ok := <-sigOK:
		if !ok {
			t.Fatal("webhook signature mismatch")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timeout waiting for webhook signature")
	}
	select {
	case in := <-received:
		if in.Type != "inbound" || len(in.To) != 2 || in.To[0] != "known@example.com" {
			t.Fatalf("unexpected inbound payload: %+v", in)
		}
		rawBytes, _ := base64.StdEncoding.DecodeString(in.Raw)
		if !strings.Contains(string(rawBytes), "Hello world") {
			t.Fatalf("raw MIME mismatch: %s", string(rawBytes))
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timeout waiting for inbound webhook")
	}
	if m.pendingWebhookCount() != 0 {
		t.Fatalf("webhook queue should be drained, left %d", m.pendingWebhookCount())
	}
}

// fmtSscan 包装避免额外引入 fmt 别名冲突
func fmtSscan(s string, target *int64) (int, error) {
	var n int
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return 0, io.ErrUnexpectedEOF
		}
		*target = *target*10 + int64(s[i]-'0')
		n++
	}
	return n, nil
}

// 出站投递集成：真实本地 TCP SMTP 服务器模拟对方 MX，验证状态回执与幂等
type fakeMXBackend struct {
	mu         sync.Mutex
	rejectRCPT map[string]int
	mailFroms  []string
	messages   [][]byte
}

func (b *fakeMXBackend) NewSession(_ *esmtp.Conn) (esmtp.Session, error) {
	return &fakeMXSession{b: b}, nil
}

type fakeMXSession struct {
	b  *fakeMXBackend
	to []string
}

func (s *fakeMXSession) Reset()        {}
func (s *fakeMXSession) Logout() error { return nil }
func (s *fakeMXSession) Mail(from string, _ *esmtp.MailOptions) error {
	s.b.mu.Lock()
	s.b.mailFroms = append(s.b.mailFroms, from)
	s.b.mu.Unlock()
	return nil
}
func (s *fakeMXSession) Rcpt(to string, _ *esmtp.RcptOptions) error {
	if code := s.b.rejectRCPT[to]; code != 0 {
		return &esmtp.SMTPError{Code: code, Message: "mailbox rejected by test"}
	}
	s.to = append(s.to, to)
	return nil
}
func (s *fakeMXSession) Data(r io.Reader) error {
	raw, _ := io.ReadAll(r)
	s.b.mu.Lock()
	s.b.messages = append(s.b.messages, raw)
	s.b.mu.Unlock()
	return nil
}

func TestOutboundDirectMXDeliveryAndBounceStatus(t *testing.T) {
	statusCh := make(chan StatusWebhookPayload, 8)
	const whSecret = "status-wh-secret-1234"
	mainSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		payload, _ := io.ReadAll(r.Body)
		id := r.Header.Get("webhook-id")
		ts, _ := strconvParseInt(r.Header.Get("webhook-timestamp"))
		if SignStandardWebhook(id, ts, payload, whSecret) != r.Header.Get("webhook-signature") {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		var st StatusWebhookPayload
		_ = json.Unmarshal(payload, &st)
		statusCh <- st
		w.WriteHeader(http.StatusOK)
	}))
	defer mainSrv.Close()

	// 1. 正常投递成功 -> 远端收到 DKIM 邮件且 MAIL FROM 是 VERP 退信地址，主程序收到 delivered
	mxOK := &fakeMXBackend{}
	mxSrvOK := esmtp.NewServer(mxOK)
	lnOK, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go func() { _ = mxSrvOK.Serve(lnOK) }()
	defer mxSrvOK.Close()
	_, portOK, _ := net.SplitHostPort(lnOK.Addr().String())

	m := newTestManager(t, StaticConfig{})
	m.smtpPort = portOK
	m.resolver.(*fakeResolver).mx["target.test"] = []*net.MX{{Host: "127.0.0.1", Pref: 10}}
	_, _ = m.UpdateDynamicConfig(ConfigUpdateRequest{
		WebhookURL: mainSrv.URL, WebhookSecret: whSecret, PublicHostname: "mail.example.com", Domains: []string{"example.com"},
	})
	_, _ = m.ensureDomain("example.com")

	job, err := m.enqueueOutbound(OutboundMessage{
		From: EmailAddress{Address: "alice@example.com"}, To: []EmailAddress{{Address: "bob@target.test"}},
		Subject: "direct mx", Text: "hello mx", IdempotencyKey: "order-1",
	})
	if err != nil {
		t.Fatalf("enqueueOutbound: %v", err)
	}
	dup, err := m.enqueueOutbound(OutboundMessage{
		From: EmailAddress{Address: "alice@example.com"}, To: []EmailAddress{{Address: "bob@target.test"}},
		Subject: "direct mx changed", Text: "hello mx", IdempotencyKey: "order-1",
	})
	if err != nil || dup.ID != job.ID {
		t.Fatalf("idempotency failed: %+v vs %+v, err=%v", job, dup, err)
	}

	m.syncOutboundOnce(context.Background(), 8)
	m.syncWebhooksOnce(context.Background(), 8)
	st := waitStatus(t, statusCh)
	if st.Status != "delivered" || st.ProviderMessageID != job.ID {
		t.Fatalf("expected delivered status for %s, got %+v", job.ID, st)
	}

	mxOK.mu.Lock()
	if len(mxOK.messages) != 1 || !strings.HasPrefix(mxOK.mailFroms[0], "bounces+"+job.ID+"@example.com") {
		t.Fatalf("unexpected MX receipt: mailFrom=%v msgs=%d", mxOK.mailFroms, len(mxOK.messages))
	}
	rawDelivered := mxOK.messages[0]
	mxOK.mu.Unlock()

	// 模拟对方异步 DSN 退信回到 bounces+<id>@example.com -> 推送 bounced 状态且不产生 inbound 事件
	dsn := makeDSNMessage("bob@target.test", "5.1.1", "failed")
	sess, _ := (&SMTPBackend{m: m}).NewSession(nil)
	_ = sess.Mail("", nil)
	if err := sess.Rcpt("bounces+"+job.ID+"@example.com", nil); err != nil {
		t.Fatal(err)
	}
	if err := sess.Data(strings.NewReader(dsn)); err != nil {
		t.Fatal(err)
	}
	_ = rawDelivered
	m.syncWebhooksOnce(context.Background(), 8)
	stBounce := waitStatus(t, statusCh)
	if stBounce.Status != "bounced" || stBounce.ProviderMessageID != job.ID {
		t.Fatalf("expected bounced status from DSN, got %+v", stBounce)
	}
}

func waitStatus(t *testing.T, ch <-chan StatusWebhookPayload) StatusWebhookPayload {
	t.Helper()
	select {
	case st := <-ch:
		return st
	case <-time.After(3 * time.Second):
		t.Fatal("timeout waiting for status webhook")
		return StatusWebhookPayload{}
	}
}

func strconvParseInt(s string) (int64, error) {
	var n int64
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return 0, io.ErrUnexpectedEOF
		}
		n = n*10 + int64(s[i]-'0')
	}
	return n, nil
}

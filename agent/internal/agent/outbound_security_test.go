package agent

import (
	"context"
	"net"
	"strings"
	"sync"
	"testing"
	"time"

	esmtp "github.com/emersion/go-smtp"
)

// 服务端未声明 STARTTLS 扩展时，允许机会型明文回退成功投递。
func TestOutboundSTARTTLSUnsupportedFallsBackToPlaintext(t *testing.T) {
	b := &tlsTrackingBackend{}
	srv := esmtp.NewServer(b) // TLSConfig 为 nil：EHLO 不广播 STARTTLS
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go func() { _ = srv.Serve(ln) }()
	defer func() { _ = srv.Close() }()
	_, port, _ := net.SplitHostPort(ln.Addr().String())

	m := newTestManager(t, StaticConfig{})
	setupDynForTest(t, m, "")
	_, _ = m.ensureDomain("from.test")
	m.smtpPort = port
	m.resolver = &flexibleResolver{mx: map[string][]*net.MX{"target.test": {{Host: "127.0.0.1", Pref: 10}}}}

	job, err := m.enqueueOutbound(OutboundMessage{
		From:           EmailAddress{Address: "a@from.test"},
		To:             []EmailAddress{{Address: "bob@target.test"}},
		Text:           "opportunistic plaintext",
		IdempotencyKey: "no-starttls-plain-key",
	})
	if err != nil {
		t.Fatal(err)
	}
	m.syncOutboundOnce(context.Background(), 8)

	b.mu.Lock()
	plainMsgs, tlsMsgs := b.plainMessages, b.tlsMessages
	b.mu.Unlock()
	if plainMsgs != 1 || tlsMsgs != 0 {
		t.Fatalf("expected plaintext fallback when server lacks STARTTLS, got plain=%d tls=%d", plainMsgs, tlsMsgs)
	}
	dj, err := m.readOutboundJob(job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if dj.Status != "delivered" {
		t.Fatalf("expected delivered, got %+v", dj)
	}
}

func TestIsPublicMXAddr(t *testing.T) {
	cases := []struct {
		ip   string
		want bool
	}{
		{"127.0.0.1", false},
		{"127.8.8.8", false},
		{"10.1.2.3", false},
		{"172.16.0.1", false},
		{"192.168.1.1", false},
		{"169.254.169.254", false},
		{"0.0.0.0", false},
		{"100.64.0.1", false},
		{"198.19.0.1", false},
		{"224.0.0.1", false},
		{"::1", false},
		{"::", false},
		{"::ffff:127.0.0.1", false},
		{"::ffff:10.0.0.1", false},
		{"fe80::1", false},
		{"fc00::1", false},
		{"fd12::1", false},
		{"fec0::1", false},
		{"ff02::1", false},
		{"8.8.8.8", true},
		{"1.1.1.1", true},
		{"2606:4700:4700::1111", true},
	}
	for _, tc := range cases {
		ip := net.ParseIP(tc.ip)
		if got := isPublicMXAddr(ip); got != tc.want {
			t.Errorf("isPublicMXAddr(%s) = %v, want %v", tc.ip, got, tc.want)
		}
	}
	if isPublicMXAddr(nil) {
		t.Error("isPublicMXAddr(nil) must be false")
	}
}

func TestDeliverToOneMXRejectsPrivateTargetsByDefault(t *testing.T) {
	m := newTestManager(t, StaticConfig{})
	// 生产路径默认禁止私网/回环；即便 MX 解析或配置指向 127.0.0.1 也不拨号
	m.allowPrivateMX = false
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	for _, host := range []string{"127.0.0.1", "10.0.0.5", "169.254.169.254", "::1"} {
		res := m.deliverToOneMX(ctx, host, "25", "mail.from.test", "bounces@from.test", []string{"bob@target.test"}, []byte("Subject: t\r\n\r\nx"))
		if res.Err == nil || res.Permanent || len(res.Delivered) != 0 {
			t.Fatalf("expected non-permanent error blocking %s, got %+v", host, res)
		}
		if !strings.Contains(res.Err.Error(), "非公网") {
			t.Fatalf("expected non-public address error for %s, got %v", host, res.Err)
		}
	}
}

// 非阻塞调度：job1 卡在慢 MX 时，scheduleOutbound 立即返回，且 job2 无需等待 job1 完成即可投递。
func TestScheduleOutboundDoesNotBlockOnSlowMX(t *testing.T) {
	m := newTestManager(t, StaticConfig{})
	setupDynForTest(t, m, "")
	_, _ = m.ensureDomain("from.test")
	m.resolver = &flexibleResolver{mx: map[string][]*net.MX{"target.test": {{Host: "mx.example.test", Pref: 10}}}}

	job1, err := m.enqueueOutbound(OutboundMessage{
		From:           EmailAddress{Address: "a@from.test"},
		To:             []EmailAddress{{Address: "slow@target.test"}},
		Text:           "slow message",
		IdempotencyKey: "sched-slow-key",
	})
	if err != nil {
		t.Fatal(err)
	}
	job2, err := m.enqueueOutbound(OutboundMessage{
		From:           EmailAddress{Address: "a@from.test"},
		To:             []EmailAddress{{Address: "fast@target.test"}},
		Text:           "fast message",
		IdempotencyKey: "sched-fast-key",
	})
	if err != nil {
		t.Fatal(err)
	}

	releaseSlow := make(chan struct{})
	slowStarted := make(chan struct{})
	fastDone := make(chan struct{})
	var onceSlow, onceFast sync.Once

	m.deliverMX = func(ctx context.Context, _ string, _, _, _ string, rcpts []string, _ []byte) mxResult {
		for _, r := range rcpts {
			if r == "slow@target.test" {
				onceSlow.Do(func() { close(slowStarted) })
				select {
				case <-releaseSlow:
				case <-ctx.Done():
					return mxResult{Err: ctx.Err()}
				}
			}
			if r == "fast@target.test" {
				onceFast.Do(func() { close(fastDone) })
			}
		}
		return mxResult{Delivered: rcpts}
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	returned := make(chan struct{})
	go func() {
		m.scheduleOutbound(ctx, 16)
		close(returned)
	}()
	select {
	case <-returned:
	case <-time.After(1 * time.Second):
		close(releaseSlow)
		t.Fatal("scheduleOutbound blocked on slow MX delivery")
	}

	select {
	case <-slowStarted:
	case <-time.After(3 * time.Second):
		close(releaseSlow)
		t.Fatal("slow job never started")
	}

	// job1 仍在阻塞中，job2 应当已经完成投递
	select {
	case <-fastDone:
	case <-time.After(3 * time.Second):
		close(releaseSlow)
		t.Fatal("fast job was blocked behind slow job")
	}

	close(releaseSlow)
	doneWait := make(chan struct{})
	go func() {
		m.outboundTaskWg.Wait()
		close(doneWait)
	}()
	select {
	case <-doneWait:
	case <-time.After(5 * time.Second):
		t.Fatal("outbound tasks did not finish after release")
	}

	dj1, err := m.readOutboundJob(job1.ID)
	if err != nil || dj1.Status != "delivered" {
		t.Fatalf("expected job1 delivered, job=%+v err=%v", dj1, err)
	}
	dj2, err := m.readOutboundJob(job2.ID)
	if err != nil || dj2.Status != "delivered" {
		t.Fatalf("expected job2 delivered, job=%+v err=%v", dj2, err)
	}
}

package agent

import (
	"bufio"
	"bytes"
	"crypto/tls"
	"errors"
	"io"
	"log"
	"mime"
	"mime/multipart"
	"net"
	"net/textproto"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	esmtp "github.com/emersion/go-smtp"
)

const (
	maxInboundRecipients = 100
	bouncePrefix         = "bounces+"
)

type SMTPBackend struct {
	m *Manager
}

func (b *SMTPBackend) NewSession(_ *esmtp.Conn) (esmtp.Session, error) {
	return &inboundSession{m: b.m}, nil
}

type inboundSession struct {
	m        *Manager
	from     string
	to       []string
	bounceTo []string
}

func (s *inboundSession) Reset() {
	s.from = ""
	s.to = nil
	s.bounceTo = nil
}

func (s *inboundSession) Logout() error { return nil }

func (s *inboundSession) Mail(from string, _ *esmtp.MailOptions) error {
	s.from = bareAddress(from)
	return nil
}

func (s *inboundSession) Rcpt(to string, _ *esmtp.RcptOptions) error {
	bare := bareAddress(to)
	idx := strings.LastIndex(bare, "@")
	if idx <= 0 || idx == len(bare)-1 {
		return &esmtp.SMTPError{Code: 501, EnhancedCode: esmtp.EnhancedCode{5, 1, 3}, Message: "Bad recipient address syntax"}
	}
	domain := bare[idx+1:]
	if !ValidHostname(domain) || !s.m.IsDomainAllowed(domain) {
		// 只拒绝未接入本 VPS 白名单的域名，避免成为开放中继；已接入域名下未知别名按本站规则接收
		log.Printf("[smtp] RCPT 554 拒绝（域名不在白名单）：domain=%s", cleanLogField(domain, 100))
		return &esmtp.SMTPError{Code: 554, EnhancedCode: esmtp.EnhancedCode{5, 7, 1}, Message: "Relay access denied"}
	}
	if len(s.to)+len(s.bounceTo) >= maxInboundRecipients {
		return &esmtp.SMTPError{Code: 452, EnhancedCode: esmtp.EnhancedCode{4, 5, 3}, Message: "Too many recipients"}
	}
	local := bare[:idx]
	if strings.HasPrefix(local, bouncePrefix) {
		s.bounceTo = append(s.bounceTo, bare)
	} else {
		s.to = append(s.to, bare)
	}
	return nil
}

var bounceJobIDPattern = regexp.MustCompile(`^vps_[0-9a-f]{24}$`)

func bounceJobIDFromAddress(addr string) string {
	at := strings.LastIndex(addr, "@")
	if at <= 0 {
		return ""
	}
	local := addr[:at]
	if !strings.HasPrefix(local, bouncePrefix) {
		return ""
	}
	id := strings.TrimPrefix(local, bouncePrefix)
	if !bounceJobIDPattern.MatchString(id) {
		return ""
	}
	return id
}

// dsnStatusFromBlock 从 message/delivery-status 文本解析是否存在永久投递失败（Action: failed 或 Status: 5.x.x）
func dsnHasPermanentFailure(body []byte) bool {
	r := textproto.NewReader(bufio.NewReader(bytes.NewReader(body)))
	for {
		// multipart.Reader 按 RFC 2046 剥掉边界前的 CRLF，最后一段常在 EOF 结束并返回 (hdr, io.EOF)；
		// 因此即使 err != nil 也必须先消费已解析出的 hdr。
		hdr, err := r.ReadMIMEHeader()
		if len(hdr) == 0 {
			return false
		}
		action := strings.ToLower(strings.TrimSpace(hdr.Get("Action")))
		status := strings.TrimSpace(hdr.Get("Status"))
		if action != "delayed" && (action == "failed" || strings.HasPrefix(status, "5.")) {
			return true
		}
		if err != nil {
			return false
		}
	}
}

func parseDSNReport(envelopeFrom string, raw []byte) bool {
	br := bufio.NewReader(bytes.NewReader(raw))
	tr := textproto.NewReader(br)
	hdr, err := tr.ReadMIMEHeader()
	if err != nil {
		return false
	}
	autoSubmitted := strings.ToLower(strings.TrimSpace(hdr.Get("Auto-Submitted")))
	// RFC 3834：休假/自动回复明确标记 auto-replied，即使收件人是 bounces+ 也绝非退信
	if strings.HasPrefix(autoSubmitted, "auto-replied") {
		return false
	}

	mediaType, params, _ := mime.ParseMediaType(hdr.Get("Content-Type"))
	switch mediaType {
	case "message/delivery-status":
		// 从底层 bufio.Reader 读取剩余字节，避免丢失 textproto 预读缓冲的内容
		rest, _ := io.ReadAll(io.LimitReader(br, 256<<10))
		return dsnHasPermanentFailure(rest)
	case "multipart/report":
		boundary := params["boundary"]
		if boundary == "" {
			return false
		}
		body, err := io.ReadAll(io.LimitReader(br, 2<<20))
		if err != nil {
			return false
		}
		mr := multipart.NewReader(bytes.NewReader(body), boundary)
		for {
			part, err := mr.NextPart()
			if err != nil {
				break
			}
			ct, _, _ := mime.ParseMediaType(part.Header.Get("Content-Type"))
			if ct == "message/delivery-status" {
				content, _ := io.ReadAll(io.LimitReader(part, 256<<10))
				part.Close()
				if dsnHasPermanentFailure(content) {
					return true
				}
			} else {
				part.Close()
			}
		}
		return false
	}

	// 非标准退信通知兜底：必须为空 envelope sender 且带明确退信标识/主题，排除普通来信与 OOO 回复
	if envelopeFrom != "" {
		return false
	}
	xFailed := strings.TrimSpace(hdr.Get("X-Failed-Recipients"))
	subject := strings.ToLower(cleanHeaderValue(hdr.Get("Subject")))
	bounceSubject := strings.Contains(subject, "undeliver") ||
		strings.Contains(subject, "delivery status") ||
		strings.Contains(subject, "mail delivery failed") ||
		strings.Contains(subject, "delivery failure") ||
		strings.Contains(subject, "returned mail") ||
		strings.Contains(subject, "退信")
	return xFailed != "" || bounceSubject
}

func (s *inboundSession) Data(r io.Reader) error {
	raw, err := io.ReadAll(io.LimitReader(r, maxInboundRawBytes+1))
	if err != nil {
		var smtpErr *esmtp.SMTPError
		if errors.Is(err, esmtp.ErrDataTooLarge) ||
			(errors.As(err, &smtpErr) && smtpErr.Code == 552) ||
			strings.Contains(err.Error(), "too long a line") {
			log.Printf("[smtp] DATA 552 邮件超限（读取达到 3.5MB 上限）")
			return &esmtp.SMTPError{Code: 552, EnhancedCode: esmtp.EnhancedCode{5, 3, 4}, Message: "Message exceeds size limit"}
		}
		log.Printf("[smtp] DATA 451 读取邮件出错：%v", err)
		return &esmtp.SMTPError{Code: 451, EnhancedCode: esmtp.EnhancedCode{4, 3, 0}, Message: "Error reading message"}
	}
	if len(raw) > maxInboundRawBytes {
		log.Printf("[smtp] DATA 552 邮件超限：bytes=%d", len(raw))
		return &esmtp.SMTPError{Code: 552, EnhancedCode: esmtp.EnhancedCode{5, 3, 4}, Message: "Message exceeds size limit"}
	}

	// 只有确认为真实 DSN 退信报告时，发往 bounces+ 的消息才转为 bounced 状态事件；
	// 非 DSN（OOO 自动回复、人工回复 Return-Path、垃圾邮件）降级为普通入站，既不伪造退信也不吞正文。
	isDSN := len(s.bounceTo) > 0 && parseDSNReport(s.from, raw)
	bounceErr := error(nil)
	extraInboundTo := make([]string, 0)
	if len(s.bounceTo) > 0 {
		if isDSN {
			notified := make(map[string]bool, len(s.bounceTo))
			for _, addr := range s.bounceTo {
				if jobID := bounceJobIDFromAddress(addr); jobID != "" && !notified[jobID] {
					notified[jobID] = true
					if err := s.m.enqueueStatusWebhook(jobID, "bounced", "收到远程 MX DSN 永久退信报告"); err != nil {
						bounceErr = err
					} else {
						log.Printf("[bounce] 已记录 DSN 退信：providerMessageId=%s", jobID)
					}
				}
			}
		} else {
			extraInboundTo = append(extraInboundTo, s.bounceTo...)
			log.Printf("[smtp] bounces+ 地址收到非 DSN 来信，按普通入站处理：count=%d", len(s.bounceTo))
		}
	}

	toList := append([]string(nil), s.to...)
	if len(extraInboundTo) > 0 {
		seen := make(map[string]bool, len(toList)+len(extraInboundTo))
		for _, t := range toList {
			seen[t] = true
		}
		for _, t := range extraInboundTo {
			if !seen[t] {
				seen[t] = true
				toList = append(toList, t)
			}
		}
	}

	if len(toList) > 0 {
		if _, err := s.m.enqueueInboundWebhook(s.from, toList, raw); err != nil {
			log.Printf("[smtp] 入站落盘失败 451：%v", err)
			return &esmtp.SMTPError{Code: 451, EnhancedCode: esmtp.EnhancedCode{4, 3, 0}, Message: "Local spool unavailable, please retry"}
		}
	}
	if bounceErr != nil && len(toList) == 0 {
		return &esmtp.SMTPError{Code: 451, EnhancedCode: esmtp.EnhancedCode{4, 3, 0}, Message: "Local spool unavailable"}
	}
	return nil
}

var smtpTLSHolders sync.Map // map[*esmtp.Server]*atomic.Pointer[tls.Certificate]

func NewSMTPServer(m *Manager, static StaticConfig) *esmtp.Server {
	dyn := m.DynamicSnapshot()
	helo := dyn.PublicHostname
	if helo == "" {
		helo = "mail.localhost"
	}
	srv := esmtp.NewServer(&SMTPBackend{m: m})
	// srv.Domain 与 srv.TLSConfig 指针只在启动时赋值，之后永不重写，避免与连接 goroutine 产生数据竞争。
	// Domain 在 go-smtp 中仅用于 220 banner 文案；证书内容通过 GetCertificate 原子热加载。
	srv.Domain = helo
	srv.MaxRecipients = maxInboundRecipients
	srv.MaxMessageBytes = maxInboundRawBytes
	srv.ReadTimeout = 2 * time.Minute
	srv.WriteTimeout = 2 * time.Minute
	srv.AllowInsecureAuth = false
	srv.EnableSMTPUTF8 = true

	holder := &atomic.Pointer[tls.Certificate]{}
	smtpTLSHolders.Store(srv, holder)
	if static.TLSCertFile != "" && static.TLSKeyFile != "" {
		srv.TLSConfig = &tls.Config{
			MinVersion: tls.VersionTLS12,
			GetCertificate: func(*tls.ClientHelloInfo) (*tls.Certificate, error) {
				cert := holder.Load()
				if cert == nil {
					return nil, errors.New("SMTP TLS 证书尚未加载成功")
				}
				return cert, nil
			},
		}
	}
	if err := RefreshSMTPSecurity(srv, m, static); err != nil {
		log.Printf("[smtp] 初始加载 STARTTLS 证书失败（稍后同步配置时会重试）：%v", err)
	}
	return srv
}

func RefreshSMTPSecurity(srv *esmtp.Server, m *Manager, static StaticConfig) error {
	_ = m
	if static.TLSCertFile == "" || static.TLSKeyFile == "" {
		return nil
	}
	cert, err := tls.LoadX509KeyPair(static.TLSCertFile, static.TLSKeyFile)
	if err != nil {
		return err
	}
	holderAny, ok := smtpTLSHolders.Load(srv)
	if !ok {
		return errors.New("SMTP TLS holder 未初始化")
	}
	holderAny.(*atomic.Pointer[tls.Certificate]).Store(&cert)
	log.Printf("[smtp] STARTTLS 证书已原子热加载")
	return nil
}

// limitListener 限制全局与单 IP 并发 SMTP 连接数，超出立即回 421 关闭，防止慢连接耗尽 FD/内存。
type limitListener struct {
	net.Listener
	globalMax  int
	perIPMax   int
	mu         sync.Mutex
	byIP       map[string]int
	active     int
	lastWarnAt time.Time
}

func NewConnectionLimitListener(l net.Listener, globalMax, perIPMax int) net.Listener {
	if globalMax <= 0 {
		globalMax = 512
	}
	if perIPMax <= 0 {
		perIPMax = 32
	}
	return &limitListener{
		Listener:  l,
		globalMax: globalMax,
		perIPMax:  perIPMax,
		byIP:      make(map[string]int),
	}
}

func (l *limitListener) Accept() (net.Conn, error) {
	for {
		c, err := l.Listener.Accept()
		if err != nil {
			return nil, err
		}
		host, _, splitErr := net.SplitHostPort(c.RemoteAddr().String())
		if splitErr != nil {
			host = c.RemoteAddr().String()
		}
		l.mu.Lock()
		if l.active >= l.globalMax || l.byIP[host] >= l.perIPMax {
			if time.Since(l.lastWarnAt) > time.Minute {
				l.lastWarnAt = time.Now()
				log.Printf("[smtp] 并发连接达到上限，主动关闭超额连接（IP=%s active=%d）", cleanLogField(host, 64), l.active)
			}
			l.mu.Unlock()
			_ = c.SetWriteDeadline(time.Now().Add(time.Second))
			_, _ = c.Write([]byte("421 4.3.2 Too many concurrent connections\r\n"))
			_ = c.Close()
			continue
		}
		l.active++
		l.byIP[host]++
		l.mu.Unlock()
		return &limitConn{Conn: c, l: l, ip: host}, nil
	}
}

type limitConn struct {
	net.Conn
	l    *limitListener
	ip   string
	once sync.Once
}

func (c *limitConn) Close() error {
	err := c.Conn.Close()
	c.once.Do(func() {
		c.l.mu.Lock()
		c.l.active--
		if c.l.byIP[c.ip] <= 1 {
			delete(c.l.byIP, c.ip)
		} else {
			c.l.byIP[c.ip]--
		}
		c.l.mu.Unlock()
	})
	return err
}

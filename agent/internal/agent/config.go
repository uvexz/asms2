package agent

import (
	"context"
	"crypto/rand"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

// StaticConfig 只在进程启动时从本地文件 / 环境变量读取。
// APIToken 与监听地址永远不允许通过远程 API 修改。
type StaticConfig struct {
	ListenAddr      string   `json:"listenAddr"`
	SMTPListenAddr  string   `json:"smtpListenAddr"`
	DataDir         string   `json:"dataDir"`
	APIToken        string   `json:"apiToken"`
	PublicHostname  string   `json:"publicHostname"`
	WebhookURL      string   `json:"webhookUrl"`
	WebhookSecret   string   `json:"webhookSecret"`
	Domains         []string `json:"domains"`
	TLSCertFile     string   `json:"tlsCertFile"`
	TLSKeyFile      string   `json:"tlsKeyFile"`
	WebhookMaxBytes int64    `json:"webhookMaxBytes"`
	SMTPMaxConns    int      `json:"smtpMaxConnections"`
	SMTPMaxPerIP    int      `json:"smtpMaxPerIP"`
	OutboundNoTLS   bool     `json:"outboundDisableStartTLS"`
}

type DynamicConfig struct {
	WebhookURL     string   `json:"webhookUrl"`
	WebhookSecret  string   `json:"webhookSecret"`
	PublicHostname string   `json:"publicHostname"`
	Domains        []string `json:"domains"`
	UpdatedAt      int64    `json:"updatedAt"`
	// AllowlistInitialized 标记旧版本白名单迁移已完成，避免重启把已移除域名从磁盘文件重新加回
	AllowlistInitialized bool `json:"allowlistInitialized,omitempty"`
}

type ConfigUpdateRequest struct {
	Version        int      `json:"version"`
	WebhookURL     string   `json:"webhookUrl"`
	WebhookSecret  string   `json:"webhookSecret"`
	PublicHostname string   `json:"publicHostname"`
	Domains        []string `json:"domains"`
}

type DomainRecord struct {
	ID        string      `json:"id"`
	Hostname  string      `json:"hostname"`
	Selector  string      `json:"selector"`
	PublicKey string      `json:"publicKey"`
	Status    string      `json:"status"`
	Disabled  bool        `json:"disabled"`
	Records   []DNSRecord `json:"records"`
	CreatedAt int64       `json:"createdAt"`
	UpdatedAt int64       `json:"updatedAt"`
}

type outboundQueueMeta struct {
	IdempotencyKey string
	Status         string
	NextAttemptAt  int64
	CompletedAt    int64
	StatusNotified bool
}

type webhookQueueMeta struct {
	NextAttemptAt int64
	CreatedAt     int64
	Size          int64
	Failing       bool
}

type Manager struct {
	mu        sync.Mutex
	static    StaticConfig
	dyn       DynamicConfig
	dataDir   string
	startedAt time.Time

	// resolver 可在单测中替换，生产默认 net.DefaultResolver
	resolver DNSResolver

	inflightOut     map[string]bool
	inflightWh      map[string]bool
	lastWhError     string
	lastOutError    string
	idemIndex       map[string]string
	outboundMeta    map[string]outboundQueueMeta
	webhookMeta     map[string]webhookQueueMeta
	webhookBytes    int64
	webhookFailN    int
	webhookWake     chan struct{}
	outboundWake    chan struct{}
	smtpPort        string
	outboundRootCAs *x509.CertPool // 测试可注入自签根证书；nil 时使用系统根证书
	deliverMX       mxDeliverFunc  // 默认 deliverToOneMX，测试可替换以确定性模拟 MX 响应
	// allowPrivateMX 仅供本地集成测试放行回环 MX 目标；生产默认 false，禁止向内网/回环拨号
	allowPrivateMX bool
	// outboundSem 限制出站投递并发（默认 4）；outboundTaskWg 供停机时等待非阻塞调度出的在途任务
	outboundSem    chan struct{}
	outboundTaskWg sync.WaitGroup
}

type mxDeliverFunc func(ctx context.Context, mxHost, port, helo, bounceFrom string, rcpts []string, rawMIME []byte) mxResult

var (
	ErrInvalidDomain = errors.New("域名格式不正确")
	labelPattern     = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]*[a-z0-9])?$`)
)

func NormalizeHostname(raw string) string {
	return strings.TrimSuffix(strings.ToLower(strings.TrimSpace(raw)), ".")
}

// ValidHostname 按 RFC 1123 逐 label 校验（支持 xn-- punycode TLD），拒绝连续点、标签首尾连字符等畸形域名。
func ValidHostname(raw string) bool {
	h := NormalizeHostname(raw)
	if len(h) < 3 || len(h) > 253 || strings.HasSuffix(h, "..") {
		return false
	}
	labels := strings.Split(h, ".")
	if len(labels) < 2 {
		return false
	}
	for _, label := range labels {
		if len(label) < 1 || len(label) > 63 || !labelPattern.MatchString(label) {
			return false
		}
	}
	tld := labels[len(labels)-1]
	if strings.HasPrefix(tld, "xn--") {
		return len(tld) >= 6
	}
	return len(tld) >= 2 && isAllLetters(tld)
}

func isAllLetters(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < 'a' || s[i] > 'z' {
			return false
		}
	}
	return len(s) > 0
}

func truncateRunes(s string, maxRunes int) string {
	if maxRunes <= 0 {
		return ""
	}
	r := []rune(s)
	if len(r) <= maxRunes {
		return s
	}
	return string(r[:maxRunes])
}

func cleanLogField(s string, maxRunes int) string {
	c := strings.NewReplacer("\r", " ", "\n", " ", "\x00", "").Replace(s)
	return truncateRunes(strings.TrimSpace(c), maxRunes)
}

func containsDomain(list []string, target string) bool {
	for _, d := range list {
		if d == target {
			return true
		}
	}
	return false
}

func removeDomain(list []string, target string) []string {
	out := make([]string, 0, len(list))
	for _, d := range list {
		if d != target {
			out = append(out, d)
		}
	}
	return out
}

func LoadManager(cfg StaticConfig) (*Manager, error) {
	if strings.TrimSpace(cfg.APIToken) == "" || len(cfg.APIToken) < 8 {
		return nil, errors.New("apiToken 不能为空且至少 8 位（可用 ASMS_VPS_API_TOKEN 设置）")
	}
	if cfg.ListenAddr == "" {
		cfg.ListenAddr = "127.0.0.1:8080"
	}
	if cfg.SMTPListenAddr == "" {
		cfg.SMTPListenAddr = ":25"
	}
	if cfg.DataDir == "" {
		cfg.DataDir = "./data"
	}
	if cfg.WebhookMaxBytes <= 0 {
		cfg.WebhookMaxBytes = 10 << 30 // 10 GiB 默认 Webhook 活动队列磁盘预算
	}
	dataDir, err := filepath.Abs(cfg.DataDir)
	if err != nil {
		return nil, err
	}
	for _, sub := range []string{"", "domains", "outbound", "webhooks", "webhooks-dead"} {
		if err := os.MkdirAll(filepath.Join(dataDir, sub), 0o700); err != nil {
			return nil, fmt.Errorf("创建数据目录失败: %w", err)
		}
	}

	m := &Manager{
		static:       cfg,
		dataDir:      dataDir,
		startedAt:    time.Now(),
		resolver:     defaultDNSResolver{},
		inflightOut:  make(map[string]bool),
		inflightWh:   make(map[string]bool),
		idemIndex:    make(map[string]string),
		outboundMeta: make(map[string]outboundQueueMeta),
		webhookMeta:  make(map[string]webhookQueueMeta),
		webhookWake:  make(chan struct{}, 1),
		outboundWake: make(chan struct{}, 1),
		smtpPort:     "25",
	}
	m.deliverMX = m.deliverToOneMX
	m.dyn = DynamicConfig{
		WebhookURL:     strings.TrimSpace(cfg.WebhookURL),
		WebhookSecret:  strings.TrimSpace(cfg.WebhookSecret),
		PublicHostname: NormalizeHostname(cfg.PublicHostname),
		Domains:        normalizeDomains(cfg.Domains),
	}

	persistedPath := filepath.Join(dataDir, "config.dynamic.json")
	if raw, err := os.ReadFile(persistedPath); err == nil {
		var saved DynamicConfig
		if err := json.Unmarshal(raw, &saved); err != nil {
			return nil, fmt.Errorf("解析动态配置失败（请检查 %s）: %w", persistedPath, err)
		}
		saved.WebhookURL = strings.TrimSpace(saved.WebhookURL)
		saved.WebhookSecret = strings.TrimSpace(saved.WebhookSecret)
		saved.PublicHostname = NormalizeHostname(saved.PublicHostname)
		saved.Domains = normalizeValidDomains(saved.Domains)
		m.dyn = saved
	} else if !os.IsNotExist(err) {
		return nil, fmt.Errorf("读取动态配置失败: %w", err)
	}

	// 旧版本 domains/*.json 不在 dyn.Domains 中也可收信；仅做一次性合并迁移，之后严格以 dyn.Domains 为准
	if !m.dyn.AllowlistInitialized {
		merged := append([]string(nil), m.dyn.Domains...)
		if entries, err := os.ReadDir(m.domainDir()); err == nil {
			for _, e := range entries {
				if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
					continue
				}
				h := NormalizeHostname(strings.TrimSuffix(e.Name(), ".json"))
				if ValidHostname(h) && !containsDomain(merged, h) {
					merged = append(merged, h)
				}
			}
		}
		m.dyn.Domains = merged
		m.dyn.AllowlistInitialized = true
		if err := writeJSONAtomic(persistedPath, m.dyn, 0o600); err != nil {
			return nil, fmt.Errorf("初始化域名白名单失败: %w", err)
		}
	}

	m.loadOutboundIndex()
	m.loadWebhookIndex()

	if len(m.static.APIToken) < 24 {
		log.Printf("[config] 警告：ASMS_VPS_API_TOKEN 长度不足 24 位，建议使用强随机 Token")
	}
	return m, nil
}

func normalizeValidDomains(input []string) []string {
	out := normalizeDomains(input)
	valid := out[:0]
	for _, d := range out {
		if ValidHostname(d) {
			valid = append(valid, d)
		}
	}
	return valid
}

func normalizeDomains(input []string) []string {
	seen := make(map[string]bool, len(input))
	out := make([]string, 0, len(input))
	for _, item := range input {
		h := NormalizeHostname(item)
		if h == "" || seen[h] {
			continue
		}
		seen[h] = true
		out = append(out, h)
	}
	return out
}

func writeJSONAtomic(path string, value any, mode os.FileMode) error {
	raw, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	return writeBytesAtomic(path, raw, mode)
}

func writeBytesAtomic(path string, raw []byte, mode os.FileMode) error {
	tmp := path + ".tmp-" + randomHex(4)
	if err := os.WriteFile(tmp, raw, mode); err != nil {
		return err
	}
	if err := os.Chmod(tmp, mode); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

func randomHex(bytesLen int) string {
	buf := make([]byte, bytesLen)
	if _, err := rand.Read(buf); err != nil {
		panic(err)
	}
	return hex.EncodeToString(buf)
}

// isLoopbackHost 判断 webhookUrl 主机是否为本地回环（仅本地回环允许 http 明文回调）
func isLoopbackHost(hostport string) bool {
	host := hostport
	if h, _, err := net.SplitHostPort(hostport); err == nil {
		host = h
	}
	host = strings.Trim(host, "[]")
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func validateWebhookURL(raw string) (string, error) {
	webhookURL := strings.TrimSpace(raw)
	parsed, err := url.Parse(webhookURL)
	if err != nil || (parsed.Scheme != "https" && parsed.Scheme != "http") || parsed.Host == "" {
		return "", errors.New("webhookUrl 必须是合法的 http/https 地址")
	}
	if parsed.User != nil || parsed.Fragment != "" {
		return "", errors.New("webhookUrl 不能包含账号密码或 URL 片段")
	}
	if parsed.Scheme == "http" && !isLoopbackHost(parsed.Host) {
		return "", errors.New("webhookUrl 非本机回环地址必须使用 https")
	}
	return webhookURL, nil
}

func (m *Manager) UpdateDynamicConfig(req ConfigUpdateRequest) (DynamicConfig, error) {
	if req.Version != 0 && req.Version != 1 {
		return DynamicConfig{}, errors.New("不支持的配置版本 version，仅支持 1")
	}
	webhookURL, err := validateWebhookURL(req.WebhookURL)
	if err != nil {
		return DynamicConfig{}, err
	}
	if len(strings.TrimSpace(req.WebhookSecret)) < 8 {
		return DynamicConfig{}, errors.New("webhookSecret 至少 8 位")
	}
	publicHostname := NormalizeHostname(req.PublicHostname)
	if !ValidHostname(publicHostname) {
		return DynamicConfig{}, errors.New("publicHostname 必须是合法 FQDN（如 mail.example.com）")
	}
	for _, raw := range req.Domains {
		if NormalizeHostname(raw) == "" || !ValidHostname(raw) {
			return DynamicConfig{}, fmt.Errorf("域名格式不正确: %s", cleanLogField(raw, 100))
		}
	}
	domains := normalizeValidDomains(req.Domains)

	m.mu.Lock()
	defer m.mu.Unlock()
	next := DynamicConfig{
		WebhookURL:           webhookURL,
		WebhookSecret:        strings.TrimSpace(req.WebhookSecret),
		PublicHostname:       publicHostname,
		Domains:              domains,
		UpdatedAt:            time.Now().Unix(),
		AllowlistInitialized: true,
	}
	if err := writeJSONAtomic(m.dynamicConfigFile(), next, 0o600); err != nil {
		return DynamicConfig{}, err
	}
	m.dyn = next
	log.Printf("[config] 动态配置已更新：publicHostname=%s domains=%d", publicHostname, len(domains))
	return next, nil
}

func (m *Manager) dynamicConfigFile() string {
	return filepath.Join(m.dataDir, "config.dynamic.json")
}

func (m *Manager) snapshotLocked() DynamicConfig {
	dyn := m.dyn
	dyn.Domains = append([]string(nil), dyn.Domains...)
	return dyn
}

func (m *Manager) DynamicSnapshot() DynamicConfig {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.snapshotLocked()
}

// IsDomainAllowed SMTP RCPT 只依据当前生效的 dyn.Domains 白名单放行，本地残留域名文件不再单独授权收信。
func (m *Manager) IsDomainAllowed(hostname string) bool {
	h := NormalizeHostname(hostname)
	if !ValidHostname(h) {
		return false
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	return containsDomain(m.dyn.Domains, h)
}

// DomainAllowedForSend 发件域必须在当前白名单内（已停用/解绑域名不可再发）。
func (m *Manager) DomainAllowedForSend(hostname string) bool {
	h := NormalizeHostname(hostname)
	if !ValidHostname(h) {
		return false
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	return containsDomain(m.dyn.Domains, h)
}

func (m *Manager) domainDir() string {
	return filepath.Join(m.dataDir, "domains")
}

func (m *Manager) domainFile(hostname string) string {
	h := NormalizeHostname(hostname)
	if !ValidHostname(h) {
		// 非法域名不返回可拼接穿越的路径；调用方均应提前校验并返回 ErrInvalidDomain
		return filepath.Join(m.domainDir(), "_invalid_.json")
	}
	return filepath.Join(m.domainDir(), h+".json")
}

func (m *Manager) domainKeyFile(hostname string) string {
	h := NormalizeHostname(hostname)
	if !ValidHostname(h) {
		return filepath.Join(m.domainDir(), "_invalid_.key.pem")
	}
	return filepath.Join(m.domainDir(), h+".key.pem")
}

func (m *Manager) SetDomainDisabled(hostname string, disabled bool) (DomainRecord, error) {
	h := NormalizeHostname(hostname)
	if !ValidHostname(h) {
		return DomainRecord{}, ErrInvalidDomain
	}
	m.mu.Lock()
	if _, err := os.ReadFile(m.domainFile(h)); err != nil {
		m.mu.Unlock()
		if os.IsNotExist(err) {
			return DomainRecord{}, os.ErrNotExist
		}
		return DomainRecord{}, err
	}
	nextDomains := removeDomain(m.dyn.Domains, h)
	if !disabled {
		nextDomains = append(nextDomains, h)
		nextDomains = normalizeValidDomains(nextDomains)
	}
	next := m.dyn
	next.Domains = nextDomains
	next.UpdatedAt = time.Now().Unix()
	next.AllowlistInitialized = true
	if err := writeJSONAtomic(m.dynamicConfigFile(), next, 0o600); err != nil {
		m.mu.Unlock()
		return DomainRecord{}, err
	}
	m.dyn = next
	m.mu.Unlock()

	if disabled {
		log.Printf("[domain] 已停用域名收/发（移出白名单）：%s", h)
	} else {
		log.Printf("[domain] 已启用域名收/发（加入白名单）：%s", h)
	}
	return m.GetDomain(h)
}

// DeleteDomain 删除本地域名与 DKIM 密钥并移出白名单，接口幂等。
func (m *Manager) DeleteDomain(hostname string) error {
	h := NormalizeHostname(hostname)
	if !ValidHostname(h) {
		return ErrInvalidDomain
	}
	m.mu.Lock()
	next := m.dyn
	next.Domains = removeDomain(m.dyn.Domains, h)
	next.UpdatedAt = time.Now().Unix()
	next.AllowlistInitialized = true
	if err := writeJSONAtomic(m.dynamicConfigFile(), next, 0o600); err != nil {
		m.mu.Unlock()
		return err
	}
	m.dyn = next
	m.mu.Unlock()

	var firstErr error
	for _, path := range []string{m.domainFile(h), m.domainKeyFile(h)} {
		if err := os.Remove(path); err != nil && !os.IsNotExist(err) && firstErr == nil {
			firstErr = err
		}
	}
	if firstErr != nil {
		return firstErr
	}
	log.Printf("[domain] 已删除域名及 DKIM 密钥：%s", h)
	return nil
}

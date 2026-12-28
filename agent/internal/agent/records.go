package agent

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"net"
	"os"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	DKIMSelector  = "asms"
	dkimRecordTag = "v=DKIM1; k=rsa; p="
)

type DNSRecord struct {
	Record   string `json:"record,omitempty"`
	Name     string `json:"name"`
	Type     string `json:"type"`
	Value    string `json:"value"`
	TTL      string `json:"ttl,omitempty"`
	Priority int    `json:"priority,omitempty"`
	Status   string `json:"status,omitempty"`
}

type DNSResolver interface {
	LookupMX(ctx context.Context, name string) ([]*net.MX, error)
	LookupTXT(ctx context.Context, name string) ([]string, error)
}

type defaultDNSResolver struct{}

func (defaultDNSResolver) LookupMX(ctx context.Context, name string) ([]*net.MX, error) {
	return net.DefaultResolver.LookupMX(ctx, name)
}

func (defaultDNSResolver) LookupTXT(ctx context.Context, name string) ([]string, error) {
	return net.DefaultResolver.LookupTXT(ctx, name)
}

func (m *Manager) domainKeyPEM(hostname string) ([]byte, error) {
	h := NormalizeHostname(hostname)
	if !ValidHostname(h) {
		return nil, ErrInvalidDomain
	}
	return os.ReadFile(m.domainKeyFile(h))
}

func publicKeyBase64(key *rsa.PrivateKey) (string, error) {
	der, err := x509.MarshalPKIXPublicKey(&key.PublicKey)
	if err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(der), nil
}

func buildDomainRecords(domain DomainRecord, publicHostname string) []DNSRecord {
	mxTarget := publicHostname
	records := []DNSRecord{
		{
			Record:   "MX",
			Name:     domain.Hostname,
			Type:     "MX",
			Value:    mxTarget,
			Priority: 10,
			TTL:      "3600",
		},
		{
			Record: "SPF",
			Name:   domain.Hostname,
			Type:   "TXT",
			Value:  "v=spf1 mx ~all",
			TTL:    "3600",
		},
		{
			Record: "DKIM",
			Name:   domain.Selector + "._domainkey." + domain.Hostname,
			Type:   "TXT",
			Value:  dkimRecordTag + domain.PublicKey,
			TTL:    "3600",
		},
		{
			Record: "DMARC",
			Name:   "_dmarc." + domain.Hostname,
			Type:   "TXT",
			Value:  "v=DMARC1; p=none",
			TTL:    "3600",
		},
	}
	return records
}

func refreshRecordMeta(rec *DomainRecord, dyn DynamicConfig) bool {
	changed := false
	for i := range rec.Records {
		if rec.Records[i].Type == "MX" && dyn.PublicHostname != "" && rec.Records[i].Value != dyn.PublicHostname {
			rec.Records[i].Value = dyn.PublicHostname
			changed = true
		}
	}
	disabled := !containsDomain(dyn.Domains, rec.Hostname)
	if rec.Disabled != disabled {
		rec.Disabled = disabled
		changed = true
	}
	return changed
}

// readDomainLocked 读取域名文件并把域名加入当前生效白名单（仅 ensureDomain 调用，调用方须持有 m.mu）
func (m *Manager) ensureExistingDomainLocked(h string) (DomainRecord, bool, error) {
	raw, err := os.ReadFile(m.domainFile(h))
	if err != nil {
		if os.IsNotExist(err) {
			return DomainRecord{}, false, nil
		}
		return DomainRecord{}, false, err
	}
	var rec DomainRecord
	if err := json.Unmarshal(raw, &rec); err != nil {
		return DomainRecord{}, false, fmt.Errorf("域名配置文件损坏: %w", err)
	}
	rec.Hostname = h
	changed := refreshRecordMeta(&rec, m.dyn)
	if !containsDomain(m.dyn.Domains, h) {
		next := m.dyn
		next.Domains = append(append([]string(nil), m.dyn.Domains...), h)
		next.UpdatedAt = time.Now().Unix()
		next.AllowlistInitialized = true
		if err := writeJSONAtomic(m.dynamicConfigFile(), next, 0o600); err != nil {
			return DomainRecord{}, false, err
		}
		m.dyn = next
		changed = true
	}
	if changed {
		rec.UpdatedAt = time.Now().Unix()
		if err := writeJSONAtomic(m.domainFile(h), rec, 0o600); err != nil {
			return DomainRecord{}, false, err
		}
	}
	return rec, true, nil
}

func (m *Manager) ensureDomain(hostname string) (DomainRecord, error) {
	h := NormalizeHostname(hostname)
	if !ValidHostname(h) {
		return DomainRecord{}, ErrInvalidDomain
	}
	m.mu.Lock()
	if rec, ok, err := m.ensureExistingDomainLocked(h); err != nil || ok {
		m.mu.Unlock()
		return rec, err
	}
	m.mu.Unlock()

	// RSA-2048 生成耗时较长，放在全局锁外执行，避免阻塞 SMTP RCPT 与配置查询
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		return DomainRecord{}, fmt.Errorf("生成 DKIM 密钥失败: %w", err)
	}
	pub, err := publicKeyBase64(key)
	if err != nil {
		return DomainRecord{}, err
	}
	privPEM := pem.EncodeToMemory(&pem.Block{
		Type:  "RSA PRIVATE KEY",
		Bytes: x509.MarshalPKCS1PrivateKey(key),
	})

	m.mu.Lock()
	defer m.mu.Unlock()
	// 双重检查：并发生成密钥期间可能已被其他请求创建
	if rec, ok, err := m.ensureExistingDomainLocked(h); err != nil || ok {
		return rec, err
	}
	if err := writeBytesAtomic(m.domainKeyFile(h), privPEM, 0o600); err != nil {
		return DomainRecord{}, err
	}

	now := time.Now().Unix()
	rec := DomainRecord{
		ID:        h,
		Hostname:  h,
		Selector:  DKIMSelector,
		PublicKey: pub,
		Status:    "pending",
		Disabled:  false,
		CreatedAt: now,
		UpdatedAt: now,
	}
	dynNext := m.dyn
	dynNext.Domains = append(append([]string(nil), m.dyn.Domains...), h)
	dynNext.UpdatedAt = now
	dynNext.AllowlistInitialized = true
	rec.Records = buildDomainRecords(rec, dynNext.PublicHostname)
	if err := writeJSONAtomic(m.domainFile(h), rec, 0o600); err != nil {
		_ = os.Remove(m.domainKeyFile(h))
		return DomainRecord{}, err
	}
	if err := writeJSONAtomic(m.dynamicConfigFile(), dynNext, 0o600); err != nil {
		// 域名文件已落盘但白名单未落盘：保留域名文件供下次 ensureDomain 自愈补齐白名单
		return DomainRecord{}, err
	}
	m.dyn = dynNext
	return rec, nil
}

func (m *Manager) GetDomain(hostname string) (DomainRecord, error) {
	h := NormalizeHostname(hostname)
	if !ValidHostname(h) {
		return DomainRecord{}, ErrInvalidDomain
	}
	raw, err := os.ReadFile(m.domainFile(h))
	if err != nil {
		return DomainRecord{}, err
	}
	var rec DomainRecord
	if err := json.Unmarshal(raw, &rec); err != nil {
		return DomainRecord{}, err
	}
	rec.Hostname = h
	dyn := m.DynamicSnapshot()
	refreshRecordMeta(&rec, dyn)
	return rec, nil
}

func (m *Manager) ListDomains() []DomainRecord {
	entries, err := os.ReadDir(m.domainDir())
	if err != nil {
		return []DomainRecord{}
	}
	dyn := m.DynamicSnapshot()
	out := make([]DomainRecord, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		raw, err := os.ReadFile(m.domainDir() + "/" + entry.Name())
		if err != nil {
			continue
		}
		var rec DomainRecord
		if json.Unmarshal(raw, &rec) == nil {
			refreshRecordMeta(&rec, dyn)
			out = append(out, rec)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Hostname < out[j].Hostname })
	return out
}

func normalizeTXT(value string) string {
	return strings.ToLower(strings.Join(strings.Fields(strings.ReplaceAll(value, `"`, "")), ""))
}

func containsSPF(records []string) bool {
	for _, r := range records {
		fields := strings.Fields(r)
		if len(fields) > 0 && strings.HasPrefix(strings.ToLower(fields[0]), "v=spf1") {
			return true
		}
	}
	return false
}

func (m *Manager) VerifyDomain(ctx context.Context, hostname string) (DomainRecord, error) {
	rec, err := m.GetDomain(hostname)
	if err != nil {
		return DomainRecord{}, err
	}
	dyn := m.DynamicSnapshot()
	mxTarget := strings.TrimSuffix(strings.ToLower(dyn.PublicHostname), ".")

	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()

	// 并行执行 4 项 DNS 查询，避免串行查询把前序超时传染给后续记录
	var mxOK, spfOK, dkimOK, dmarcOK bool
	var wg sync.WaitGroup
	wg.Add(4)
	go func() {
		defer wg.Done()
		if mxTarget == "" {
			return
		}
		mxs, err := m.resolver.LookupMX(ctx, rec.Hostname)
		if err == nil {
			for _, mx := range mxs {
				if strings.TrimSuffix(strings.ToLower(mx.Host), ".") == mxTarget {
					mxOK = true
					return
				}
			}
		}
	}()
	go func() {
		defer wg.Done()
		txtRoot, _ := m.resolver.LookupTXT(ctx, rec.Hostname)
		spfOK = containsSPF(txtRoot)
	}()
	go func() {
		defer wg.Done()
		txtDKIM, _ := m.resolver.LookupTXT(ctx, rec.Selector+"._domainkey."+rec.Hostname)
		wantKey := normalizeTXT("p=" + rec.PublicKey)
		for _, r := range txtDKIM {
			if strings.Contains(normalizeTXT(r), wantKey) {
				dkimOK = true
				return
			}
		}
	}()
	go func() {
		defer wg.Done()
		txtDMARC, _ := m.resolver.LookupTXT(ctx, "_dmarc."+rec.Hostname)
		for _, r := range txtDMARC {
			if strings.Contains(strings.ToLower(r), "v=dmarc1") {
				dmarcOK = true
				return
			}
		}
	}()
	wg.Wait()

	rec.Records = buildDomainRecords(rec, dyn.PublicHostname)
	passByType := map[string]bool{
		"MX":    mxOK,
		"SPF":   spfOK,
		"DKIM":  dkimOK,
		"DMARC": dmarcOK,
	}
	for i := range rec.Records {
		if passByType[rec.Records[i].Type] {
			rec.Records[i].Status = "verified"
		} else {
			rec.Records[i].Status = "pending"
		}
	}
	if mxOK && spfOK && dkimOK {
		rec.Status = "verified"
	} else {
		rec.Status = "pending"
	}
	rec.UpdatedAt = time.Now().Unix()

	m.mu.Lock()
	defer m.mu.Unlock()
	// 验证期间若域名已被删除，不把已删除域名文件重新写回
	if _, err := os.Stat(m.domainFile(rec.Hostname)); err != nil {
		if os.IsNotExist(err) {
			return DomainRecord{}, os.ErrNotExist
		}
		return DomainRecord{}, err
	}
	refreshRecordMeta(&rec, m.dyn)
	err = writeJSONAtomic(m.domainFile(rec.Hostname), rec, 0o600)
	return rec, err
}

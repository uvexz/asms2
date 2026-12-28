package agent

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

const maxInboundRawBytes = 3_500_000

// webhookRetryTTL 401/404/5xx/网络错误等可能随配置恢复而自愈的任务最长保留时间；超时转死信防无限堆积
var webhookRetryTTL = 72 * time.Hour

var errWebhookRedirectBlocked = errors.New("webhook 重定向被安全策略拒绝")

type WebhookJob struct {
	EventID        string `json:"eventId"`
	Kind           string `json:"kind"`
	Payload        string `json:"payload"`
	CreatedAt      int64  `json:"createdAt"`
	NextAttemptAt  int64  `json:"nextAttemptAt"`
	Attempts       int    `json:"attempts"`
	LastError      string `json:"lastError,omitempty"`
	LastStatusCode int    `json:"lastStatusCode,omitempty"`
}

type InboundWebhookPayload struct {
	Version    int      `json:"version"`
	Type       string   `json:"type"`
	From       string   `json:"from"`
	To         []string `json:"to"`
	Raw        string   `json:"raw"`
	ReceivedAt string   `json:"receivedAt"`
}

type StatusWebhookPayload struct {
	Version           int    `json:"version"`
	Type              string `json:"type"`
	ProviderMessageID string `json:"providerMessageId"`
	Status            string `json:"status"`
	Reason            string `json:"reason,omitempty"`
}

func SignStandardWebhook(eventID string, timestamp int64, payload []byte, secret string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(eventID + "." + strconv.FormatInt(timestamp, 10) + "."))
	mac.Write(payload)
	return "v1," + base64.StdEncoding.EncodeToString(mac.Sum(nil))
}

func (m *Manager) webhookDir() string {
	return filepath.Join(m.dataDir, "webhooks")
}

func (m *Manager) webhookDeadDir() string {
	return filepath.Join(m.dataDir, "webhooks-dead")
}

func (m *Manager) webhookJobFile(eventID string) string {
	return filepath.Join(m.webhookDir(), eventID+".json")
}

func (m *Manager) webhookDeadJobFile(eventID string) string {
	return filepath.Join(m.webhookDeadDir(), eventID+".json")
}

func cleanTempFiles(dir string) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, e := range entries {
		if !e.IsDir() && strings.Contains(e.Name(), ".tmp-") {
			_ = os.Remove(filepath.Join(dir, e.Name()))
		}
	}
}

func (m *Manager) loadWebhookIndex() {
	cleanTempFiles(m.webhookDir())
	cleanTempFiles(m.webhookDeadDir())
	cleanTempFiles(m.dataDir)
	cleanTempFiles(m.domainDir())
	entries, err := os.ReadDir(m.webhookDir())
	if err != nil {
		return
	}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		id := strings.TrimSuffix(e.Name(), ".json")
		raw, err := os.ReadFile(m.webhookJobFile(id))
		if err != nil {
			continue
		}
		var job WebhookJob
		if json.Unmarshal(raw, &job) != nil || job.EventID != id || id == "" {
			// 损坏文件移出活动索引并保留现场，避免每 3 秒反复读取报错
			_ = os.Rename(m.webhookJobFile(id), m.webhookJobFile(id)+".corrupt")
			log.Printf("[webhook] 队列文件损坏已隔离：file=%s", e.Name())
			continue
		}
		failing := job.LastError != ""
		m.webhookMeta[id] = webhookQueueMeta{
			NextAttemptAt: job.NextAttemptAt,
			CreatedAt:     job.CreatedAt,
			Size:          int64(len(raw)),
			Failing:       failing,
		}
		m.webhookBytes += int64(len(raw))
		if failing {
			m.webhookFailN++
			m.lastWhError = job.LastError
		}
	}
}

func (m *Manager) addWebhookMetaLocked(eventID string, job WebhookJob, size int64) {
	failing := job.LastError != ""
	m.webhookMeta[eventID] = webhookQueueMeta{
		NextAttemptAt: job.NextAttemptAt,
		CreatedAt:     job.CreatedAt,
		Size:          size,
		Failing:       failing,
	}
	m.webhookBytes += size
	if failing {
		m.webhookFailN++
	}
}

func (m *Manager) removeWebhookMetaLocked(eventID string) {
	if meta, ok := m.webhookMeta[eventID]; ok {
		m.webhookBytes -= meta.Size
		if m.webhookBytes < 0 {
			m.webhookBytes = 0
		}
		if meta.Failing && m.webhookFailN > 0 {
			m.webhookFailN--
		}
		delete(m.webhookMeta, eventID)
	}
	if m.webhookFailN == 0 {
		m.lastWhError = ""
	}
}

func (m *Manager) enqueueWebhook(kind string, payload any) (string, error) {
	rawPayload, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	eventID := "evt_" + randomHex(16)
	now := time.Now().Unix()
	job := WebhookJob{
		EventID:       eventID,
		Kind:          kind,
		Payload:       string(rawPayload),
		CreatedAt:     now,
		NextAttemptAt: now,
	}
	rawJSON, err := json.Marshal(job)
	if err != nil {
		return "", err
	}
	size := int64(len(rawJSON))

	m.mu.Lock()
	// 磁盘预算背压：队列满时让 SMTP DATA 返回 451 使发件方稍后重试，而不是写满磁盘拖垮整个数据目录
	limit := m.static.WebhookMaxBytes
	if kind == "status" {
		limit += m.static.WebhookMaxBytes / 10
	}
	if m.webhookBytes+size > limit {
		m.mu.Unlock()
		return "", fmt.Errorf("webhook 活动队列达到磁盘预算上限（%d 字节），暂停接收新任务直至恢复推送", limit)
	}
	err = writeBytesAtomic(m.webhookJobFile(eventID), rawJSON, 0o600)
	if err == nil {
		m.addWebhookMetaLocked(eventID, job, size)
	}
	m.mu.Unlock()
	if err != nil {
		return "", err
	}
	m.signalWebhook()
	return eventID, nil
}

func (m *Manager) enqueueInboundWebhook(from string, to []string, raw []byte) (string, error) {
	if len(raw) > maxInboundRawBytes {
		return "", fmt.Errorf("邮件超过大小上限 %d 字节", maxInboundRawBytes)
	}
	payload := InboundWebhookPayload{
		Version:    1,
		Type:       "inbound",
		From:       from,
		To:         to,
		Raw:        base64.StdEncoding.EncodeToString(raw),
		ReceivedAt: time.Now().UTC().Format(time.RFC3339),
	}
	return m.enqueueWebhook("inbound", payload)
}

func (m *Manager) enqueueStatusWebhook(providerMessageID, status, reason string) error {
	reason = truncateRunes(strings.TrimSpace(reason), 1000)
	_, err := m.enqueueWebhook("status", StatusWebhookPayload{
		Version:           1,
		Type:              "status",
		ProviderMessageID: providerMessageID,
		Status:            status,
		Reason:            reason,
	})
	return err
}

func (m *Manager) pendingWebhookCount() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	return len(m.webhookMeta)
}

// webhookStatusSummary 供 /v1/status 展示活动队列、最老任务年龄、死信数与最近错误
func (m *Manager) webhookStatusSummary() (pending int, oldestPendingSeconds int64, deadCount int, lastErr string) {
	m.mu.Lock()
	pending = len(m.webhookMeta)
	lastErr = m.lastWhError
	now := time.Now().Unix()
	var oldestCreated int64
	for _, meta := range m.webhookMeta {
		if oldestCreated == 0 || meta.CreatedAt < oldestCreated {
			oldestCreated = meta.CreatedAt
		}
	}
	m.mu.Unlock()
	if oldestCreated > 0 && now > oldestCreated {
		oldestPendingSeconds = now - oldestCreated
	}
	if entries, err := os.ReadDir(m.webhookDeadDir()); err == nil {
		for _, e := range entries {
			if !e.IsDir() && strings.HasSuffix(e.Name(), ".json") {
				deadCount++
			}
		}
	}
	return
}

func (m *Manager) webhookBackoff(attempts int) int64 {
	switch {
	case attempts <= 1:
		return 15
	case attempts == 2:
		return 30
	case attempts == 3:
		return 60
	case attempts == 4:
		return 180
	default:
		return 600
	}
}

func parseRetryAfter(header string) int64 {
	header = strings.TrimSpace(header)
	if header == "" {
		return 0
	}
	if secs, err := strconv.ParseInt(header, 10, 64); err == nil {
		if secs < 0 {
			return 0
		}
		if secs > 3600 {
			return 3600
		}
		return secs
	}
	if t, err := http.ParseTime(header); err == nil {
		d := int64(time.Until(t).Seconds())
		if d < 0 {
			return 0
		}
		if d > 3600 {
			return 3600
		}
		return d
	}
	return 0
}

// moveWebhookToDeadLocked 将不可投递任务原子转移到死信目录；调用方须持有 m.mu
func (m *Manager) moveWebhookToDeadLocked(job *WebhookJob, reason string) error {
	job.LastError = cleanLogField(reason, 300)
	job.NextAttemptAt = 0
	rawJSON, err := json.Marshal(job)
	if err != nil {
		return err
	}
	if err := writeBytesAtomic(m.webhookDeadJobFile(job.EventID), rawJSON, 0o600); err != nil {
		return err
	}
	if err := os.Remove(m.webhookJobFile(job.EventID)); err != nil && !os.IsNotExist(err) {
		return err
	}
	m.removeWebhookMetaLocked(job.EventID)
	return nil
}

// saveWebhookFailureLocked 更新失败退避并持久化；返回 error 仅表示本地写盘失败
func (m *Manager) saveWebhookFailureLocked(job *WebhookJob) error {
	rawJSON, err := json.Marshal(job)
	if err != nil {
		return err
	}
	if err := writeBytesAtomic(m.webhookJobFile(job.EventID), rawJSON, 0o600); err != nil {
		return err
	}
	old := m.webhookMeta[job.EventID]
	m.webhookBytes += int64(len(rawJSON)) - old.Size
	if !old.Failing {
		m.webhookFailN++
	}
	m.webhookMeta[job.EventID] = webhookQueueMeta{
		NextAttemptAt: job.NextAttemptAt,
		CreatedAt:     job.CreatedAt,
		Size:          int64(len(rawJSON)),
		Failing:       true,
	}
	m.lastWhError = job.LastError
	return nil
}

// failWebhookJob 记录失败并决定退避还是转死信；返回 deadReason 非空表示已转入死信
func (m *Manager) failWebhookJob(job *WebhookJob, statusCode int, errMsg string, retryAfterSec int64, immediateDead bool) (deadReason string, persistErr error) {
	job.Attempts++
	job.LastStatusCode = statusCode
	job.LastError = cleanLogField(errMsg, 300)
	if job.LastError == "" {
		job.LastError = "网络错误"
	}

	now := time.Now()
	ttlExceeded := now.Unix()-job.CreatedAt >= int64(webhookRetryTTL/time.Second)
	if immediateDead || ttlExceeded {
		deadReason = job.LastError
		if !immediateDead {
			deadReason = fmt.Sprintf("超过重试保留期（%.0f 小时）：%s", webhookRetryTTL.Hours(), job.LastError)
		}
		m.mu.Lock()
		err := m.moveWebhookToDeadLocked(job, deadReason)
		m.mu.Unlock()
		if err != nil {
			// 死信写入失败时仍落回活动队列稍后重试，绝不直接丢任务
			job.NextAttemptAt = now.Add(10 * time.Minute).Unix()
			m.mu.Lock()
			_ = m.saveWebhookFailureLocked(job)
			m.mu.Unlock()
			return "", err
		}
		return deadReason, nil
	}

	backoff := m.webhookBackoff(job.Attempts)
	if retryAfterSec > backoff {
		backoff = retryAfterSec
	}
	job.NextAttemptAt = now.Add(time.Duration(backoff) * time.Second).Unix()
	m.mu.Lock()
	err := m.saveWebhookFailureLocked(job)
	m.mu.Unlock()
	return "", err
}

func webhookRedirectPolicy(origURL string) func(req *http.Request, via []*http.Request) error {
	origParsed, _ := url.Parse(origURL)
	return func(req *http.Request, via []*http.Request) error {
		if len(via) >= 3 {
			return errWebhookRedirectBlocked
		}
		if origParsed == nil || !strings.EqualFold(req.URL.Host, origParsed.Host) {
			return errWebhookRedirectBlocked
		}
		if req.URL.Scheme == "http" && !isLoopbackHost(req.URL.Host) {
			return errWebhookRedirectBlocked
		}
		if req.URL.Scheme != "http" && req.URL.Scheme != "https" {
			return errWebhookRedirectBlocked
		}
		return nil
	}
}

func (m *Manager) deliverOneWebhook(ctx context.Context, job WebhookJob) {
	dyn := m.DynamicSnapshot()
	now := time.Now()
	if dyn.WebhookURL == "" || dyn.WebhookSecret == "" {
		deadReason, err := m.failWebhookJob(&job, 0, "webhook 尚未配置（请先同步配置）", 30, false)
		if err != nil {
			log.Printf("[webhook] 失败状态写盘出错 eventID=%s err=%v", job.EventID, err)
		} else if deadReason != "" {
			log.Printf("[webhook] 转入死信 eventID=%s reason=%s", job.EventID, deadReason)
		}
		return
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, dyn.WebhookURL, bytes.NewBufferString(job.Payload))
	if err != nil {
		deadReason, _ := m.failWebhookJob(&job, 0, err.Error(), 0, true)
		log.Printf("[webhook] 构造请求失败转死信 eventID=%s reason=%s", job.EventID, deadReason)
		return
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "asms2-vps-agent/1.0")
	req.Header.Set("webhook-id", job.EventID)
	req.Header.Set("webhook-timestamp", strconv.FormatInt(now.Unix(), 10))
	req.Header.Set("webhook-signature", SignStandardWebhook(job.EventID, now.Unix(), []byte(job.Payload), dyn.WebhookSecret))

	client := &http.Client{
		Timeout:       30 * time.Second,
		CheckRedirect: webhookRedirectPolicy(dyn.WebhookURL),
	}
	resp, err := client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return
		}
		immediate := errors.Is(err, errWebhookRedirectBlocked)
		deadReason, saveErr := m.failWebhookJob(&job, 0, err.Error(), 0, immediate)
		m.logWebhookFailure(job, 0, err.Error(), deadReason, saveErr)
		return
	}

	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
	resp.Body.Close()

	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		m.mu.Lock()
		removeErr := os.Remove(m.webhookJobFile(job.EventID))
		if removeErr == nil || os.IsNotExist(removeErr) {
			m.removeWebhookMetaLocked(job.EventID)
		}
		m.mu.Unlock()
		if removeErr != nil && !os.IsNotExist(removeErr) {
			log.Printf("[webhook] 删除已完成任务文件失败 eventID=%s err=%v", job.EventID, removeErr)
		}
		if job.Attempts > 0 {
			log.Printf("[webhook] 重试后投递成功 eventID=%s kind=%s attempts=%d", job.EventID, job.Kind, job.Attempts+1)
		}
		return
	}

	// 400/413/422 在主程序侧明确表示不可自愈，直接归档死信；401/404 等保留 TTL 以支持改密钥后补投
	immediateDead := resp.StatusCode == http.StatusBadRequest ||
		resp.StatusCode == http.StatusRequestEntityTooLarge ||
		resp.StatusCode == http.StatusUnprocessableEntity
	errMsg := fmt.Sprintf("HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	retryAfter := parseRetryAfter(resp.Header.Get("Retry-After"))
	deadReason, saveErr := m.failWebhookJob(&job, resp.StatusCode, errMsg, retryAfter, immediateDead)
	m.logWebhookFailure(job, resp.StatusCode, errMsg, deadReason, saveErr)
}

func (m *Manager) logWebhookFailure(job WebhookJob, statusCode int, errMsg, deadReason string, saveErr error) {
	if saveErr != nil {
		log.Printf("[webhook] 失败记录写盘出错 eventID=%s err=%v", job.EventID, saveErr)
	}
	if deadReason != "" {
		log.Printf("[webhook] 转入死信（可修复配置后调用 POST /v1/webhooks/replay-dead 重投）eventID=%s kind=%s reason=%s", job.EventID, job.Kind, deadReason)
		return
	}
	log.Printf("[webhook] 投递失败 eventID=%s kind=%s status=%d attempts=%d nextIn=%ds err=%s",
		job.EventID, job.Kind, statusCode, job.Attempts, job.NextAttemptAt-time.Now().Unix(), cleanLogField(errMsg, 160))
}

func (m *Manager) syncWebhooksOnce(ctx context.Context, limit int) {
	now := time.Now().Unix()
	ids := make([]string, 0, limit)
	m.mu.Lock()
	for id, meta := range m.webhookMeta {
		if len(ids) >= limit {
			break
		}
		if meta.NextAttemptAt > now || m.inflightWh[id] {
			continue
		}
		m.inflightWh[id] = true
		ids = append(ids, id)
	}
	m.mu.Unlock()
	if len(ids) == 0 {
		return
	}

	jobs := make([]WebhookJob, 0, len(ids))
	for _, id := range ids {
		raw, err := os.ReadFile(m.webhookJobFile(id))
		if err != nil {
			m.mu.Lock()
			delete(m.inflightWh, id)
			if os.IsNotExist(err) {
				m.removeWebhookMetaLocked(id)
			}
			m.mu.Unlock()
			continue
		}
		var job WebhookJob
		if json.Unmarshal(raw, &job) != nil || job.EventID != id {
			_ = os.Rename(m.webhookJobFile(id), m.webhookJobFile(id)+".corrupt")
			m.mu.Lock()
			delete(m.inflightWh, id)
			m.removeWebhookMetaLocked(id)
			m.mu.Unlock()
			log.Printf("[webhook] 读取到损坏队列文件已隔离：id=%s", id)
			continue
		}
		jobs = append(jobs, job)
	}

	var wg sync.WaitGroup
	sem := make(chan struct{}, 8)
	for _, job := range jobs {
		j := job
		wg.Add(1)
		go func() {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			defer func() {
				m.mu.Lock()
				delete(m.inflightWh, j.EventID)
				m.mu.Unlock()
			}()
			m.deliverOneWebhook(ctx, j)
		}()
	}
	wg.Wait()
}

// ReplayDeadWebhooks 将死信任务重置后移回活动队列重新投递，返回重放数量
func (m *Manager) ReplayDeadWebhooks() (int, error) {
	entries, err := os.ReadDir(m.webhookDeadDir())
	if err != nil {
		return 0, err
	}
	now := time.Now().Unix()
	replayed := 0
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		id := strings.TrimSuffix(entry.Name(), ".json")
		deadFile := m.webhookDeadJobFile(id)
		raw, err := os.ReadFile(deadFile)
		if err != nil {
			continue
		}
		var job WebhookJob
		if json.Unmarshal(raw, &job) != nil || job.EventID != id || id == "" {
			continue
		}
		job.CreatedAt = now
		job.NextAttemptAt = now
		job.Attempts = 0
		job.LastError = ""
		job.LastStatusCode = 0
		rawJSON, err := json.Marshal(job)
		if err != nil {
			continue
		}
		m.mu.Lock()
		if err := writeBytesAtomic(m.webhookJobFile(id), rawJSON, 0o600); err != nil {
			m.mu.Unlock()
			return replayed, err
		}
		if err := os.Remove(deadFile); err != nil && !os.IsNotExist(err) {
			m.mu.Unlock()
			return replayed, err
		}
		m.addWebhookMetaLocked(id, job, int64(len(rawJSON)))
		m.mu.Unlock()
		replayed++
	}
	if replayed > 0 {
		log.Printf("[webhook] 已从死信队列重放 %d 个任务", replayed)
		m.signalWebhook()
	}
	return replayed, nil
}

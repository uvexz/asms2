package agent

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/netip"
	"net/textproto"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"

	esmtp "github.com/emersion/go-smtp"
)

type OutboundJob struct {
	ID             string            `json:"id"`
	IdempotencyKey string            `json:"idempotencyKey"`
	FromDomain     string            `json:"fromDomain"`
	Recipients     map[string]string `json:"recipients"` // email -> pending/delivered/bounced/failed
	Status         string            `json:"status"`     // queued/delivered/bounced/failed
	CreatedAt      int64             `json:"createdAt"`
	NextAttemptAt  int64             `json:"nextAttemptAt"`
	Attempts       int               `json:"attempts"`
	LastError      string            `json:"lastError,omitempty"`
	Reason         string            `json:"reason,omitempty"`
	CompletedAt    int64             `json:"completedAt,omitempty"`
	StatusNotified bool              `json:"statusNotified"`
}

type mxResult struct {
	Delivered       []string
	Rejected        []string // 5xx 永久拒收的收件人（RCPT 阶段）
	Err             error
	Permanent       bool
	PermanentStatus string // 会话级 5xx 对应的终态：RCPT 全拒为 bounced，MAIL FROM/DATA 拒绝为 failed
}

func (m *Manager) outboundDir() string {
	return filepath.Join(m.dataDir, "outbound")
}

func (m *Manager) outboundJobFile(id string) string {
	return filepath.Join(m.outboundDir(), id+".json")
}

func (m *Manager) outboundEMLFile(id string) string {
	return filepath.Join(m.outboundDir(), id+".eml")
}

func (m *Manager) loadOutboundIndex() {
	cleanTempFiles(m.outboundDir())
	entries, _ := os.ReadDir(m.outboundDir())
	jsonBases := make(map[string]bool, len(entries))
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".json") {
			jsonBases[strings.TrimSuffix(e.Name(), ".json")] = true
		}
	}
	// 清理进程在写完 .eml 尚未写 .json 之间异常退出留下的孤儿 MIME 文件，防磁盘缓慢泄漏
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".eml") {
			continue
		}
		base := strings.TrimSuffix(e.Name(), ".eml")
		if !jsonBases[base] {
			_ = os.Remove(filepath.Join(m.outboundDir(), e.Name()))
		}
	}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		id := strings.TrimSuffix(e.Name(), ".json")
		raw, err := os.ReadFile(m.outboundJobFile(id))
		if err != nil {
			continue
		}
		var job OutboundJob
		if json.Unmarshal(raw, &job) != nil || job.ID != id {
			_ = os.Rename(m.outboundJobFile(id), m.outboundJobFile(id)+".corrupt")
			log.Printf("[outbound] 队列文件损坏已隔离：file=%s", e.Name())
			continue
		}
		completedAt := job.CompletedAt
		statusNotified := job.StatusNotified
		if job.Status != "queued" && completedAt == 0 {
			// 旧版终态任务：NextAttemptAt 存的是完成时间，且当时 Webhook 已成功入队
			completedAt = job.NextAttemptAt
			statusNotified = true
		}
		m.outboundMeta[id] = outboundQueueMeta{
			IdempotencyKey: job.IdempotencyKey,
			Status:         job.Status,
			NextAttemptAt:  job.NextAttemptAt,
			CompletedAt:    completedAt,
			StatusNotified: statusNotified,
		}
		if job.IdempotencyKey != "" {
			m.idemIndex[job.IdempotencyKey] = job.ID
		}
	}
}

func (m *Manager) readOutboundJob(id string) (OutboundJob, error) {
	raw, err := os.ReadFile(m.outboundJobFile(id))
	if err != nil {
		return OutboundJob{}, err
	}
	var job OutboundJob
	if err := json.Unmarshal(raw, &job); err != nil {
		return OutboundJob{}, err
	}
	return job, nil
}

// writeOutboundJobLocked 写盘成功后同步更新内存索引；调用方须持有 m.mu
func (m *Manager) writeOutboundJobLocked(job OutboundJob) error {
	if err := writeJSONAtomic(m.outboundJobFile(job.ID), job, 0o600); err != nil {
		return err
	}
	completedAt := job.CompletedAt
	m.outboundMeta[job.ID] = outboundQueueMeta{
		IdempotencyKey: job.IdempotencyKey,
		Status:         job.Status,
		NextAttemptAt:  job.NextAttemptAt,
		CompletedAt:    completedAt,
		StatusNotified: job.StatusNotified,
	}
	if job.LastError != "" {
		m.lastOutError = job.LastError
	}
	return nil
}

func (m *Manager) saveOutboundProgress(job OutboundJob) error {
	m.mu.Lock()
	err := m.writeOutboundJobLocked(job)
	m.mu.Unlock()
	return err
}

func (m *Manager) removeOutboundIndexLocked(id string) {
	if meta, ok := m.outboundMeta[id]; ok {
		if m.idemIndex[meta.IdempotencyKey] == id {
			delete(m.idemIndex, meta.IdempotencyKey)
		}
		delete(m.outboundMeta, id)
	}
}

func (m *Manager) GetOutboundJobByIdempotency(key string) (OutboundJob, bool) {
	m.mu.Lock()
	if m.idemIndex == nil {
		m.loadOutboundIndex()
	}
	id, ok := m.idemIndex[key]
	m.mu.Unlock()
	if !ok {
		return OutboundJob{}, false
	}
	job, err := m.readOutboundJob(id)
	if err != nil {
		return OutboundJob{}, false
	}
	return job, true
}

func (m *Manager) enqueueOutbound(msg OutboundMessage) (OutboundJob, error) {
	msg.IdempotencyKey = strings.TrimSpace(msg.IdempotencyKey)
	if msg.IdempotencyKey == "" || len(msg.IdempotencyKey) > 512 || strings.IndexFunc(msg.IdempotencyKey, unicode.IsSpace) >= 0 {
		return OutboundJob{}, errors.New("idempotencyKey 不能为空、不含空白字符且不超过 512 字节")
	}

	// 快速幂等命中（加锁前读一次）
	if existing, ok := m.GetOutboundJobByIdempotency(msg.IdempotencyKey); ok {
		return existing, nil
	}

	fromAddr, fromDomain, err := parseStrictAddress(msg.From.Address)
	if err != nil {
		return OutboundJob{}, fmt.Errorf("from.address 不合法: %w", err)
	}
	msg.From.Address = fromAddr
	if !m.DomainAllowedForSend(fromDomain) {
		return OutboundJob{}, fmt.Errorf("域名 %s 不在当前发信白名单（未添加或已停用），不可发信", fromDomain)
	}
	privPEM, err := m.domainKeyPEM(fromDomain)
	if err != nil {
		return OutboundJob{}, fmt.Errorf("域名 %s 未在本 VPS 创建（缺少 DKIM 密钥），请先添加域名", fromDomain)
	}

	recipients := make(map[string]string)
	for _, list := range [][]EmailAddress{msg.To, msg.Cc, msg.Bcc} {
		for _, item := range list {
			if strings.TrimSpace(item.Address) == "" {
				continue
			}
			addr, _, err := parseStrictAddress(item.Address)
			if err != nil {
				return OutboundJob{}, fmt.Errorf("收件人地址不合法: %w", err)
			}
			recipients[addr] = "pending"
		}
	}
	if len(recipients) == 0 {
		return OutboundJob{}, errors.New("收件人不能为空")
	}
	if len(msg.Attachments) > maxAttachments {
		return OutboundJob{}, fmt.Errorf("附件数量超过上限 %d", maxAttachments)
	}

	// MIME 编码、base64 与 DKIM 签名放在全局锁外执行，避免阻塞 SMTP 与配置请求
	id := "vps_" + randomHex(12)
	rawMIME, err := buildAndSignMIME(msg, id, privPEM)
	if err != nil {
		return OutboundJob{}, err
	}
	emlPath := m.outboundEMLFile(id)
	if err := writeBytesAtomic(emlPath, rawMIME, 0o600); err != nil {
		return OutboundJob{}, err
	}

	now := time.Now().Unix()
	job := OutboundJob{
		ID:             id,
		IdempotencyKey: msg.IdempotencyKey,
		FromDomain:     fromDomain,
		Recipients:     recipients,
		Status:         "queued",
		CreatedAt:      now,
		NextAttemptAt:  now,
		StatusNotified: false,
	}

	m.mu.Lock()
	// 锁内二次检查幂等索引：并发重复请求直接复用已落盘任务，清理本请求多写的临时 .eml
	if existingID, ok := m.idemIndex[msg.IdempotencyKey]; ok {
		m.mu.Unlock()
		_ = os.Remove(emlPath)
		existing, err := m.readOutboundJob(existingID)
		if err != nil {
			return OutboundJob{}, errors.New("读取幂等任务失败")
		}
		return existing, nil
	}
	if err := m.writeOutboundJobLocked(job); err != nil {
		m.mu.Unlock()
		_ = os.Remove(emlPath)
		return OutboundJob{}, err
	}
	m.idemIndex[msg.IdempotencyKey] = id
	m.mu.Unlock()

	log.Printf("[outbound] 已入队 id=%s fromDomain=%s recipients=%d", id, fromDomain, len(recipients))
	m.signalOutbound()
	return job, nil
}

func (m *Manager) pendingOutboundCount() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	count := 0
	for _, meta := range m.outboundMeta {
		if meta.Status == "queued" {
			count++
		}
	}
	return count
}

func (m *Manager) outboundSemaphore() chan struct{} {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.outboundSem == nil {
		m.outboundSem = make(chan struct{}, 4)
	}
	return m.outboundSem
}

// collectOutboundBatch 领取一批到期任务并标记 inflightOut；调用方负责执行并在结束后清理标记。
func (m *Manager) collectOutboundBatch(limit int) (jobs []OutboundJob, notifyJobs []OutboundJob) {
	now := time.Now().Unix()
	dueIDs := make([]string, 0, limit)
	notifyIDs := make([]string, 0, 32)
	cleanupIDs := make([]string, 0)

	m.mu.Lock()
	for id, meta := range m.outboundMeta {
		if m.inflightOut[id] {
			continue
		}
		if meta.Status != "queued" {
			// 终态已落盘但状态 Webhook 未成功入队的任务：补发 Webhook，绝不重发邮件
			if !meta.StatusNotified && meta.NextAttemptAt <= now && len(notifyIDs) < 32 {
				m.inflightOut[id] = true
				notifyIDs = append(notifyIDs, id)
				continue
			}
			// 完成后的幂等墓碑保留 7 天供重复请求命中，之后自动清理防磁盘膨胀
			completedAt := meta.CompletedAt
			if completedAt > 0 && now-completedAt > 7*24*3600 {
				cleanupIDs = append(cleanupIDs, id)
			}
			continue
		}
		if len(dueIDs) < limit && meta.NextAttemptAt <= now {
			m.inflightOut[id] = true
			dueIDs = append(dueIDs, id)
		}
	}
	for _, id := range cleanupIDs {
		_ = os.Remove(m.outboundJobFile(id))
		_ = os.Remove(m.outboundEMLFile(id))
		m.removeOutboundIndexLocked(id)
	}
	m.mu.Unlock()

	jobs = make([]OutboundJob, 0, len(dueIDs))
	for _, id := range dueIDs {
		job, err := m.readOutboundJob(id)
		if err != nil {
			m.mu.Lock()
			if os.IsNotExist(err) {
				delete(m.inflightOut, id)
				m.removeOutboundIndexLocked(id)
			} else {
				delete(m.inflightOut, id)
				_ = os.Rename(m.outboundJobFile(id), m.outboundJobFile(id)+".corrupt")
				m.removeOutboundIndexLocked(id)
			}
			m.mu.Unlock()
			log.Printf("[outbound] 读取队列文件失败 id=%s err=%v", id, err)
			continue
		}
		jobs = append(jobs, job)
	}

	notifyJobs = make([]OutboundJob, 0, len(notifyIDs))
	for _, id := range notifyIDs {
		job, err := m.readOutboundJob(id)
		if err != nil {
			m.mu.Lock()
			delete(m.inflightOut, id)
			if os.IsNotExist(err) {
				m.removeOutboundIndexLocked(id)
			}
			m.mu.Unlock()
			continue
		}
		notifyJobs = append(notifyJobs, job)
	}
	return jobs, notifyJobs
}

// syncOutboundOnce 同步执行一批到期任务并等待完成（供单测与确定性调用使用）。
func (m *Manager) syncOutboundOnce(ctx context.Context, limit int) {
	jobs, notifyJobs := m.collectOutboundBatch(limit)
	sem := m.outboundSemaphore()

	var wg sync.WaitGroup
	for _, job := range jobs {
		j := job
		wg.Add(1)
		go func() {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			defer func() {
				m.mu.Lock()
				delete(m.inflightOut, j.ID)
				m.mu.Unlock()
			}()
			jobCtx, cancel := context.WithTimeout(ctx, 10*time.Minute)
			defer cancel()
			m.processOutboundJob(jobCtx, j)
		}()
	}
	for _, job := range notifyJobs {
		j := job
		wg.Add(1)
		go func() {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			defer func() {
				m.mu.Lock()
				delete(m.inflightOut, j.ID)
				m.mu.Unlock()
			}()
			m.retryStatusNotification(j)
		}()
	}
	wg.Wait()
}

const maxScheduledOutboundTasks = 64

// scheduleOutbound 非阻塞派发：只把到期任务标记 inflight 并交给常驻并发信号量执行，立即返回。
// 旧实现按批 wg.Wait()，一个慢 MX（单任务最长 10 分钟）会阻塞后续所有新入队邮件；
// 这里限制同时在途（含等待信号量）任务总数不超过 64，既不无限起 goroutine，也不按批互相阻塞。
func (m *Manager) scheduleOutbound(ctx context.Context, limit int) {
	m.mu.Lock()
	outstanding := len(m.inflightOut)
	m.mu.Unlock()
	if outstanding >= maxScheduledOutboundTasks {
		return
	}
	budget := limit
	if max := maxScheduledOutboundTasks - outstanding; budget > max {
		budget = max
	}
	jobs, notifyJobs := m.collectOutboundBatch(budget)
	sem := m.outboundSemaphore()

	runAsync := func(id string, fn func()) {
		m.outboundTaskWg.Add(1)
		go func() {
			defer m.outboundTaskWg.Done()
			defer func() {
				m.mu.Lock()
				delete(m.inflightOut, id)
				m.mu.Unlock()
			}()
			select {
			case sem <- struct{}{}:
			case <-ctx.Done():
				return
			}
			defer func() { <-sem }()
			fn()
		}()
	}

	for _, job := range jobs {
		j := job
		runAsync(j.ID, func() {
			jobCtx, cancel := context.WithTimeout(ctx, 10*time.Minute)
			defer cancel()
			m.processOutboundJob(jobCtx, j)
		})
	}
	for _, job := range notifyJobs {
		j := job
		runAsync(j.ID, func() { m.retryStatusNotification(j) })
	}
}

func (m *Manager) retryStatusNotification(job OutboundJob) {
	reason := job.Reason
	if reason == "" {
		reason = job.LastError
	}
	if err := m.enqueueStatusWebhook(job.ID, job.Status, reason); err != nil {
		log.Printf("[outbound] 补发状态 Webhook 入队失败 id=%s err=%v", job.ID, err)
		job.NextAttemptAt = time.Now().Add(30 * time.Second).Unix()
	} else {
		job.StatusNotified = true
	}
	if err := m.saveOutboundProgress(job); err != nil {
		log.Printf("[outbound] 更新状态通知标记失败 id=%s err=%v", job.ID, err)
	}
}

func (m *Manager) processOutboundJob(ctx context.Context, job OutboundJob) {
	rawMIME, err := os.ReadFile(m.outboundEMLFile(job.ID))
	if err != nil {
		if fErr := m.finishOutboundJob(&job, "failed", "本地 MIME 文件丢失"); fErr != nil {
			log.Printf("[outbound] 标记本地 MIME 丢失失败 id=%s err=%v", job.ID, fErr)
		}
		return
	}
	job.Attempts++
	dyn := m.DynamicSnapshot()
	helo := dyn.PublicHostname
	if helo == "" {
		helo = "mail." + job.FromDomain
	}
	bounceFrom := "bounces+" + job.ID + "@" + job.FromDomain

	groups := make(map[string][]string)
	for rcpt, st := range job.Recipients {
		if st != "pending" {
			continue
		}
		d := addressDomain(rcpt)
		groups[d] = append(groups[d], rcpt)
	}
	groupDomains := make([]string, 0, len(groups))
	for d := range groups {
		groupDomains = append(groupDomains, d)
	}
	sort.Strings(groupDomains)

	var lastErr string
	for _, rcptDomain := range groupDomains {
		if ctx.Err() != nil {
			break
		}
		mxLookupCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		mxs, mxErr := m.resolver.LookupMX(mxLookupCtx, rcptDomain)
		cancel()

		// RFC 7505 Null MX：显式声明不接收任何邮件，立即永久退信，不回退 A 也不空耗 24h
		nullMX := false
		for _, mx := range mxs {
			if strings.TrimSpace(mx.Host) == "." {
				nullMX = true
				break
			}
		}
		if nullMX {
			lastErr = "目标域名发布 Null MX（RFC 7505），不接收邮件"
			for _, r := range groups[rcptDomain] {
				if job.Recipients[r] == "pending" {
					job.Recipients[r] = "bounced"
				}
			}
			log.Printf("[outbound] Null MX 直接退信 id=%s domain=%s", job.ID, rcptDomain)
			if err := m.saveOutboundProgress(job); err != nil {
				log.Printf("[outbound] 保存投递进度失败 id=%s err=%v", job.ID, err)
				return
			}
			continue
		}

		if mxErr != nil {
			var dnsErr *net.DNSError
			if errors.As(mxErr, &dnsErr) && dnsErr.IsNotFound {
				// 仅确认无 MX 记录时才按 RFC 5321 §5.1 回退域名本身 A/AAAA
				mxs = []*net.MX{{Host: rcptDomain, Pref: 0}}
			} else {
				// DNS 超时/SERVFAIL 等临时错误不回退 A 记录，防止误投到非邮件服务器 IP，留待退避重试
				lastErr = "MX 查询失败（非 NXDOMAIN，稍后重试）: " + cleanLogField(mxErr.Error(), 160)
				log.Printf("[outbound] MX 查询临时失败，保留重试 id=%s domain=%s err=%s", job.ID, rcptDomain, cleanLogField(mxErr.Error(), 160))
				continue
			}
		} else if len(mxs) == 0 {
			mxs = []*net.MX{{Host: rcptDomain, Pref: 0}}
		}
		sort.SliceStable(mxs, func(i, j int) bool { return mxs[i].Pref < mxs[j].Pref })

		for _, mx := range mxs {
			pendingNow := make([]string, 0, len(groups[rcptDomain]))
			for _, r := range groups[rcptDomain] {
				if job.Recipients[r] == "pending" {
					pendingNow = append(pendingNow, r)
				}
			}
			if len(pendingNow) == 0 {
				break
			}
			sort.Strings(pendingNow)
			mxHost := strings.TrimSuffix(strings.TrimSpace(mx.Host), ".")
			if mxHost == "" {
				continue
			}

			mxCtx, mxCancel := context.WithTimeout(ctx, 3*time.Minute)
			res := m.deliverMX(mxCtx, mxHost, m.smtpPort, helo, bounceFrom, pendingNow, rawMIME)
			mxCancel()
			for _, r := range res.Rejected {
				job.Recipients[r] = "bounced"
			}
			for _, r := range res.Delivered {
				job.Recipients[r] = "delivered"
			}
			if res.Err != nil {
				lastErr = cleanLogField(res.Err.Error(), 500)
			}
			if res.Permanent {
				// MAIL FROM / DATA 阶段 5xx 属于发件人或内容策略拒绝，标记 failed 而非收件人退信 bounced
				st := res.PermanentStatus
				if st == "" {
					st = "failed"
				}
				for _, r := range pendingNow {
					if job.Recipients[r] == "pending" {
						job.Recipients[r] = st
					}
				}
				if lastErr == "" {
					lastErr = "远端服务器返回 5xx 永久拒绝"
				}
				// 每个 MX 尝试后立即持久化进度，防止跨域循环中途崩溃导致已投递收件人被重发
				if err := m.saveOutboundProgress(job); err != nil {
					log.Printf("[outbound] 保存永久拒收进度失败，中止后续投递以防重复 id=%s err=%v", job.ID, err)
					return
				}
				break
			}
			// 每次 MX 尝试都持久化已变化的收件人状态
			if err := m.saveOutboundProgress(job); err != nil {
				log.Printf("[outbound] 保存投递进度失败，中止后续投递以防重复 id=%s err=%v", job.ID, err)
				return
			}
			// 已经成功投递给一部分收件人时，剩余临时失败收件人留给下一轮重试，避免重复投递
			if len(res.Delivered) > 0 {
				break
			}
		}
	}

	m.saveOutboundResult(job, lastErr)
}

func (m *Manager) saveOutboundResult(job OutboundJob, lastErr string) {
	pending, delivered, bounced, failed := 0, 0, 0, 0
	for _, st := range job.Recipients {
		switch st {
		case "delivered":
			delivered++
		case "bounced":
			bounced++
		case "failed":
			failed++
		default:
			pending++
		}
	}
	job.LastError = cleanLogField(lastErr, 500)

	if pending > 0 {
		expired := time.Now().Unix()-job.CreatedAt > 24*3600 || job.Attempts >= 24
		if !expired {
			backoffs := []int64{60, 300, 900, 1800, 3600}
			idx := job.Attempts - 1
			if idx < 0 {
				idx = 0
			}
			if idx >= len(backoffs) {
				idx = len(backoffs) - 1
			}
			job.NextAttemptAt = time.Now().Add(time.Duration(backoffs[idx]) * time.Second).Unix()
			if err := m.saveOutboundProgress(job); err != nil {
				log.Printf("[outbound] 保存退避状态失败 id=%s err=%v", job.ID, err)
			}
			return
		}
		for r, st := range job.Recipients {
			if st == "pending" {
				job.Recipients[r] = "failed"
				failed++
			}
		}
	}

	finalStatus := "delivered"
	reason := ""
	if bounced > 0 {
		finalStatus = "bounced"
		reason = fmt.Sprintf("投递汇总：送达 %d，退信 %d，失败 %d", delivered, bounced, failed)
	} else if failed > 0 {
		finalStatus = "failed"
		reason = fmt.Sprintf("投递汇总：送达 %d，退信 %d，失败 %d", delivered, bounced, failed)
	}
	if lastErr != "" {
		if reason != "" {
			reason += "；" + lastErr
		} else {
			reason = lastErr
		}
	}
	log.Printf("[outbound] 投递终态 id=%s status=%s attempts=%d delivered=%d bounced=%d failed=%d reason=%s",
		job.ID, finalStatus, job.Attempts, delivered, bounced, failed, cleanLogField(reason, 200))
	if err := m.finishOutboundJob(&job, finalStatus, reason); err != nil {
		log.Printf("[outbound] 完成状态落盘/入队失败 id=%s err=%v", job.ID, err)
	}
}

// connectOutboundSession 建立 SMTP 会话：优先机会型 STARTTLS（TLS 1.2+，校验证书与主机名）。
//   - STARTTLS 直接在首条已拨号 TCP 上由 NewClientStartTLS 完成（内部含 banner/EHLO/STARTTLS），
//     省掉旧实现「先探测再关闭重连」多开的 1 条 TCP 与多余往返。
//   - 只有服务端未声明 STARTTLS 扩展时才回退明文；证书校验失败、TLS 握手失败、STARTTLS 命令被拒
//     一律返回错误等待重试，绝不向明文降级（防 MITM 伪造证书触发降级）。
func connectOutboundSession(ctx context.Context, addr, helo, mxHost string, allowStartTLS bool, roots *x509.CertPool) (*esmtp.Client, net.Conn, error) {
	dialer := net.Dialer{Timeout: 20 * time.Second}
	conn, err := dialer.DialContext(ctx, "tcp", addr)
	if err != nil {
		return nil, nil, err
	}

	setupClient := func(c *esmtp.Client) {
		c.CommandTimeout = 60 * time.Second
		c.SubmissionTimeout = 120 * time.Second
	}

	if allowStartTLS {
		tlsClient, tlsErr := esmtp.NewClientStartTLS(conn, &tls.Config{
			ServerName: mxHost,
			MinVersion: tls.VersionTLS12,
			RootCAs:    roots,
		})
		if tlsErr == nil {
			setupClient(tlsClient)
			// NewClientStartTLS 之后 didHello=false，Hello 触发 TLS 握手并以正确 HELO 名完成加密后 EHLO
			if hErr := tlsClient.Hello(helo); hErr == nil {
				return tlsClient, conn, nil
			} else {
				tlsErr = hErr
			}
			_ = tlsClient.Close()
		}

		// go-smtp v0.26 initStartTLS 在未声明 STARTTLS 扩展时返回固定错误文案
		if !strings.Contains(tlsErr.Error(), "doesn't support STARTTLS") {
			log.Printf("[outbound] STARTTLS 建立失败（拒绝降级明文）mx=%s err=%v", cleanLogField(mxHost, 80), tlsErr)
			return nil, nil, tlsErr
		}

		// 服务端不支持 STARTTLS：原连接已被 NewClientStartTLS 关闭，新建干净明文连接投递
		plainConn, dialErr := dialer.DialContext(ctx, "tcp", addr)
		if dialErr != nil {
			return nil, nil, dialErr
		}
		plain := esmtp.NewClient(plainConn)
		setupClient(plain)
		if hErr := plain.Hello(helo); hErr != nil {
			_ = plainConn.Close()
			return nil, nil, hErr
		}
		return plain, plainConn, nil
	}

	plain := esmtp.NewClient(conn)
	setupClient(plain)
	if err := plain.Hello(helo); err != nil {
		_ = conn.Close()
		return nil, nil, err
	}
	return plain, conn, nil
}

var mxBlockedPrefixes = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),     // 本机网络
	netip.MustParsePrefix("100.64.0.0/10"), // CGNAT 共享地址段
	netip.MustParsePrefix("198.18.0.0/15"), // 基准测试保留段
	netip.MustParsePrefix("fec0::/10"),     // IPv6 已废弃站点本地段
}

// isPublicMXAddr 判断 IP 是否为可投递的公网地址（拒绝回环、RFC1918/ULA、链路本地、组播、CGNAT 等）。
func isPublicMXAddr(ip net.IP) bool {
	a, ok := netip.AddrFromSlice(ip)
	if !ok {
		return false
	}
	a = a.Unmap()
	if a.IsLoopback() || a.IsPrivate() || a.IsUnspecified() ||
		a.IsLinkLocalUnicast() || a.IsLinkLocalMulticast() || a.IsMulticast() {
		return false
	}
	for _, p := range mxBlockedPrefixes {
		if p.Contains(a) {
			return false
		}
	}
	return true
}

// resolveMXDialAddrs 解析 MX 主机名并只返回公网 IP 拨号地址（IP:port）。
// 直接拿校验过的 IP 拨号可避免「检查通过后再 DNS 解析」之间的 DNS rebinding TOCTOU。
func (m *Manager) resolveMXDialAddrs(ctx context.Context, mxHost, port string) ([]string, error) {
	if m.allowPrivateMX {
		return []string{net.JoinHostPort(mxHost, port)}, nil
	}
	if ip := net.ParseIP(strings.Trim(mxHost, "[]")); ip != nil {
		if !isPublicMXAddr(ip) {
			return nil, fmt.Errorf("MX 目标 %s 属于内网/回环/链路本地等非公网地址，拒绝连接", cleanLogField(mxHost, 100))
		}
		return []string{net.JoinHostPort(ip.String(), port)}, nil
	}

	lookupCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	ips, err := net.DefaultResolver.LookupIPAddr(lookupCtx, mxHost)
	if err != nil {
		return nil, fmt.Errorf("解析 MX 主机 IP 失败：%w", err)
	}
	addrs := make([]string, 0, len(ips))
	seen := make(map[string]bool)
	for _, item := range ips {
		if !isPublicMXAddr(item.IP) {
			continue
		}
		addr := net.JoinHostPort(item.IP.String(), port)
		if !seen[addr] {
			seen[addr] = true
			addrs = append(addrs, addr)
		}
	}
	if len(addrs) == 0 {
		return nil, errors.New("MX 目标未解析出任何公网 IP（内网/回环/链路本地地址已拦截）")
	}
	return addrs, nil
}

func (m *Manager) deliverToOneMX(ctx context.Context, mxHost, port, helo, bounceFrom string, rcpts []string, rawMIME []byte) mxResult {
	allowStartTLS := !m.static.OutboundNoTLS
	dialAddrs, err := m.resolveMXDialAddrs(ctx, mxHost, port)
	if err != nil {
		// 解析到内网 IP 等按临时失败处理：管理员修正 DNS/MX 后可在 24h 退避窗口内自动恢复投递
		return mxResult{Err: err}
	}

	var lastErr error
	for i, addr := range dialAddrs {
		// 最多尝试 3 个公网 IP；仅连接建立阶段（MAIL 命令发出前）失败才换下一个 IP，避免重复投递
		if i >= 3 {
			break
		}
		client, rawConn, err := connectOutboundSession(ctx, addr, helo, mxHost, allowStartTLS, m.outboundRootCAs)
		if err != nil {
			lastErr = err
			continue
		}
		return runOutboundSession(ctx, client, rawConn, bounceFrom, rcpts, rawMIME)
	}
	if lastErr == nil {
		lastErr = errors.New("没有可连接的公网 MX 地址")
	}
	return mxResult{Err: lastErr}
}

func runOutboundSession(ctx context.Context, client *esmtp.Client, rawConn net.Conn, bounceFrom string, rcpts []string, rawMIME []byte) mxResult {
	defer client.Close()
	defer rawConn.Close()
	// 让 ctx 超时/取消立即中断 SMTP 命令阶段的读写（go-smtp 每条命令后会把 socket deadline 清零）
	stopWatch := context.AfterFunc(ctx, func() { _ = rawConn.Close() })
	defer stopWatch()

	if err := client.Mail(bounceFrom, &esmtp.MailOptions{Size: int64(len(rawMIME))}); err != nil {
		code := smtpErrorCode(err)
		return mxResult{Err: err, Permanent: code >= 500 && code < 600, PermanentStatus: "failed"}
	}

	accepted := make([]string, 0, len(rcpts))
	rejected := make([]string, 0)
	var lastTempErr error
	for _, rcpt := range rcpts {
		err := client.Rcpt(rcpt, nil)
		if err == nil {
			accepted = append(accepted, rcpt)
			continue
		}
		code := smtpErrorCode(err)
		if code >= 500 && code < 600 {
			rejected = append(rejected, rcpt)
		} else {
			lastTempErr = err
		}
	}
	if len(accepted) == 0 {
		if lastTempErr != nil {
			return mxResult{Rejected: rejected, Err: lastTempErr}
		}
		return mxResult{Rejected: rejected, Err: errors.New("所有收件人均被对方 5xx 拒收"), Permanent: true, PermanentStatus: "bounced"}
	}

	dataCmd, err := client.Data()
	if err != nil {
		code := smtpErrorCode(err)
		return mxResult{Rejected: rejected, Err: err, Permanent: code >= 500 && code < 600, PermanentStatus: "failed"}
	}
	_, writeErr := dataCmd.Write(rawMIME)
	closeErr := dataCmd.Close()
	if writeErr != nil {
		return mxResult{Rejected: rejected, Err: writeErr}
	}
	if closeErr != nil {
		code := smtpErrorCode(closeErr)
		return mxResult{Rejected: rejected, Err: closeErr, Permanent: code >= 500 && code < 600, PermanentStatus: "failed"}
	}
	_ = client.Quit()
	res := mxResult{Delivered: accepted, Rejected: rejected}
	if len(accepted) < len(rcpts) && lastTempErr != nil {
		res.Err = lastTempErr
	}
	return res
}

// finishOutboundJob 先把终态写入 job.json（防重启重发邮件），再删除 .eml 并入队状态 Webhook。
// 若 Webhook 入队失败，任务已是非 queued 终态且 StatusNotified=false，后台只补投 Webhook 不重发邮件。
func (m *Manager) finishOutboundJob(job *OutboundJob, status, reason string) error {
	if status == "" {
		status = "failed"
	}
	now := time.Now().Unix()
	job.Status = status
	job.Reason = reason
	if job.CompletedAt == 0 {
		job.CompletedAt = now
	}
	job.NextAttemptAt = now
	job.StatusNotified = false

	m.mu.Lock()
	err := m.writeOutboundJobLocked(*job)
	m.mu.Unlock()
	if err != nil {
		return err
	}
	_ = os.Remove(m.outboundEMLFile(job.ID))

	if err := m.enqueueStatusWebhook(job.ID, job.Status, job.Reason); err != nil {
		job.NextAttemptAt = time.Now().Add(30 * time.Second).Unix()
		if saveErr := m.saveOutboundProgress(*job); saveErr != nil {
			log.Printf("[outbound] 保存待补发状态时间失败 id=%s err=%v", job.ID, saveErr)
		}
		return err
	}
	job.StatusNotified = true
	if err := m.saveOutboundProgress(*job); err != nil {
		// 标记失败最坏导致下轮补发一次重复状态 Webhook（主程序按 rank 幂等），可安全忽略
		log.Printf("[outbound] 保存 StatusNotified 标记失败 id=%s err=%v", job.ID, err)
	}
	return nil
}

func smtpErrorCode(err error) int {
	var se *esmtp.SMTPError
	if errors.As(err, &se) {
		return se.Code
	}
	var te *textproto.Error
	if errors.As(err, &te) {
		return te.Code
	}
	return 0
}

// RunWorkers 将 Webhook 队列与出站队列放在两个独立循环中运行，避免慢 Webhook 对端阻塞出站发信。
// 返回前会等待两个循环退出；ctx 取消后新入队 HTTP 请求中止，当前批次在超时控制内收尾。
func (m *Manager) RunWorkers(ctx context.Context) {
	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		m.runWebhookLoop(ctx)
	}()
	go func() {
		defer wg.Done()
		m.runOutboundLoop(ctx)
	}()
	wg.Wait()
}

func (m *Manager) runWebhookLoop(ctx context.Context) {
	t := time.NewTicker(3 * time.Second)
	defer t.Stop()
	m.syncWebhooksOnce(ctx, 32)
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			m.syncWebhooksOnce(ctx, 32)
		case <-m.webhookWake:
			m.syncWebhooksOnce(ctx, 32)
		}
	}
}

func (m *Manager) runOutboundLoop(ctx context.Context) {
	t := time.NewTicker(3 * time.Second)
	defer t.Stop()
	m.scheduleOutbound(ctx, 16)
	for {
		select {
		case <-ctx.Done():
			// 停机：不再领取新任务，等待在途任务收尾（外部超时后再 cancelWorkers 强制中断网络 I/O）
			m.outboundTaskWg.Wait()
			return
		case <-t.C:
			m.scheduleOutbound(ctx, 16)
		case <-m.outboundWake:
			m.scheduleOutbound(ctx, 16)
		}
	}
}

func (m *Manager) signalOutbound() {
	select {
	case m.outboundWake <- struct{}{}:
	default:
	}
}

func (m *Manager) signalWebhook() {
	select {
	case m.webhookWake <- struct{}{}:
	default:
	}
}

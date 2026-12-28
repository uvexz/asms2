package agent

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func writeAPIError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]any{
		"error": map[string]string{
			"code":    code,
			"message": message,
		},
	})
}

func (m *Manager) authorized(r *http.Request) bool {
	header := r.Header.Get("Authorization")
	const prefix = "Bearer "
	if !strings.HasPrefix(header, prefix) {
		return false
	}
	token := strings.TrimSpace(strings.TrimPrefix(header, prefix))
	want := m.static.APIToken
	return len(token) == len(want) && subtle.ConstantTimeCompare([]byte(token), []byte(want)) == 1
}

type authFailWindow struct {
	startedAt int64
	count     int
}

// authLimiter 对单 IP 每分钟最多允许的鉴权失败次数做轻量限流（内存计数，超过阈值返回 429）
type authLimiter struct {
	mu       sync.Mutex
	failures map[string]authFailWindow
}

func newAuthLimiter() *authLimiter {
	return &authLimiter{failures: make(map[string]authFailWindow)}
}

func requestClientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// checkAndRecord 返回 (allowed, retryAfterSeconds)。成功鉴权时不消耗配额，仅在失败时计数。
func (l *authLimiter) checkAndRecord(ip string, now int64, maxFails int, windowSec int64) (bool, int64) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.failures) > 10000 {
		for k, w := range l.failures {
			if now-w.startedAt >= windowSec {
				delete(l.failures, k)
			}
		}
	}
	w, ok := l.failures[ip]
	if !ok || now-w.startedAt >= windowSec {
		w = authFailWindow{startedAt: now, count: 0}
	}
	if w.count >= maxFails {
		retryAfter := windowSec - (now - w.startedAt)
		if retryAfter < 1 {
			retryAfter = 1
		}
		return false, retryAfter
	}
	w.count++
	l.failures[ip] = w
	return true, 0
}

func decodeJSONBody(w http.ResponseWriter, r *http.Request, maxBytes int64, dst any) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxBytes)
	defer r.Body.Close()
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(dst); err != nil {
		return err
	}
	// 拒绝多个 JSON 值拼接
	if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return errors.New("请求体包含多余的 JSON 数据")
	}
	return nil
}

func writeDomainError(w http.ResponseWriter, err error, fallbackCode string) {
	switch {
	case errors.Is(err, ErrInvalidDomain):
		writeAPIError(w, http.StatusBadRequest, "invalid_domain", ErrInvalidDomain.Error())
	case errors.Is(err, os.ErrNotExist):
		writeAPIError(w, http.StatusNotFound, "domain_not_found", "域名不存在")
	default:
		writeAPIError(w, http.StatusInternalServerError, fallbackCode, err.Error())
	}
}

func NewHTTPHandler(m *Manager, _ StaticConfig, onConfigChanged func()) http.Handler {
	mux := http.NewServeMux()
	limiter := newAuthLimiter()

	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	})

	mux.HandleFunc("GET /v1/status", func(w http.ResponseWriter, _ *http.Request) {
		dyn := m.DynamicSnapshot()
		m.mu.Lock()
		lastOutErr := m.lastOutError
		m.mu.Unlock()
		pendingWh, oldestWhSec, deadWh, lastWhErr := m.webhookStatusSummary()
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":                          true,
			"publicHostname":              dyn.PublicHostname,
			"webhookConfigured":           dyn.WebhookURL != "" && dyn.WebhookSecret != "",
			"domainCount":                 len(m.ListDomains()),
			"outboundQueued":              m.pendingOutboundCount(),
			"webhookPending":              pendingWh,
			"webhookDead":                 deadWh,
			"webhookOldestPendingSeconds": oldestWhSec,
			"lastWebhookError":            lastWhErr,
			"lastOutboundError":           lastOutErr,
			"uptimeSeconds":               int64(time.Since(m.startedAt).Seconds()),
		})
	})

	mux.HandleFunc("POST /v1/webhooks/replay-dead", func(w http.ResponseWriter, _ *http.Request) {
		n, err := m.ReplayDeadWebhooks()
		if err != nil {
			writeAPIError(w, http.StatusInternalServerError, "replay_failed", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "replayed": n})
	})

	mux.HandleFunc("PUT /v1/config", func(w http.ResponseWriter, r *http.Request) {
		var req ConfigUpdateRequest
		if err := decodeJSONBody(w, r, 1<<20, &req); err != nil {
			writeAPIError(w, http.StatusBadRequest, "invalid_json", "请求体不是合法 JSON: "+err.Error())
			return
		}
		next, err := m.UpdateDynamicConfig(req)
		if err != nil {
			writeAPIError(w, http.StatusBadRequest, "invalid_config", err.Error())
			return
		}
		if onConfigChanged != nil {
			onConfigChanged()
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":             true,
			"webhookUrl":     next.WebhookURL,
			"publicHostname": next.PublicHostname,
			"domains":        next.Domains,
		})
	})

	mux.HandleFunc("POST /v1/send", func(w http.ResponseWriter, r *http.Request) {
		var msg OutboundMessage
		if err := decodeJSONBody(w, r, 40<<20, &msg); err != nil {
			writeAPIError(w, http.StatusBadRequest, "invalid_message", "发件载荷解析失败: "+err.Error())
			return
		}
		job, err := m.enqueueOutbound(msg)
		if err != nil {
			writeAPIError(w, http.StatusBadRequest, "send_rejected", err.Error())
			return
		}
		writeJSON(w, http.StatusAccepted, map[string]string{
			"id":     job.ID,
			"status": "queued",
		})
	})

	mux.HandleFunc("GET /v1/domains", func(w http.ResponseWriter, _ *http.Request) {
		list := m.ListDomains()
		type summary struct {
			ID       string      `json:"id"`
			Hostname string      `json:"hostname"`
			Status   string      `json:"status"`
			Disabled bool        `json:"disabled"`
			Records  []DNSRecord `json:"records"`
		}
		out := make([]summary, 0, len(list))
		for _, d := range list {
			out = append(out, summary{ID: d.ID, Hostname: d.Hostname, Status: d.Status, Disabled: d.Disabled, Records: d.Records})
		}
		writeJSON(w, http.StatusOK, map[string]any{"domains": out})
	})

	mux.HandleFunc("POST /v1/domains", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Hostname string `json:"hostname"`
		}
		if err := decodeJSONBody(w, r, 1<<20, &body); err != nil {
			writeAPIError(w, http.StatusBadRequest, "invalid_json", "请求体不是合法 JSON")
			return
		}
		if m.DynamicSnapshot().PublicHostname == "" {
			writeAPIError(w, http.StatusBadRequest, "public_hostname_missing", "VPS 的 publicHostname 未配置，请先在管理后台「同步配置到 VPS」")
			return
		}
		rec, err := m.ensureDomain(body.Hostname)
		if err != nil {
			writeDomainError(w, err, "domain_create_failed")
			return
		}
		writeJSON(w, http.StatusOK, rec)
	})

	mux.HandleFunc("GET /v1/domains/{hostname}", func(w http.ResponseWriter, r *http.Request) {
		rec, err := m.GetDomain(r.PathValue("hostname"))
		if err != nil {
			writeDomainError(w, err, "domain_read_failed")
			return
		}
		writeJSON(w, http.StatusOK, rec)
	})

	mux.HandleFunc("PATCH /v1/domains/{hostname}", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Disabled bool `json:"disabled"`
		}
		if err := decodeJSONBody(w, r, 1<<20, &body); err != nil {
			writeAPIError(w, http.StatusBadRequest, "invalid_json", "请求体不是合法 JSON")
			return
		}
		rec, err := m.SetDomainDisabled(r.PathValue("hostname"), body.Disabled)
		if err != nil {
			writeDomainError(w, err, "domain_update_failed")
			return
		}
		writeJSON(w, http.StatusOK, rec)
	})

	mux.HandleFunc("DELETE /v1/domains/{hostname}", func(w http.ResponseWriter, r *http.Request) {
		if err := m.DeleteDomain(r.PathValue("hostname")); err != nil {
			writeDomainError(w, err, "domain_delete_failed")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	})

	mux.HandleFunc("POST /v1/domains/{hostname}/verify", func(w http.ResponseWriter, r *http.Request) {
		rec, err := m.VerifyDomain(r.Context(), r.PathValue("hostname"))
		if err != nil {
			writeDomainError(w, err, "domain_verify_failed")
			return
		}
		writeJSON(w, http.StatusOK, rec)
	})

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/healthz" {
			mux.ServeHTTP(w, r)
			return
		}
		if !m.authorized(r) {
			ip := requestClientIP(r)
			allowed, retryAfter := limiter.checkAndRecord(ip, time.Now().Unix(), 20, 60)
			if !allowed {
				w.Header().Set("Retry-After", strconv.FormatInt(retryAfter, 10))
				writeAPIError(w, http.StatusTooManyRequests, "too_many_auth_failures", "鉴权失败次数过多，请稍后重试")
				return
			}
			w.Header().Set("WWW-Authenticate", "Bearer")
			writeAPIError(w, http.StatusUnauthorized, "unauthorized", "API Token 无效或缺失")
			return
		}
		mux.ServeHTTP(w, r)
	})
}

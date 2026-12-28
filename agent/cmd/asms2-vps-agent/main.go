package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	esmtp "github.com/emersion/go-smtp"

	"github.com/asms2/asms2/agent/internal/agent"
)

func loadStaticConfig(path string) (agent.StaticConfig, error) {
	cfg := agent.StaticConfig{
		ListenAddr:     "127.0.0.1:8080",
		SMTPListenAddr: ":25",
		DataDir:        "/var/lib/asms2-vps",
	}
	if path != "" {
		raw, err := os.ReadFile(path)
		if err != nil {
			return cfg, err
		}
		if err := json.Unmarshal(raw, &cfg); err != nil {
			return cfg, err
		}
	}
	if v := os.Getenv("ASMS_VPS_API_TOKEN"); v != "" {
		cfg.APIToken = v
	}
	if v := os.Getenv("ASMS_VPS_LISTEN"); v != "" {
		cfg.ListenAddr = v
	}
	if v := os.Getenv("ASMS_VPS_SMTP_LISTEN"); v != "" {
		cfg.SMTPListenAddr = v
	}
	if v := os.Getenv("ASMS_VPS_DATA_DIR"); v != "" {
		cfg.DataDir = v
	}
	if v := os.Getenv("ASMS_VPS_PUBLIC_HOSTNAME"); v != "" {
		cfg.PublicHostname = v
	}
	if v := os.Getenv("ASMS_VPS_WEBHOOK_URL"); v != "" {
		cfg.WebhookURL = v
	}
	if v := os.Getenv("ASMS_VPS_WEBHOOK_SECRET"); v != "" {
		cfg.WebhookSecret = v
	}
	if v := os.Getenv("ASMS_VPS_TLS_CERT"); v != "" {
		cfg.TLSCertFile = v
	}
	if v := os.Getenv("ASMS_VPS_TLS_KEY"); v != "" {
		cfg.TLSKeyFile = v
	}
	if v := os.Getenv("ASMS_VPS_WEBHOOK_MAX_BYTES"); v != "" {
		if n, err := strconv.ParseInt(v, 10, 64); err == nil && n > 0 {
			cfg.WebhookMaxBytes = n
		}
	}
	if v := os.Getenv("ASMS_VPS_SMTP_MAX_CONNS"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			cfg.SMTPMaxConns = n
		}
	}
	if v := os.Getenv("ASMS_VPS_SMTP_MAX_PER_IP"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			cfg.SMTPMaxPerIP = n
		}
	}
	if v := os.Getenv("ASMS_VPS_OUTBOUND_DISABLE_STARTTLS"); v == "1" || strings.EqualFold(v, "true") {
		cfg.OutboundNoTLS = true
	}
	return cfg, nil
}

func isNonLoopbackListen(addr string) bool {
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		return true
	}
	host = strings.Trim(host, "[]")
	if strings.EqualFold(host, "localhost") {
		return false
	}
	ip := net.ParseIP(host)
	return ip == nil || !ip.IsLoopback()
}

var version = "dev"

func main() {
	configPath := flag.String("config", "", "本地静态配置 JSON 路径（密钥建议放环境变量）")
	flag.Parse()

	cfg, err := loadStaticConfig(*configPath)
	if err != nil {
		log.Fatalf("读取配置失败: %v", err)
	}
	if isNonLoopbackListen(cfg.ListenAddr) {
		log.Printf("警告：HTTP 管理 API 监听非回环地址 %s（自身不终止 TLS），请确保位于 HTTPS 反向代理之后，切勿直接裸暴露公网", cfg.ListenAddr)
	}
	m, err := agent.LoadManager(cfg)
	if err != nil {
		log.Fatalf("初始化失败: %v", err)
	}

	smtpSrv := agent.NewSMTPServer(m, cfg)
	httpHandler := agent.NewHTTPHandler(m, cfg, func() {
		// 同步配置后自动原子刷新 STARTTLS 证书（便于续期后无需重启）；不改写 srv.Domain / srv.TLSConfig 指针
		if err := agent.RefreshSMTPSecurity(smtpSrv, m, cfg); err != nil {
			log.Printf("刷新 TLS 证书失败: %v", err)
		}
	})
	httpSrv := &http.Server{
		Addr:              cfg.ListenAddr,
		Handler:           httpHandler,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       2 * time.Minute,
		WriteTimeout:      60 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}

	smtpLn, err := net.Listen("tcp", cfg.SMTPListenAddr)
	if err != nil {
		log.Fatalf("SMTP 监听失败 %s: %v", cfg.SMTPListenAddr, err)
	}
	limitedSMTPLn := agent.NewConnectionLimitListener(smtpLn, cfg.SMTPMaxConns, cfg.SMTPMaxPerIP)

	// 投递/推送 worker 使用独立 ctx：停机时先关闭新入站与 API，再给在途任务一段收尾时间
	workerCtx, cancelWorkers := context.WithCancel(context.Background())
	defer cancelWorkers()
	workersDone := make(chan struct{})
	go func() {
		defer close(workersDone)
		m.RunWorkers(workerCtx)
	}()

	errCh := make(chan error, 2)
	go func() {
		log.Printf("SMTP 收件监听 %s (EHLO %s, STARTTLS=%t)", cfg.SMTPListenAddr, smtpSrv.Domain, smtpSrv.TLSConfig != nil)
		if err := smtpSrv.Serve(limitedSMTPLn); err != nil && !errors.Is(err, esmtp.ErrServerClosed) && !errors.Is(err, net.ErrClosed) {
			errCh <- err
		}
	}()
	go func() {
		log.Printf("HTTP 管理 API 监听 %s", cfg.ListenAddr)
		if err := httpSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()

	sigCtx, stopSig := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stopSig()

	log.Printf("asms2 VPS Agent %s 已启动，数据目录: %s", version, cfg.DataDir)
	exitCode := 0
	select {
	case err := <-errCh:
		log.Printf("服务异常退出: %v", err)
		exitCode = 1
	case <-sigCtx.Done():
		log.Println("收到退出信号，正在优雅停机…")
	}

	// 1. 停止接收新 HTTP/SMTP 请求并等在途会话结束
	shutdownCtx, cancelShutdown := context.WithTimeout(context.Background(), 15*time.Second)
	var stopServers sync.WaitGroup
	stopServers.Add(2)
	go func() {
		defer stopServers.Done()
		if err := httpSrv.Shutdown(shutdownCtx); err != nil {
			log.Printf("HTTP 优雅停机超时: %v", err)
		}
	}()
	go func() {
		defer stopServers.Done()
		if err := smtpSrv.Shutdown(shutdownCtx); err != nil {
			log.Printf("SMTP 优雅停机超时: %v", err)
		}
	}()
	stopServers.Wait()
	cancelShutdown()

	// 2. 等待投递/Webhook worker 完成当前批次（最多 20s）；超时再取消 workerCtx 强制中断网络 I/O
	select {
	case <-workersDone:
	case <-time.After(20 * time.Second):
		cancelWorkers()
		select {
		case <-workersDone:
		case <-time.After(5 * time.Second):
			log.Println("投递 worker 收尾超时，强制退出进程")
		}
	}

	if exitCode != 0 {
		os.Exit(exitCode)
	}
}

import type { ProviderGuideMap } from './types'
import {
  VPS_ENV_EXAMPLE,
  VPS_NGINX_SNIPPET,
  VPS_TLS_COPY_COMMANDS,
  caddySnippet,
  vpsInstallCommand,
  vpsOpsCommands,
} from './snippets'

export const zhTWGuides: ProviderGuideMap = {
  vps: {
    kind: 'vps',
    title: 'VPS 自建（Go Agent）配置指南',
    summary:
      '在自有 VPS 上執行 Go 郵件閘道（agent/ 目錄編譯產物）：asms2 透過 HTTPS 管理 API 讓 VPS 直接投遞出站郵件；外部來信由 VPS 監聽 25 埠 SMTP 接收，再透過帶 Standard Webhooks 簽章的回呼 POST 回 asms2。適合想要免按量發信費、掌控網域信譽與自建 MX 的情境。',
    capabilities: ['支援發件', '支援收件', '支援網域 API', '自動驗證 DNS', '需自建 HTTPS 反向代理'],
    sections: [
      {
        id: 'architecture-keys',
        title: '先看懂：架構與三套憑證的區別',
        blocks: [
          {
            type: 'p',
            text: '整個鏈路分兩個方向相反的通道，配置時最容易混淆的是「服務商 API Key」和「Webhook 簽章金鑰」，它們是兩把完全不同的鑰匙：',
          },
          {
            type: 'table',
            headers: ['名稱', '方向與用途', '在哪裡填寫'],
            rows: [
              [
                'Agent API Token（`ASMS_VPS_API_TOKEN`）',
                'asms2 → VPS：呼叫發信、網域管理等 HTTP API 的 Bearer Token',
                '服務商表單裡的 **API Key**，值必須與 VPS `/etc/asms2-vps/env` 中的 `ASMS_VPS_API_TOKEN` 一致',
              ],
              [
                'Webhook 簽章金鑰（隨機 ≥8 位）',
                'VPS → asms2：Go Agent 為回呼請求簽 HMAC 簽章（`webhook-id` / `webhook-timestamp` / `webhook-signature`）',
                '只在後台「部署與同步」建立/選擇端點時產生；**按同步時由伺服器端自動經 HTTPS 推給 VPS**，不需手動寫進 VPS 設定檔',
              ],
              [
                '郵件主機名稱（`publicHostname`）',
                '出站 `EHLO` 名稱、入站 MX 指向目標、憑證 CN、反向解析目標',
                '「部署與同步」彈窗裡的「VPS 郵件主機名稱」，例如 `mail.example.com`',
              ],
            ],
          },
          {
            type: 'list',
            items: [
              '主程式 → Go：`apiBaseUrl` 必須是公網可達的 **HTTPS** 位址（正式環境強制檢查 https），請求帶 `Authorization: Bearer <API Key>`，管理 API 拒絕 3xx 跳轉。',
              'Go → 主程式：回呼位址為 `{origin}/api/webhooks/vps/<endpointId>`，載荷帶 `version: 1`，類型為 `inbound`（原始 MIME base64）或 `status`（`sent` / `delivered` / `bounced` / `failed`）。',
              '入站內文隨 Webhook **一次性推送**，Go 不提供按 ID 回查內文的介面；原始郵件在 Agent 落盤佇列裡持久化並自動重試。',
            ],
          },
        ],
      },
      {
        id: 'prerequisites',
        title: '前置準備：VPS、埠號、DNS 與反向解析（先做這步）',
        blocks: [
          {
            type: 'list',
            items: [
              '**系統需求**：Linux（`amd64` 或 `arm64`）、`systemd`、`root` 或 `sudo` 權限；需安裝 `curl` 與 `sha256sum`（校驗安裝包完整性）。',
              '**公網 IP 與網域**：準備一個不與其他企業信箱搶 MX 的網域或獨立子網域；另替 Agent API 準備一個子網域（如 `mail-api.example.com`）解析到 VPS IP。',
              '**PTR（反向 DNS）**：到 VPS / 機房業者控制台把伺服器 IP 的 PTR 記錄設為 `publicHostname`（例如 `mail.example.com`），並與 `publicHostname` 的 A/AAAA 記錄對應。沒配好 PTR，主流信箱（Gmail / Outlook）容易拒收或進垃圾信匣。',
              '**時間同步**：確認 VPS 開啟 NTP 校時。Webhook 簽章時間戳容差為 ±300 秒，時鐘偏差超過 5 分鐘會讓主程式回傳 401、佇列持續重試。',
              '**本站 HTTPS**：「站點資訊」裡的站點 URL（或環境變數 `BETTER_AUTH_URL`）非本機回環時必須是 `https://`，否則「同步配置到 VPS」會被拒絕。',
            ],
          },
          {
            type: 'callout',
            tone: 'warning',
            text: '**25 埠是最大的坑**：① 雲端安全群組 / 防火牆必須放行**入站 TCP 25** 才能收到外部來信；② 許多雲端業者（AWS、GCP、Azure、阿里雲、騰訊雲等）預設封鎖**出站 TCP 25**，必須提工單申請解封，否則郵件能收不能發（出站任務一直排隊重試）。請分開確認入站與出站。',
          },
        ],
      },
      {
        id: 'install',
        title: '第一步：在 VPS 上安裝 Go Agent',
        blocks: [
          {
            type: 'p',
            text: '以下指令從 GitHub Release 下載安裝包並先校驗 SHA256，再執行包內 `install.sh`（x86_64 伺服器選 amd64，ARM 伺服器如 Oracle ARM 選 arm64）：',
          },
          {
            type: 'code',
            label: 'linux/amd64（常見 x86 雲端伺服器）',
            code: vpsInstallCommand('amd64'),
          },
          {
            type: 'code',
            label: 'linux/arm64（ARM64 伺服器）',
            code: vpsInstallCommand('arm64'),
          },
          {
            type: 'p',
            text: '`install.sh` 會自動完成這些事：',
          },
          {
            type: 'list',
            items: [
              '建立非特權系統使用者 `asms2-vps` 與資料目錄 `/var/lib/asms2-vps`（含 DKIM 私鑰與佇列，權限 `0700`）。',
              '寫入 `/etc/asms2-vps/config.json`（`0640 root:asms2-vps`）與 `/etc/asms2-vps/env`（`0600`）。**首次安裝會產生一個 64 位十六進制的 `ASMS_VPS_API_TOKEN` 並在終端機印出一次，同時寫入 `env` 檔**；重複執行 `install.sh` 不會覆蓋已有 token。',
              '安裝並啟動 `asms2-vps-agent.service`，預設 HTTP 管理 API 監聽 `127.0.0.1:8080`，入站 SMTP 監聽 `:25`（透過 `CAP_NET_BIND_SERVICE` 允許非 root 綁定 25 埠），並啟用 `ProtectSystem=strict` 等 systemd 沙箱加固。',
            ],
          },
          {
            type: 'code',
            label: '查看首次安裝產生的 API Token（填後台 API Key 用）',
            code: 'sudo grep ASMS_VPS_API_TOKEN /etc/asms2-vps/env',
          },
        ],
      },
      {
        id: 'env-proxy',
        title: '第二步：環境變數、HTTPS 反向代理與 TLS 憑證',
        blocks: [
          {
            type: 'p',
            text: '管理 API 本身只監聽明文 `127.0.0.1:8080`，必須由 Caddy 或 Nginx 提供公網 HTTPS 入口。先按需編輯 `/etc/asms2-vps/env`：',
          },
          {
            type: 'code',
            label: '/etc/asms2-vps/env 範例',
            code: VPS_ENV_EXAMPLE,
          },
          {
            type: 'table',
            headers: ['環境變數', '預設值', '說明'],
            rows: [
              ['`ASMS_VPS_API_TOKEN`', '必填', 'HTTP API Bearer Token，至少 8 位（建議 ≥24 位強隨機）；不能透過 API 修改。連續鑑權失敗會按來源 IP 限流（20 次/分鐘 → HTTP 429）'],
              ['`ASMS_VPS_LISTEN`', '`127.0.0.1:8080`', '管理 API 監聽位址，請保持回環位址並放在 HTTPS 反向代理之後'],
              ['`ASMS_VPS_SMTP_LISTEN`', '`:25`', '入站 SMTP 監聽位址'],
              ['`ASMS_VPS_DATA_DIR`', '`/var/lib/asms2-vps`', '持久化目錄（DKIM 金鑰、佇列、同步下來的設定）'],
              ['`ASMS_VPS_TLS_CERT` / `ASMS_VPS_TLS_KEY`', '空', '選填：入站 SMTP `STARTTLS` 憑證/私鑰路徑（變更路徑需重啟服務）'],
              ['`ASMS_VPS_WEBHOOK_MAX_BYTES`', '`10737418240`（10 GiB）', 'Webhook 活動佇列磁碟配額；寫滿時入站 `DATA` 回 `451` 讓寄件方稍後重試，避免撐爆磁碟'],
              ['`ASMS_VPS_SMTP_MAX_CONNS` / `_PER_IP`', '`512` / `32`', '入站 SMTP 全域 / 單 IP 並發連線上限，超限立即回 `421` 並關閉連線'],
              ['`ASMS_VPS_OUTBOUND_DISABLE_STARTTLS`', '空（false）', '設為 `true` 關閉出站機會型 STARTTLS（僅緊急排障用，日常不建議）'],
            ],
          },
          {
            type: 'code',
            label: '方式 A：Caddy 反向代理（自動申請 HTTPS 憑證，推薦）',
            code: caddySnippet('{apiBaseUrl}'),
          },
          {
            type: 'code',
            label: '方式 B：Nginx 反向代理（務必調大 client_max_body_size）',
            code: VPS_NGINX_SNIPPET,
          },
          {
            type: 'callout',
            tone: 'warning',
            text: '**入站 STARTTLS 憑證權限坑**：服務以 `asms2-vps` 非 root 執行，**讀不到** `/etc/letsencrypt/live/` 下的私鑰。請把憑證複製到 `/var/lib/asms2-vps/tls/` 並授權（見下方指令），再把 `env` 裡的路徑指過去並重啟一次。之後在 ACME 續期 deploy hook 裡重複複製指令，按一次後台「同步配置到 VPS」即可原子熱載入新憑證（改 `env` 裡的路徑才需要重啟）。不配入站憑證不影響出站郵件向對端發起 STARTTLS。',
          },
          {
            type: 'code',
            label: '複製憑證到資料目錄並授權',
            code: VPS_TLS_COPY_COMMANDS,
          },
        ],
      },
      {
        id: 'panel',
        title: '第三步：在 asms2 填寫表單並「同步配置到 VPS」',
        blocks: [
          {
            type: 'steps',
            items: [
              {
                title: '填寫「添加服務商」表單',
                text: '類型選 `VPS 自建（Go Agent）`；**API Base URL** 填反向代理後的公網 HTTPS 位址（如 `{apiBaseUrl}`，不要帶尾部 `/` 以外的路徑）；**API Key** 填 `/etc/asms2-vps/env` 裡的 `ASMS_VPS_API_TOKEN`。保存後會自動彈出「部署與同步」。',
              },
              {
                title: '準備收件 Webhook 端點',
                text: '在「部署與同步」彈窗裡，若沒有端點則填名稱和簽章金鑰（可按重新產生）建立端點。金鑰至少 8 位，保存後由伺服器端加密保管。',
              },
              {
                title: '填寫 publicHostname 並按同步',
                text: '「VPS 郵件主機名稱」填前面配好 A 記錄與 PTR 的 FQDN（如 `{publicHostname}`），按「同步配置到 VPS」。',
              },
              {
                title: '核對同步結果',
                text: '同步成功後彈窗會顯示伺服器端實際推送的回呼位址（`https://<站點網域>/api/webhooks/vps/<endpointId>`）。同步前顯示的 URL 只是按目前瀏覽器位址拼接的預覽，若你用的是內網位址存取後台，請以同步成功後的真實位址和「站點資訊」裡的站點 URL 為準。',
              },
            ],
          },
          {
            type: 'p',
            text: '按同步時，主程式會呼叫 Go Agent 的 `PUT /v1/config`，透過 HTTPS 一次性推送：回呼位址 `webhookUrl`、Webhook 簽章金鑰 `webhookSecret`、`publicHostname` 以及目前綁定到該服務商下所有非 `disabled` 網域的白名單，同時把 `publicHostname` 記入服務商的 `externalAccountId`。',
          },
          {
            type: 'callout',
            tone: 'info',
            text: '以後如果重設了端點簽章金鑰、更換了網域綁定或想讓網域白名單重新收斂，回到這個彈窗再按一次「同步配置到 VPS」即可。`webhookSecret` 不落前端頁面，直接由伺服器端從加密儲存解密後經 HTTPS 推給 Agent。',
          },
        ],
      },
      {
        id: 'domains',
        title: '第四步：新增網域、發布 DNS 並開啟收發',
        blocks: [
          {
            type: 'steps',
            items: [
              {
                title: '在「網域管理」新增網域並綁定到本 VPS 服務商',
                text: '保存時主程式呼叫 Go `POST /v1/domains`。Go 會為網域產生 RSA-2048 DKIM 金鑰對並回傳 4 類記錄（見下表）。**前提是你已經在「部署與同步」裡同步過 `publicHostname`**，否則新增網域會報未設定 `publicHostname`。',
              },
              {
                title: '到 DNS 業者發布記錄',
                text: '建議用子網域（如 `inbox.example.com`），避免覆蓋根網域已有企業信箱 MX。',
              },
              {
                title: '按「驗證」',
                text: '主程式呼叫 `POST /v1/domains/{domain}/verify` 並刷新網域詳情。Go 平行查詢 MX、SPF、DKIM、DMARC（共用 12s 總逾時）；MX 包含 `publicHostname`、SPF 以 `v=spf1` 開頭、DKIM 公鑰相符即視為 `verified`（DMARC 單獨顯示、不阻塞驗證）。',
              },
              {
                title: '開啟「接收郵件 / 發送郵件」',
                text: '驗證通過後開啟網域收發開關，發外部郵件測試投遞狀態與回信閉環。',
              },
            ],
          },
          {
            type: 'table',
            headers: ['記錄類型', '主機名稱（Name）', '值（範例）', '作用'],
            rows: [
              ['MX', '`你的網域`（如 `inbox.example.com`）', '`{publicHostname}`（優先級 10）', '把該網域的外部來信投遞到 VPS'],
              ['TXT（SPF）', '`你的網域`', '`v=spf1 mx ~all`', '宣告只有該網域 MX 伺服器可以代發'],
              ['TXT（DKIM）', '`asms._domainkey.你的網域`', '以介面回傳的長公鑰字串為準（`p=...`）', '出站郵件 DKIM 簽章驗證'],
              ['TXT（DMARC）', '`_dmarc.你的網域`', '`v=DMARC1; p=none`（可後續收緊）', '宣告 DMARC 策略與對齊'],
            ],
          },
          {
            type: 'list',
            items: [
              '**反開放轉發與白名單**：公網 25 埠只接受目前白名單 `dyn.Domains` 內網域的 `RCPT`，其他一律回 `554 Relay access denied`。在 asms2 建立網域會自動加入白名單；將網域改為 `disabled` 會呼叫 `PATCH` 移出白名單；刪除網域會呼叫 `DELETE` 清理 Agent 上的網域檔案與 DKIM 金鑰。「同步配置到 VPS」會用目前未停用綁定網域**全量替換**白名單。',
              '**Catch-all 與路由**：白名單內網域按 catch-all 接收來信，具體投遞給哪個信箱由 asms2 按 `to` 比對；不存在的地址或已過期別名會寫入「未路由郵件」（`unrouted_message`），SMTP 層仍回 250 收信。',
              '**DKIM 不可恢復警告**：selector 固定為 `asms`；刪除網域會一併刪除 Agent 上的 DKIM 私鑰，之後重新新增同一網域會產生**全新金鑰對**，必須同步更新 DNS 裡的 DKIM TXT 再按驗證。',
            ],
          },
        ],
      },
      {
        id: 'ops',
        title: '維運排查指令與 Webhook 重試 / 死信機制',
        blocks: [
          {
            type: 'code',
            label: '常用維運指令（<token> 換成 ASMS_VPS_API_TOKEN）',
            code: vpsOpsCommands(),
          },
          {
            type: 'p',
            text: '`/v1/status` 關鍵欄位：`publicHostname`、`webhookConfigured`、`domainCount`、`outboundQueued`（出站排隊數）、`webhookPending`（待推回呼數）、`webhookDead`（死信數）、`webhookOldestPendingSeconds`（最老待推任務年齡）、`lastWebhookError`、`lastOutboundError`。若佇列全部推送成功，`lastWebhookError` 會自動清空。',
          },
          {
            type: 'table',
            headers: ['回呼回傳結果', 'Agent 的處理策略'],
            rows: [
              ['`2xx`', '推送成功，刪除佇列任務'],
              ['`400` / `413` / `422`', '視為不可恢復，立即移入死信目錄 `webhooks-dead/`'],
              ['`401` / `403` / `404` / `408` / `425` / `429` / `5xx` / 網路錯誤', '退避重試（`15s → 30s → 1m → 3m → 10m` 封頂，遵守 `Retry-After` 最長 1h），最長重試 **72 小時**，逾時轉入死信'],
            ],
          },
          {
            type: 'p',
            text: '修復金鑰或端點設定並重新同步後：仍在 72h 內的活動佇列任務會自動補投；已進死信的任務呼叫上面的 `POST /v1/webhooks/replay-dead` 重放回活動佇列（保留原 `webhook-id`，主程式按 `(endpointId, webhook-id)` 去重，重複重放不會重複入庫）。',
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: '常見問題速查與已知限制',
        blocks: [
          {
            type: 'table',
            headers: ['現象', '原因與處理方法'],
            rows: [
              ['報「API Base URL 必須使用 https」', '正式環境強制公網 HTTPS；先用 Caddy / Nginx 替 `127.0.0.1:8080` 配好憑證反向代理再保存'],
              ['同步失敗：站點 URL 非 https', '「站點資訊」的站點 URL 或 `BETTER_AUTH_URL` 非本機回環位址時必須用 `https://`'],
              ['同步回傳 400 / 429', '400 看回傳的具體 message（網域格式、`version`、回呼位址限制）；429 表示 1 分鐘內該來源 IP 密碼錯超過 20 次，按 `Retry-After` 稍後重試並核對 API Token'],
              ['同步 502 或連線逾時', '用上方帶 Token 的 `curl ... /v1/status` 測試連通性，確認 Caddy/Nginx 指向 `127.0.0.1:8080`、防火牆放行 443，並看 `journalctl` 日誌'],
              ['新增網域報 `publicHostname` 未設定', '先在「部署與同步」填好 `publicHostname` 並按一次同步，再新增網域'],
              ['網域驗證一直 `pending`', '展開 DNS 記錄看每條的 `status`：MX 是否指向 `publicHostname`、DKIM TXT 是否完整（DNS 面板自動分段屬正常）、SPF 首段是否 `v=spf1`；剛改 DNS 等 TTL 生效'],
              ['外部來信收不到', '`dig MX 你的網域` 檢查指向；雲端安全群組放行**入站 25**；看 `journalctl` 是否出現 `RCPT 554`（網域未加入白名單/已停用）；到後台「未路由郵件」查是否因信箱不存在、`receivingEnabled=false` 或別名過期被判為未路由'],
              ['發件一直是 `sent` 後變 `failed` 或持續 `outboundQueued`', '檢查雲端業者**出站 TCP 25** 是否解封、`/v1/status` 的 `lastOutboundError`、目標網域 MX 與 Null MX（`.` 直接退信）、PTR 與 SPF/DKIM 信譽。重試退避為 `1m, 5m, 15m, 30m, 1h`，最多 24 次或 24 小時'],
              ['狀態顯示 `failed` 而不是 `bounced`', '刻意區分的語意：收件人 RCPT 5xx 才是地址無效退信（`bounced`）；`MAIL FROM` 網域被拒或 `DATA` 內容/策略被 5xx 攔截記為 `failed`'],
              ['發件成功後（`delivered`）又收到 `bounced`', '只有收到真實 DSN 退信（RFC 3464 `Action: failed` 或 5.x 狀態）才會更新為退信；休假自動回覆（OOO）與垃圾回信不會誤觸發'],
              ['發現 `webhookDead > 0`', '查 `lastWebhookError` 和日誌：401 多為端點金鑰改過沒同步 → 重新按同步；已進死信 → 執行 `replay-dead` 重放'],
              ['大附件來信對方收到 552 退信', '原始 MIME 超過 **3.5MB** 或單行超長時，Agent 在 `DATA` 階段回 `552` 永久拒收（避免主程式 5,000,000 字元 Webhook 上限被 Base64 撐爆），不重投'],
            ],
          },
          {
            type: 'list',
            items: [
              '**多收件人信封限制**：公網 SMTP 一封交易裡多個 `RCPT TO` 只入庫到第一個可投遞的本站信箱（其餘地址保留在該郵件的 `to` 裡）。群發/郵件清單情境建議選按收件人拆分事件的 API 服務商。',
              '**不支援用戶端 SMTP AUTH**：25 埠只接受外部 MTA 投遞，不提供帳號密碼登入代發；主程式發信走 HTTPS API。',
              '**備份**：`/var/lib/asms2-vps` 存有 DKIM 私鑰、同步設定和未推完佇列，刪除佇列檔案後無法從主程式補拉內文，建議定期備份。',
            ],
          },
        ],
      },
    ],
  },

  resend: {
    kind: 'resend',
    title: 'Resend 接入指南',
    summary:
      '支援發件、收件、網域 API 與 Webhook 全鏈路，是接入最標準的服務商。收件 Webhook 只推中繼資料，內文由系統自動呼叫 Resend Receiving API 拉取。',
    capabilities: ['支援發件', '支援收件', '支援網域 API'],
    sections: [
      {
        id: 'fields',
        title: '欄位填寫與 API Key 權限',
        blocks: [
          {
            type: 'table',
            headers: ['表單欄位', '填寫說明'],
            rows: [
              ['類型 / 名稱', '類型選 `Resend`，名稱預設 `Resend`（自訂標籤方便區分多個帳號）'],
              ['API Key', 'Resend 控制台 → API Keys → Create API Key，形如 `re_...`。需要發件（`emails.send`）、收件讀取與網域管理權限（用於自動建網域與驗證）'],
              ['API Base URL', '一般**留空**用官方預設位址；自建代理閘道才填寫'],
              ['設為預設發件', '希望主程式優先用 Resend 發信時開啟（同時會把其他服務商的預設發件關閉）'],
            ],
          },
          {
            type: 'p',
            text: '金鑰保存後以 AES-256-GCM 加密儲存，介面只顯示末四位，不回顯完整明文。',
          },
        ],
      },
      {
        id: 'domain',
        title: '網域與 DNS 配置',
        blocks: [
          {
            type: 'steps',
            items: [
              { title: '新增網域', text: '在「網域管理 → 添加網域」選擇本 Resend 服務商，系統會自動呼叫 Resend API 建立網域並回傳 DNS 記錄。' },
              { title: '發布 DNS', text: '按回傳結果新增 SPF（TXT）、DKIM（`resend._domainkey.…` 的 CNAME）與收件 MX。建議用獨立子網域（如 `mail.example.com`），避免覆蓋根網域已有的企業信箱 MX。' },
              { title: '驗證並開啟開關', text: '回到網域卡片按「驗證」，狀態變為 `verified` 後開啟「發送郵件 / 接收郵件」。' },
            ],
          },
          {
            type: 'callout',
            tone: 'warning',
            text: '如果網域已經有 Google Workspace / M365 等企業郵 MX，**務必改用子網域**，否則發布後整個網域的來信都會被改投到 Resend。',
          },
        ],
      },
      {
        id: 'webhook',
        title: 'Webhook 配置與驗證閉環',
        blocks: [
          {
            type: 'steps',
            items: [
              { title: '在後台新建端點', text: '在「收件 Webhook → 新建端點」選擇本 Resend 服務商。先複製彈窗裡預產生的回呼位址：`{origin}/api/webhooks/resend/<endpointId>`（關閉未保存不會保留）。' },
              { title: '在 Resend 建立 Webhook', text: 'Resend 控制台 → Webhooks → Add Webhook，貼上回呼 URL。必勾 `email.received`；建議同時勾 `email.sent`、`email.delivered`、`email.bounced`、`email.complained`、`email.failed`、`email.delivery_delayed`。' },
              { title: '回填簽章金鑰', text: '把 Resend 給出的 Signing Secret（形如 `whsec_...`）貼回後台端點的「簽章金鑰」並保存。驗簽採用 Svix（`svix-id` / `svix-timestamp` / `svix-signature`）。' },
            ],
          },
          { type: 'p', text: '最後用外部信箱給站內某個信箱發一封信，約 20 秒內（列表輪詢週期）在收件匣出現，再回覆一封確認發件狀態回寫，即完成閉環。' },
        ],
      },
      {
        id: 'troubleshooting',
        title: '常見問題',
        blocks: [
          {
            type: 'list',
            items: [
              '**收不到信**：`dig MX 網域` 確認 MX 已指向 Resend 且 Resend 網域狀態已 verified；檢查後台端點是否啟用、簽章金鑰是否填對（錯誤會回傳 401）。',
              '**收到信但內文為空或解析失敗**：API Key 缺少 Receiving 讀取權限，導致後台回查 `/emails/receiving/{id}` 失敗。',
              '**Webhook 401**：`whsec_` 金鑰要原文貼上；若剛重設金鑰需同步更新後台端點。',
            ],
          },
        ],
      },
    ],
  },

  unitpost: {
    kind: 'unitpost',
    title: 'UnitPost 接入指南',
    summary:
      '支援發件、收件與網域 API。收件預設是關閉的，必須在 UnitPost 控制台（或 API）單獨開啟 Receiving 並發布獨立 MX 記錄。',
    capabilities: ['支援發件', '支援收件', '支援網域 API'],
    sections: [
      {
        id: 'fields',
        title: '欄位填寫',
        blocks: [
          {
            type: 'table',
            headers: ['表單欄位', '填寫說明'],
            rows: [
              ['API Key', 'UnitPost 控制台 → API Keys 建立，建議最小權限包含 `emails:send`、`emails:read`（回拉收件內文必需）、`domains:write`'],
              ['API Base URL', '選填，預設 `https://www.unitpost.com`；使用自建/代理位址時填寫'],
            ],
          },
        ],
      },
      {
        id: 'domain',
        title: '網域、發信驗證與開啟 Receiving',
        blocks: [
          {
            type: 'steps',
            items: [
              { title: '在後台新增網域', text: '選擇 UnitPost 服務商，自動呼叫 `POST /api/v1/email/domains` 並回傳 SPF / DKIM / MAIL FROM 記錄，到 DNS 發布後按「驗證」。網域狀態為 `verified`（或 `degraded`）時可發信，`failed` 不可發。' },
              { title: '開啟 Receiving', text: '去 UnitPost 控制台 → 網域 → Receiving 開啟（或用 API `PATCH /api/v1/email/domains/{id}` 設 `capabilities.receiving = "enabled"`）。' },
              { title: '發布收件 MX 並複核', text: '把回傳的 `receiving.record`（MX）發布到 DNS，回後台按「驗證」確認 `receiving.status = verified`。後台網域 DNS 列表會合併顯示該收件 MX。' },
            ],
          },
          {
            type: 'callout',
            tone: 'warning',
            text: 'UnitPost 建議為收件使用**獨立子網域**（如 `inbox.example.com`）。網域已有企業信箱 MX 時不要開啟 Receiving，否則所有來信會被改道。',
          },
        ],
      },
      {
        id: 'webhook',
        title: 'Webhook 配置（Svix）',
        blocks: [
          {
            type: 'steps',
            items: [
              { title: '後台新建端點並複製位址', text: '「收件 Webhook → 新建端點」選 UnitPost，複製預產生位址 `{origin}/api/webhooks/unitpost/<endpointId>`。' },
              { title: 'UnitPost 控制台建 Webhook', text: '訂閱 `email.received`，以及 `email.sent` / `email.delivered` / `email.bounced` / `email.complained` / `email.failed` / `email.suppressed` / `email.delivery_delayed`。' },
              { title: '回填簽章金鑰', text: '把端點詳情裡的 Svix Signing Secret（`whsec_...`）原文貼回後台保存。' },
            ],
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: '常見問題',
        blocks: [
          {
            type: 'list',
            items: [
              'Webhook 用 `svix-id` / `svix-timestamp` / `svix-signature` 驗簽，時間窗 ±5 分鐘。',
              '只收到入站事件卻沒有內文：檢查 API Key 是否有 `emails:read` 權限。',
            ],
          },
        ],
      },
    ],
  },

  ahasend: {
    kind: 'ahasend',
    title: 'AhaSend 接入指南',
    summary:
      '歐盟區交易郵件服務。除了 API Key 還必須填 Account ID（帳號 UUID）。投遞事件走 Webhooks，入站郵件走 Routes（`message.routing` 事件自帶內文與附件）。',
    capabilities: ['支援發件', '支援收件', '支援網域 API', '需要 Account ID'],
    sections: [
      {
        id: 'fields',
        title: 'API Key 與 Account ID',
        blocks: [
          {
            type: 'table',
            headers: ['表單欄位', '填寫說明'],
            rows: [
              ['API Key', 'AhaSend 控制台 → API Keys → 建立 v2 Key，作用域至少包含 `messages:send:all`（或按網域 `messages:send:{domain}`）以及 `domains:read` / `domains:write`'],
              ['Account ID', '**必填**：AhaSend 控制台帳號設定裡的帳號 UUID。介面路徑是 `/v2/accounts/{account_id}/...`，缺少則無法呼叫任何介面'],
              ['API Base URL', '選填，預設 `https://api.ahasend.com`'],
            ],
          },
        ],
      },
      {
        id: 'domain',
        title: '網域與收件 Routes',
        blocks: [
          {
            type: 'list',
            items: [
              '**發信網域**：後台新增網域後呼叫 `POST /domains` 回傳 `dns_records`，發布後按「驗證」（呼叫 `check-dns`）。`dns_valid = true` 視為 `verified`，網域被暫停（`paused`）時不能發信。',
              '**收件 MX**：先把網域 MX 指向 AhaSend 控制台給出的主機名稱（同樣建議獨立子網域）。',
              '**收件 Routes**：入站必須在控制台 Routes → 新建路由，設定地址比對模式（如 `*@inbox.example.com`），Webhook 目標填本站端點 URL，並打開「包含附件 / 標頭」選項，內文和附件才會出現在 payload 裡。',
            ],
          },
        ],
      },
      {
        id: 'webhook',
        title: '兩類金鑰：Route Secret vs Webhook Secret',
        blocks: [
          {
            type: 'table',
            headers: ['用途', '來源', '金鑰前綴', '事件'],
            rows: [
              ['接收外部來信（核心）', 'Routes 裡設定的 Route secret', '`aha-rsec-...`', '`message.routing`（自帶內文與附件）'],
              ['回寫投遞狀態', '控制台 Webhooks 建立的端點 secret', '`aha-whsec-...`', '`message.reception` / `message.delivered` / `message.transient_error` / `message.bounced` / `message.failed` / `message.suppressed`'],
            ],
          },
          {
            type: 'p',
            text: '回呼位址統一為 `{origin}/api/webhooks/ahasend/<endpointId>`。貼上金鑰時保留 `aha-rsec-` 或 `aha-whsec-` 完整前綴原文，不要 base64 解碼。若入站和投遞狀態分用不同金鑰的端點，請在後台建兩個端點分別對應 Route URL 和普通 Webhook URL。',
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: '常見問題',
        blocks: [
          {
            type: 'list',
            items: [
              '回傳 401：最常見是把 Route 配了 `aha-whsec-` 金鑰或把前綴刪了，核對金鑰原文。',
              '收不到入站：檢查 MX、Route 是否啟用且地址模式相符 `*@網域`，以及 Route 的 Webhook URL 是否指向對應端點。',
              '發信報 403/404：檢查 Account ID 是否正確，以及 API Key 是否有目標網域的發送權限。',
            ],
          },
        ],
      },
    ],
  },

  groundmail: {
    kind: 'groundmail',
    title: 'Groundmail 接入指南',
    summary:
      '發信欄位相容 Resend（`gm_...` Key），但網域介面、入站回查路徑和 Stripe 風格驗簽都是 Groundmail 自有實作，請直接選 `Groundmail` 類型。',
    capabilities: ['支援發件', '支援收件', '支援網域 API'],
    sections: [
      {
        id: 'fields',
        title: '欄位填寫',
        blocks: [
          {
            type: 'table',
            headers: ['表單欄位', '填寫說明'],
            rows: [
              ['API Key', 'Groundmail 控制台 → API Keys 建立，形如 `gm_...`。需具備發件、收件讀取（`GET /received-emails`）與網域讀寫權限'],
              ['API Base URL', '選填，預設 `https://api.groundmail.dev`'],
            ],
          },
        ],
      },
      {
        id: 'domain',
        title: '網域驗證與開啟入站',
        blocks: [
          {
            type: 'steps',
            items: [
              { title: '新增網域並發 DNS 記錄', text: '後台呼叫 `POST /domains`，回傳所有權 TXT（`_groundmail.<網域>`）、DKIM（`<selector>._domainkey`）和 return-path（`send.` 子網域 CNAME）。發布後可按「驗證」。' },
              { title: '理解驗證標準', text: 'DKIM 和 return-path 都被確認後狀態才為 `verified`，DMARC 只顯示不阻塞。剛發布 DNS 時 Groundmail 可能回傳 400，隔幾分鐘再按驗證即可。' },
              { title: '手動開啟 Inbound（必做）', text: '去 Groundmail 控制台 → 網域開啟 `inbound`（或 API `PATCH /domains/{id}` 傳 `{ "inbound_enabled": true }`）。' },
              { title: '發布入站 MX', text: '發布 `<你的網域> MX 10 mx.groundmail.dev`，回後台按「驗證」讓列表合併 `inbound_records`，確認 `inbound_status = active`。' },
            ],
          },
          {
            type: 'callout',
            tone: 'warning',
            text: '請務必使用獨立子網域（如 `mail.example.com`）開啟入站 MX，避免覆蓋根網域企業郵 MX。',
          },
        ],
      },
      {
        id: 'webhook',
        title: 'Webhook 配置（Stripe 風格簽章）',
        blocks: [
          {
            type: 'list',
            items: [
              '先在後台新建端點拿到 `{origin}/api/webhooks/groundmail/<endpointId>`。',
              '在 Groundmail 控制台 → Webhooks 新建，訂閱 `email.received` 以及常用 `email.*` 投遞狀態事件。',
              '簽章金鑰 `whsec_...` **只在建立時回傳一次**，立刻原文貼回後台端點保存。',
              '驗簽頭為 `Groundmail-Signature: t=<秒>,v1=<hex>`，金鑰用 `whsec_...` 原文，時間窗 ±5 分鐘。',
            ],
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: '常見問題',
        blocks: [
          { type: 'list', items: ['`email.opened` / `email.clicked` / `mailbox.*` 等未對應事件會記為 `ignored`，不影響收發。', '收件內文拉取失敗請檢查 Key 是否有 `GET /received-emails` 權限。'] },
        ],
      },
    ],
  },

  mailtrap: {
    kind: 'mailtrap',
    title: 'Mailtrap 接入指南',
    summary:
      '發信走 `send.api.mailtrap.io`，網域與收件管理走 `mailtrap.io/api`。網域 DNS 通過後還有一道合規審核（`compliant`），審核未過前本地顯示 `pending` 是正常現象。',
    capabilities: ['支援發件', '支援收件', '支援網域 API', '批次 Webhook'],
    sections: [
      {
        id: 'fields',
        title: 'API Token 填寫',
        blocks: [
          {
            type: 'table',
            headers: ['表單欄位', '填寫說明'],
            rows: [
              ['API Key', 'Mailtrap 控制台 → Settings → API Tokens 建立 Token，權限至少開 Email Sending、Inbound（讀收件）以及網域讀寫'],
              ['Account ID', '不需要，留空即可'],
              ['API Base URL', '一般留空（預設 `https://mailtrap.io`）。只作用於管理側介面，發信位址固定是 `https://send.api.mailtrap.io/api/send`'],
            ],
          },
        ],
      },
      {
        id: 'domain',
        title: '發信網域與 Inbound 收件匣',
        blocks: [
          {
            type: 'steps',
            items: [
              { title: '新增發信網域', text: '後台呼叫 `POST /api/domains` 回傳 SPF、兩條 DKIM 和 DMARC。`dns_verified=true` 且 `compliance_status=compliant` 才對應為 `verified`；`non_compliant` / `suspended` / `demo_exhausted` 為 `failed`，其餘為 `pending`。' },
              { title: '等待合規審核', text: '後台「驗證」按鈕是重新拉取網域詳情。DNS 通過後通常還需幾分鐘合規審核，顯示 `pending` 時等審核通過再發信。' },
              { title: '建 Inbound 收件匣（入站）', text: '在 Mailtrap 控制台 → Inbound 先建 folder 再建 inbox，選擇 **custom domain** 並關聯上一步的發送網域，inbox 地址顯示為 `*@你的網域`（catch-all）。' },
              { title: '發布入站 MX', text: '發布回傳的 `inbound_mx` MX 記錄（或刷新網域後查看該記錄）。若網域已有企業郵 MX，請改用獨立子網域。' },
            ],
          },
        ],
      },
      {
        id: 'webhook',
        title: 'Webhook 配置',
        blocks: [
          {
            type: 'list',
            items: [
              '回呼位址：`{origin}/api/webhooks/mailtrap/<endpointId>`（入站與發信事件可以打同一個位址）。',
              '入站：Mailtrap Webhooks 裡類型選 **Inbound Inboxes**，選中剛建的收件匣。投遞狀態選 **Email Sending** 並訂閱 `delivery` / `bounce` 等事件。',
              '簽章金鑰：Webhook 詳情裡的 signing secret（**32 位十六進位**），**原文**貼回後台端點。',
            ],
          },
          { type: 'p', text: 'Mailtrap 是**批次推送**：大約每 30 秒把事件打包成 `{ "events": [...] }` 發一次。同批部分失敗時後台回傳 5xx 讓 Mailtrap 重投，已處理事件會被去重鍵擋住，因此收信最長可能有約 30 秒額外延遲。' },
        ],
      },
      {
        id: 'troubleshooting',
        title: '常見問題',
        blocks: [
          { type: 'list', items: ['驗簽頭為 `Mailtrap-Signature`，要求用原始請求體計算；代理或 CDN 改寫 body 會導致 401。', '網域一直 `pending`：檢查 Mailtrap 控制台裡的 `compliance_status` 是否還在審核中。'] },
        ],
      },
    ],
  },

  plunk: {
    kind: 'plunk',
    title: 'Plunk 接入指南',
    summary:
      '使用 Secret Key（`sk_` 開頭，不是 `pk_`）呼叫介面。入站是透過 **Workflows（工作流）** 的 Webhook 步驟把 `email.received` 轉發到本站。',
    capabilities: ['支援發件', '支援收件', '支援網域 API', '支援自建實例'],
    sections: [
      {
        id: 'fields',
        title: '欄位填寫',
        blocks: [
          {
            type: 'table',
            headers: ['表單欄位', '填寫說明'],
            rows: [
              ['API Key', 'Plunk 控制台 → 專案 Settings → API Keys → 複製 **Secret Key**（`sk_` 開頭）。`pk_` 公開 Key 只能調 `/v1/track`，發信會 401'],
              ['API Base URL', '託管版**留空即可**（預設 `https://next-api.useplunk.com`）。舊位址 `api.useplunk.com` 已下線回傳 410，別填它。自建實例填實例位址（不要帶 `/api`）'],
              ['Account ID', '不用填'],
            ],
          },
        ],
      },
      {
        id: 'domain',
        title: '網域與入站 MX',
        blocks: [
          {
            type: 'list',
            items: [
              '後台新增網域會自動產生 **3 條 DKIM CNAME**（發信必需缺一不可）以及 `plunk.<網域>` 子網域的 MAIL FROM MX/TXT。',
              '**入站 MX（選用）**：`MX <你的網域> → inbound-smtp.<SES 區域>.amazonaws.com`（優先級 10）。Plunk 只對**發信已完全驗證（`verified`）**的網域處理入站 MX。',
              '入站是 catch-all。同一個網域若在 Plunk 多個專案裡驗證過，每個專案都會推一份事件，本站按 `messageId` 去重。',
            ],
          },
        ],
      },
      {
        id: 'webhook',
        title: '用工作流（Workflows）配置回呼（關鍵差異）',
        blocks: [
          {
            type: 'steps',
            items: [
              { title: '後台先建端點拿位址和金鑰', text: '「收件 Webhook → 新建端點」選 Plunk。金鑰填你自己定義的一串隨機密碼（作為共享密鑰），回呼位址形如 `{origin}/api/webhooks/plunk/<endpointId>`。' },
              { title: 'Plunk 裡新建 Workflow', text: 'Plunk 控制台 → **Workflows** → 新建，觸發器（Trigger）選 `email.received`。' },
              { title: '新增 Webhook 步驟', text: '加一個 **Webhook** 步驟：URL 填端點位址；Method 選 `POST`；Headers 填 `{"X-Plunk-Secret": "<與後台端點完全一致的密鑰>"}`；**Body 留空**用預設載荷（Plunk 沒有按 ID 拉取入站郵件的介面，正文在 `event.body` 裡）。' },
              { title: '啟用工作流', text: '**新建的 Workflow 預設是停用狀態，一定要手動啟用！** 需要投遞狀態回寫的話，再為 `email.sent` / `email.delivery` / `email.bounce` / `email.complaint` 各建一個工作流，用同樣的 Header 指向同一個端點 URL。' },
            ],
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: '常見問題',
        blocks: [
          { type: 'list', items: ['Plunk 的 Activity 裡能看到 Inbound，但本站收不到：通常是 Workflow 沒啟用、觸發器選錯、或 Header 名/值寫錯（必須是 `X-Plunk-Secret`）。', '`email.open` / `email.click` 等事件不用訂閱，會記為 `ignored`。'] },
        ],
      },
    ],
  },

  reloop: {
    kind: 'reloop',
    title: 'Reloop 接入指南',
    summary:
      '驗證標頭是 `x-api-key: rl_...`（不是 Bearer）。支援收發與網域 API；入站 Webhook 只帶中繼資料，內文由本站拿 `email_id` 調介面回查。',
    capabilities: ['支援發件', '支援收件', '支援網域 API'],
    sections: [
      {
        id: 'fields',
        title: 'API Key 與網域 DNS',
        blocks: [
          {
            type: 'list',
            items: [
              'Reloop 控制台 → API Keys → 新增，複製 `rl_` 開頭的 Key 填入 API Key。Account ID 不用填；API Base URL 一般留空（預設 `https://reloop.sh`）。',
              '後台新增網域時一次性傳了 `sending_email: true` 和 `receiving_email: true`，介面回傳的 `dnsRecords[]` 會全部寫入網域記錄。',
              '網域 `status = active` 才對應為 `verified`。點「驗證」會觸發 `verify` 介面，但 Reloop 是**非同步檢查 DNS**（只回傳 `verifying`），過十幾秒再按一次即可。',
              '發布記錄時包含 `purpose=receiving` 的那條收件 MX（通常指向 `inbound.reloop.sh`）。根網域已有企業郵 MX 時請換獨立子網域。',
            ],
          },
        ],
      },
      {
        id: 'webhook',
        title: 'Webhook 配置（帳號級端點）',
        blocks: [
          {
            type: 'steps',
            items: [
              { title: '後台新建端點', text: '複製回呼位址 `{origin}/api/webhooks/reloop/<endpointId>`。' },
              { title: 'Reloop 控制台新增 Webhook', text: 'Reloop 控制台 → Webhooks → 新建端點，URL 填上面的位址。至少勾 `email.received`；建議加勾 `email.sent` / `email.delivered` / `email.bounced` / `email.failed` / `email.complained` / `email.delivery_delayed`。' },
              { title: '回填簽章金鑰', text: '把端點詳情裡的簽章金鑰（`whsec_...`）原文貼回後台保存。驗簽格式 `Reloop-Signature: t=<秒>,v1=<hex>`，金鑰按原文使用。' },
            ],
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: '常見問題',
        blocks: [
          { type: 'list', items: ['Reloop 面板 Inbox 裡有信、本站收不到：先確認 Webhook 訂閱了 `email.received`；另外確認控制台是否給任意收件地址自動建了 Inbox。', '時間窗 ±5 分鐘；去重優先用 `Reloop-Id`（`whev_...`）。'] },
        ],
      },
    ],
  },

  cloudflare: {
    kind: 'cloudflare',
    title: 'Cloudflare Email Routing 接入指南',
    summary:
      '**只支援收件，不支援發件**；不需要 API Key，也沒有網域 API。原理是由部署在 Cloudflare Workers 上的腳本接收 Email Routing 轉發的原始郵件並簽章 POST 回本站。',
    capabilities: ['僅支援收件', '無需 API Key', '需部署 Cloudflare Worker'],
    sections: [
      {
        id: 'overview',
        title: '建立服務商（無需金鑰）',
        blocks: [
          {
            type: 'steps',
            items: [
              { title: '新增 Cloudflare Email Routing 服務商', text: '類型選 `Cloudflare Email Routing`，填個名稱直接保存。表單裡沒有 API Key / Account ID / API Base URL。' },
              { title: '打開「生成 Worker 代碼」', text: '保存後會自動彈出 Worker 彈窗（以後可按服務商卡片上的「生成 Worker 代碼」重開）。先在彈窗裡選或新建一個收件 Webhook 端點。' },
            ],
          },
          { type: 'callout', tone: 'info', text: '產生代碼前，請確保後台「站點資訊」裡已設定 **站點 URL**（或環境變數 `BETTER_AUTH_URL`）。網域 DNS 需託管在 Cloudflare（Email Routing 要求網域在 Cloudflare 帳號下完成 onboarding）。' },
        ],
      },
      {
        id: 'worker',
        title: '部署 Cloudflare Worker 與金鑰',
        blocks: [
          {
            type: 'steps',
            items: [
              { title: '記錄端點簽章金鑰', text: '新建端點時隨機產生的金鑰只在目前彈窗工作階段顯示一次。**先複製保存它**；忘了的話去「收件 Webhook」按「編輯」重設金鑰。' },
              { title: '部署 Worker', text: 'Cloudflare 控制台 → Workers & Pages → 建立 Worker，把彈窗裡產生的代碼整段貼上並 Deploy。' },
              { title: '設定 Worker Secret', text: '進入該 Worker → Settings → Variables and Secrets → 新增 Secret：名稱固定為 `ASMS_WEBHOOK_SECRET`，值填對應端點的簽章金鑰（至少 8 位）。' },
              { title: '綁定 Email Routing', text: '到 Cloudflare 控制台對應網域的 Email Routing 設定裡，把 Catch-all（或指定地址）的接收動作設為 **Send to a Worker**，選擇剛部署的 Worker。' },
            ],
          },
        ],
      },
      {
        id: 'domain',
        title: '在 asms2 新增網域並手動標記驗證',
        blocks: [
          {
            type: 'list',
            items: [
              'Cloudflare 沒有網域管理 API，要在後台「網域管理」手動新增這個網域（綁定到該 Cloudflare 服務商）。',
              '確認 Cloudflare 側 Email Routing 已啟用且 MX 已生效後，在後台網域卡片按「標記已驗證」，再開啟「接收郵件」開關。',
              'Cloudflare 只收不發：網域的「發送郵件」開關會隱藏。如需發信，請另配一家發信服務商作為預設發件。',
            ],
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: '常見問題',
        blocks: [
          { type: 'list', items: ['Worker 回傳 401：Worker 的 `ASMS_WEBHOOK_SECRET` 與後台端點金鑰不一致。', '郵件根本沒進 Worker：檢查 Cloudflare Email Routing 的路由動作是否確實選了 `Send to a Worker` 並綁定了正確的 Worker。'] },
        ],
      },
    ],
  },

  custom: {
    kind: 'custom',
    title: '相容 Resend 協議（自訂閘道）接入指南',
    summary:
      '複用 Resend 適配器，只是把 API 基位址換成你填寫的閘道位址。適用於真正完整實作 Resend API 與 Svix 回呼協議的自建閘道或代理轉發服務。',
    capabilities: ['支援發件', '支援收件', '支援網域 API', '必須填 API Base URL'],
    sections: [
      {
        id: 'fields',
        title: '欄位填寫與適用邊界',
        blocks: [
          {
            type: 'table',
            headers: ['表單欄位', '填寫說明'],
            rows: [
              ['API Key', '自訂閘道要求的 Bearer API Key（以你的閘道簽發為準）'],
              ['API Base URL', '**必填**：相容 Resend 協議的服務根位址，例如 `https://mail.example.com`（不要帶 `/emails` 後綴）'],
            ],
          },
          {
            type: 'callout',
            tone: 'warning',
            text: '它要求閘道支援：`POST /emails` 發信、`GET /emails/receiving/{id}` 拉取入站內文、網域管理 REST 介面，以及 **Svix 風格簽章標頭**。Groundmail 這類只是欄位長得像 Resend 的服務請選它自己的類型。',
          },
        ],
      },
      {
        id: 'webhook',
        title: '網域與 Webhook',
        blocks: [
          {
            type: 'list',
            items: [
              '網域與 DNS 流程與 Resend 一致：新增後自動發現/建立網域並回傳記錄，發布後按「驗證」。',
              '端點回呼位址：`{origin}/api/webhooks/custom/<endpointId>`。簽章金鑰填閘道回傳的 `whsec_...`（Svix secret），原文貼回後台端點。',
            ],
          },
        ],
      },
    ],
  },
}

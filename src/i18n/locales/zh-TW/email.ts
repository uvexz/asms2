import type { EmailResource } from '../en/email'

export const email = {
  verification: {
    subject: '驗證你的郵箱 · {{site}}',
    greeting: '你好，',
    intro: '請點擊下方的按鈕驗證你的郵箱地址：',
    button: '驗證郵箱',
    linkFallback: '如果按鈕無法點擊，請複製以下連結到瀏覽器開啟：',
    expiry: '連結 1 小時內有效。如果不是你本人操作，忽略這封郵件即可。',
    footer: '— {{site}}',
  },
  reset: {
    subject: '重設密碼 · {{site}}',
    greeting: '你好，',
    intro: '有人請求重設這個郵箱地址的密碼。點擊下方的按鈕設定新密碼：',
    button: '重設密碼',
    linkFallback: '如果按鈕無法點擊，請複製以下連結到瀏覽器開啟：',
    expiry:
      '連結 1 小時內有效，且只能使用一次。如果不是你本人操作，忽略這封郵件即可，密碼不會被修改。',
    footer: '— {{site}}',
  },
  welcome: {
    subject: '歡迎使用 {{site}}',
    greeting: '你好，{{name}}！歡迎使用 {{site}}。',
    intro: '{{site}} 提供網頁郵件收發與以下核心能力：',
    permanentTitle: '主郵箱',
    permanentText:
      '長期使用的基本地址，可正常收發郵件；可建立數量由帳號等級的主郵箱配額決定。',
    tempTitle: '別名郵箱',
    tempText:
      '適合註冊網站或接收驗證碼：建立後有一段考察期（長度由站點設定），期間收到任意一封郵件即永久保留；逾時未收到則自動失效，不佔主郵箱名額。',
    apiTitle: 'API 與 Bitwarden',
    apiText:
      '用 API Key 呼叫寄信、讀信、建立郵箱；相容 addy.io 協議，在 Bitwarden 的「產生器 → 使用者名稱 → 轉寄郵箱別名」裡填本站地址和 API Key，就能直接建立別名郵箱。',
    telegramTitle: 'Telegram 通知',
    telegramText:
      '在「個人設定 → 個人資料」的「Telegram 通知」區塊綁定機器人後，新郵件會即時推送，驗證碼會自動識別並突顯顯示；也能用 /new 建別名郵箱、查看正文與回信。',
    otherTitle: '更多能力',
    otherText:
      '支援多網域接入、寄信附件（受等級控制）、每日寄信配額、會話合併與到期自動清理。',
    openSource:
      '本專案 asms2 完全開源，程式碼在 {{url}}，支援自架，歡迎自行搭建一套。',
    autoFooter: '本郵件為自動推送，請勿回覆。',
    fromName: '系統自動推送',
    userFallback: '朋友',
  },
} satisfies EmailResource

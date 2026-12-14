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
    greeting: '尊敬的{{name}}，歡迎使用 {{site}}。',
    intro: '{{site}} 是一個輕量的郵箱服務，主要功能包括：',
    permanentTitle: '主郵箱',
    permanentText:
      '固定地址用來日常收信、寄信，一個帳號可以建立多個，數量由配額決定。',
    tempTitle: '別名郵箱',
    tempText:
      '建立後有一段考察期，期間收到任意一封郵件就永久保留；逾時沒收到則自動失效，不佔主郵箱名額。',
    apiTitle: 'API 與 Bitwarden',
    apiText:
      '用 API Key 呼叫寄信、讀信、建立郵箱；相容 addy.io 協議，在 Bitwarden 的「產生器 → 使用者名稱 → 轉寄郵箱別名」裡填本站地址和 API Key，就能直接建立別名郵箱。',
    telegramTitle: 'Telegram 通知',
    telegramText:
      '在個人設定裡綁定 Bot 後，新郵件即時推送，驗證碼會自動辨識並直接顯示；也能用 /new 建立別名郵箱、檢視正文、標記已讀。',
    otherTitle: '其他',
    otherText: '多網域、寄信附件、每日寄信配額、垃圾桶和管理員面板。',
    openSource:
      '本專案 asms2 完全開源，程式碼在 {{url}}，支援自架，歡迎自行搭建一套。',
    autoFooter: '本郵件為自動推送，請勿回覆。',
    fromName: '系統自動推送',
    userFallback: '朋友',
  },
} satisfies EmailResource

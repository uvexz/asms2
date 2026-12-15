import type { DeveloperResource } from '../en/developer'

export const developer = {
  codeBlock: {
    copied: '已複製',
    copy: '複製',
    copyFailed: '複製失敗，請手動選擇',
  },
  apiKey: {
    readFailed: '讀取 API Key 失敗',
    createFailed: '建立失敗',
    sessionNotFresh: '目前登入已超過 24 小時，請登出後重新登入再建立 Key',
    created: 'API Key 已建立，請立即儲存',
    createFailedNetwork: '建立失敗，請檢查網路後重試',
    copied: '已複製',
    copyFailed: '複製失敗，請手動選擇',
    deleteFailedNetwork: '刪除失敗，請檢查網路後重試',
    deleteFailed: '刪除失敗',
    revoked: '已撤銷',
    description:
      '用於指令碼、第三方程式或 Bitwarden 等用戶端呼叫本站介面。金鑰只在建立時顯示一次，請妥善保存',
    name: '名稱',
    namePlaceholder: '例如：Bitwarden / 自動化指令碼',
    create: '建立 Key',
    creating: '建立中…',
    saveNow:
      '請立即複製並保存此 API Key，關閉或重新整理頁面後將無法再次檢視完整內容：',
    copy: '複製',
    closeAria: '關閉金鑰提示',
    loading: '載入 API Key…',
    loadFailedTitle: '讀取 API Key 失敗',
    empty: '暫未建立 API Key。需要呼叫介面時，在上方新增一個。',
    unnamed: '未命名',
    disabled: '已停用',
    createdOn: '建立於 {{time}}',
    createdUnknown: '建立時間未知',
    lastUsed: '最近使用 {{time}}',
    neverUsed: '尚未使用',
    revokeAria: '撤銷 {{name}}',
    revokeTitle: '撤銷 API Key',
    revokeConfirm:
      '確定撤銷「{{name}}」嗎？撤銷後所有使用此金鑰的程式將立即失去存取權限，且無法復原。',
    revoke: '撤銷',
    cancel: '取消',
    revoking: '撤銷中…',
    loadFailed: '讀取 API Key 失敗',
  },
  addy: {
    ttlHours: '{{count}} 小時',
    ttlMinutes: '{{count}} 分鐘',
    copied: '已複製{{label}}',
    copyFailed: '複製失敗，請手動選擇',
    title: 'Bitwarden · addy.io 相容',
    description:
      '在 Bitwarden 的「產生器 → 使用者名稱 → 轉寄郵箱別名」中選擇 Addy.io，即可直接建立本站別名郵箱，無需離開密碼管理器',
    compatible: '相容 addy.io 的建立別名介面',
    noForwarding:
      '本站不做郵件轉寄：Bitwarden 建立的是別名郵箱，收到的郵件會出現在本站郵箱列表裡。建立後 {{ttl}} 考察期內收到任意一封郵件即永久保留；逾時未收到來信則自動失效。',
    step1Title: '在 Bitwarden 開啟產生器',
    step1Body:
      '進入任意登入項的「產生器」，使用者名稱類型選擇轉寄郵箱別名，服務選擇 Addy.io。',
    step2Title: '填寫自架服務 URL',
    step2Body:
      '填入本站地址，Bitwarden 會自動拼接 /api/v1/aliases。結尾不要帶斜線。',
    copyServiceUrl: '服務地址',
    copy: '複製',
    step3Title: '填入 API Key',
    step3Body:
      '使用上方建立的 API Key。若 Key 綁定到單一郵箱，則不能再建立新郵箱，請建立一個未綁定郵箱的 Key。',
    bearerHint: 'Bitwarden 會以 Authorization: Bearer <key> 呼叫',
    step4Title: '填寫郵箱網域',
    step4Body:
      '必須使用本站已開啟「允許建立別名郵箱」的網域。Bitwarden 每次產生都會在該網域下建立隨機前綴地址。',
    domainChoiceOff: '站點已關閉網域選擇，這裡只顯示預設別名網域。',
    loadingDomains: '讀取可用網域…',
    noDomains: '目前沒有可用於建立別名郵箱的網域，請聯絡管理員開啟。',
    copyDomain: '網域',
    recommended: '推薦',
    recommendedFill: '推薦填寫：',
    example: '產生後地址形如 xxxx@{{domain}}',
    endpointExample: '介面範例',
  },
} satisfies DeveloperResource

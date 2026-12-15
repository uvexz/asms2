import type { DeveloperResource } from '../en/developer'

export const developer = {
  codeBlock: {
    copied: '已复制',
    copy: '复制',
    copyFailed: '复制失败，请手动选择',
  },
  apiKey: {
    readFailed: '读取 API Key 失败',
    createFailed: '创建失败',
    sessionNotFresh: '当前登录已超过 24 小时，请退出后重新登录再创建 Key',
    created: 'API Key 已创建，请立即保存',
    createFailedNetwork: '创建失败，请检查网络后重试',
    copied: '已复制',
    copyFailed: '复制失败，请手动选择',
    deleteFailedNetwork: '删除失败，请检查网络后重试',
    deleteFailed: '删除失败',
    revoked: '已吊销',
    description:
      '用于脚本、第三方程序或 Bitwarden 等客户端调用本站接口。密钥只在创建时显示一次，请妥善保存',
    name: '名称',
    namePlaceholder: '例如：Bitwarden / 自动化脚本',
    create: '创建 Key',
    creating: '创建中…',
    saveNow:
      '请立即复制并保存此 API Key，关闭或刷新页面后将无法再次查看完整内容：',
    copy: '复制',
    closeAria: '关闭密钥提示',
    loading: '加载 API Key…',
    loadFailedTitle: '读取 API Key 失败',
    empty: '暂未创建 API Key。需要调用接口时，在上方新建一个。',
    unnamed: '未命名',
    disabled: '已停用',
    createdOn: '创建于 {{time}}',
    createdUnknown: '创建时间未知',
    lastUsed: '最近使用 {{time}}',
    neverUsed: '尚未使用',
    revokeAria: '吊销 {{name}}',
    revokeTitle: '吊销 API Key',
    revokeConfirm:
      '确定吊销「{{name}}」吗？吊销后所有使用此密钥的程序将立即失去访问权限，且无法恢复。',
    revoke: '吊销',
    cancel: '取消',
    revoking: '吊销中…',
    loadFailed: '读取 API Key 失败',
  },
  addy: {
    ttlHours: '{{count}} 小时',
    ttlMinutes: '{{count}} 分钟',
    copied: '已复制{{label}}',
    copyFailed: '复制失败，请手动选择',
    title: 'Bitwarden · addy.io 兼容',
    description:
      '在 Bitwarden 的「生成器 → 用户名 → 转发邮箱别名」中选择 Addy.io，即可直接创建本站别名邮箱，无需离开密码管理器',
    compatible: '兼容 addy.io 的创建别名接口',
    noForwarding:
      '本站不做邮件转发：Bitwarden 生成的是别名邮箱，收到的邮件会出现在本站邮箱列表里。创建后 {{ttl}} 考察期内收到任意一封邮件即永久保留；超时未收到来信则自动失效。',
    step1Title: '在 Bitwarden 打开生成器',
    step1Body:
      '进入任意登录项的「生成器」，用户名类型选择转发邮箱别名，服务选择 Addy.io。',
    step2Title: '填写自托管服务 URL',
    step2Body:
      '填入本站地址，Bitwarden 会自动拼接 /api/v1/aliases。结尾不要带斜杠。',
    copyServiceUrl: '服务地址',
    copy: '复制',
    step3Title: '填入 API Key',
    step3Body:
      '使用上方创建的 API Key。若 Key 绑定到单个邮箱，则不能再创建新邮箱，请创建一个未绑定邮箱的 Key。',
    bearerHint: 'Bitwarden 会以 Authorization: Bearer <key> 调用',
    step4Title: '填写邮箱域名',
    step4Body:
      '必须使用本站已开启「允许创建别名邮箱」的域名。Bitwarden 每次生成都会在该域名下创建随机前缀地址。',
    domainChoiceOff: '站点已关闭域名选择，这里只显示默认别名域。',
    loadingDomains: '读取可用域名…',
    noDomains: '当前没有可用于创建别名邮箱的域名，请联系管理员开启。',
    copyDomain: '域名',
    recommended: '推荐',
    recommendedFill: '推荐填写：',
    example: '生成后地址形如 xxxx@{{domain}}',
    endpointExample: '接口示例',
  },
} satisfies DeveloperResource

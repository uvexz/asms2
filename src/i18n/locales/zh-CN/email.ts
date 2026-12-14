import type { EmailResource } from '../en/email'

export const email = {
  verification: {
    subject: '验证你的邮箱 · {{site}}',
    greeting: '你好，',
    intro: '请点击下面的按钮验证你的邮箱地址：',
    button: '验证邮箱',
    linkFallback: '如果按钮无法点击，请复制以下链接到浏览器打开：',
    expiry: '链接 1 小时内有效。如果不是你本人操作，忽略这封邮件即可。',
    footer: '— {{site}}',
  },
  reset: {
    subject: '重置密码 · {{site}}',
    greeting: '你好，',
    intro: '有人请求重置这个邮箱地址的密码。点击下面的按钮设置新密码：',
    button: '重置密码',
    linkFallback: '如果按钮无法点击，请复制以下链接到浏览器打开：',
    expiry:
      '链接 1 小时内有效，且只能使用一次。如果不是你本人操作，忽略这封邮件即可，密码不会被修改。',
    footer: '— {{site}}',
  },
  welcome: {
    subject: '欢迎使用 {{site}}',
    greeting: '尊敬的{{name}}，欢迎使用 {{site}}。',
    intro: '{{site}} 是一个轻量的邮箱服务，主要功能包括：',
    permanentTitle: '主邮箱',
    permanentText:
      '固定地址用来日常收信、发信，一个账号可以建多个，数量由配额决定。',
    tempTitle: '别名邮箱',
    tempText:
      '创建后有一段考察期，期间收到任意一封邮件就永久保留；超时没收到则自动失效，不占主邮箱名额。',
    apiTitle: 'API 与 Bitwarden',
    apiText:
      '用 API Key 调用发信、读信、建邮箱；兼容 addy.io 协议，在 Bitwarden 的「生成器 → 用户名 → 转发邮箱别名」里填本站地址和 API Key，就能直接创建别名邮箱。',
    telegramTitle: 'Telegram 通知',
    telegramText:
      '在个人设置里绑定 Bot 后，新邮件实时推送，验证码会自动识别并直接显示；也能用 /new 建别名邮箱、查看正文、标记已读。',
    otherTitle: '其他',
    otherText: '多域名、发信附件、每日发件配额、回收站和管理员面板。',
    openSource:
      '本项目 asms2 完全开源，代码在 {{url}}，支持自部署，欢迎自行搭建一套。',
    autoFooter: '本邮件为自动推送，请勿回复。',
    fromName: '系统自动推送',
    userFallback: '朋友',
  },
} satisfies EmailResource

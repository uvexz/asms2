import { useTranslation } from 'react-i18next'

import { Button } from '#/components/base/buttons/button'

export function MessageBody({
  html,
  text,
  srcDoc,
  allowImages,
  onAllowImages,
}: {
  html: string | null
  text: string | null
  srcDoc: string
  allowImages: boolean
  onAllowImages: () => void
}) {
  const { t } = useTranslation('mail')
  if (!html) {
    return (
      <pre className="whitespace-pre-wrap break-words text-body-regular text-text-primary">
        {text || t('reader.noBody')}
      </pre>
    )
  }

  return (
    <div className="overflow-hidden rounded-xl border border-separator-border">
      {!allowImages ? (
        <div className="flex items-center justify-between gap-3 border-b border-separator-border bg-background-tertiary-default px-4 py-2">
          <span className="text-caption-1-regular text-text-secondary">
            {t('reader.imagesHidden')}
          </span>
          <Button size="small" variant="ghost" onClick={onAllowImages}>
            {t('reader.showImages')}
          </Button>
        </div>
      ) : null}
      <iframe
        title={t('reader.bodyTitle')}
        // allow-scripts 故意不给：邮件内容无法执行脚本。
        // allow-popups-to-escape-sandbox 必须给：否则用户点链接打开的新标签页
        // 会继承沙箱标志（等于未授予 allow-scripts），目标站点 JS 被禁用，
        // 登录/支付类页面直接白屏（审计 H1）。逃逸后的弹窗是独立顶层上下文，
        // 邮件内容无法控制它；链接已强制 rel="noopener noreferrer nofollow"。
        sandbox="allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        srcDoc={srcDoc}
        // 故意用 bg-white 而不是语义 token：srcDoc 里的邮件画布固定是 #fff，
        // 换成会随暗色模式翻转的 token 会在加载瞬间露出与正文不一致的底色。
        className="h-[60vh] w-full bg-white"
      />
    </div>
  )
}

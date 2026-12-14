import type { Locale } from '#/i18n/config'
import { getServerT } from '#/i18n/server'
import { escapeHtml } from '#/server/mail/content'
import { sendSystemMail } from '#/server/mail/system'

export async function sendVerificationEmail(input: {
  siteName: string
  to: string
  url: string
  locale: Locale
}) {
  const t = getServerT(input.locale)
  const site = input.siteName
  const subject = t('email:verification.subject', { site })
  const greeting = t('email:verification.greeting')
  const intro = t('email:verification.intro')
  const button = t('email:verification.button')
  const linkFallback = t('email:verification.linkFallback')
  const expiry = t('email:verification.expiry')
  const footer = t('email:verification.footer', { site })
  const text = [greeting, ``, intro, input.url, ``, expiry, ``, footer].join(
    '\n',
  )

  const safeUrl = escapeHtml(input.url)
  const html = `<div style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:15px;line-height:1.6;color:#1f2937">
<p>${escapeHtml(greeting)}</p>
<p>${escapeHtml(intro)}</p>
<p><a href="${safeUrl}" style="display:inline-block;padding:10px 18px;border-radius:10px;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:500">${escapeHtml(button)}</a></p>
<p style="color:#6b7280;font-size:13px">${escapeHtml(linkFallback)}<br /><span style="word-break:break-all">${safeUrl}</span></p>
<p style="color:#6b7280;font-size:13px">${escapeHtml(expiry)}</p>
<p style="color:#9ca3af;font-size:13px">${escapeHtml(footer)}</p>
</div>`

  await sendSystemMail({ to: input.to, subject, text, html })
}

export async function sendPasswordResetEmail(input: {
  siteName: string
  to: string
  url: string
  locale: Locale
}) {
  const t = getServerT(input.locale)
  const site = input.siteName
  const subject = t('email:reset.subject', { site })
  const greeting = t('email:reset.greeting')
  const intro = t('email:reset.intro')
  const button = t('email:reset.button')
  const linkFallback = t('email:reset.linkFallback')
  const expiry = t('email:reset.expiry')
  const footer = t('email:reset.footer', { site })
  const text = [greeting, ``, intro, input.url, ``, expiry, ``, footer].join(
    '\n',
  )

  const safeUrl = escapeHtml(input.url)
  const html = `<div style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:15px;line-height:1.6;color:#1f2937">
<p>${escapeHtml(greeting)}</p>
<p>${escapeHtml(intro)}</p>
<p><a href="${safeUrl}" style="display:inline-block;padding:10px 18px;border-radius:10px;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:500">${escapeHtml(button)}</a></p>
<p style="color:#6b7280;font-size:13px">${escapeHtml(linkFallback)}<br /><span style="word-break:break-all">${safeUrl}</span></p>
<p style="color:#6b7280;font-size:13px">${escapeHtml(expiry)}</p>
<p style="color:#9ca3af;font-size:13px">${escapeHtml(footer)}</p>
</div>`

  await sendSystemMail({ to: input.to, subject, text, html })
}

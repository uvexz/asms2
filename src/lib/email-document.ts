import { rewriteMailtoLinksInHtml } from '#/lib/mailto'

/**
 * 邮件 HTML 的沙盒 iframe 文档。阅读页与写信预览共用同一份：
 * 收件人看到的样子和本机预览用同一套排版，预览才不会骗人。
 *
 * 远程图片默认全部拦截（追踪像素），只有用户点「显示图片」才放行。
 * mailto: 链接重写到同源桥接页，点击后在本站写信窗口预填收件信息，
 * 不跳转外部邮件客户端；沙箱本身仍不开放 allow-scripts。
 */
export function buildSrcDoc(html: string, allowRemoteImages: boolean) {
  const imgSrc = allowRemoteImages
    ? "'self' https: http: data: cid:"
    : 'data: cid:'
  return `<!doctype html><html><head><meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${imgSrc}; style-src 'unsafe-inline'; font-src data:;" />
<base target="_blank" />
<style>
  html,body{margin:0;padding:16px;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;color:#1f2937;background:#fff;word-break:break-word;}
  img{max-width:100%;height:auto;} table{max-width:100%;border-collapse:collapse;}
  a{color:#185fa5;} blockquote{margin:0;padding-left:12px;border-left:3px solid #e5e7eb;color:#4b5563;}
  pre{white-space:pre-wrap;word-break:break-word;}
</style></head><body>${rewriteMailtoLinksInHtml(html)}</body></html>`
}

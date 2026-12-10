/** 邮件 HTML 的沙盒 iframe 文档；远程图片默认全部拦截。 */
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
</style></head><body>${html}</body></html>`
}

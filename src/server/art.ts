/**
 * Bing 每日一图（HPImageArchive）的取图客户端，只服务认证卡右侧那三张插画。
 *
 * 为什么要中转：不是版权（图仍归 Bing 与原作者），而是别让访客为一张装饰图
 * 直接连 bing.com——登录页不该把访客 IP 交给第三方，也不该在内地网络下让
 * 图片卡在加载中。
 *
 * 两层进程内缓存：列表 30 分钟，图片字节 12 小时。冷启动后第一篇请求会真的
 * 去拉一次，之后都命中缓存。Bing 不可达时两个方法都返回空，由路由退回仓库里
 * 的静态图（public/auth-art-*.webp），登录卡不会因此空一块。
 *
 * 这个文件只在服务端跑：不读数据库、不读环境变量，取图来源写死在这里。
 */

const BING_ORIGIN = 'https://www.bing.com'
const ARCHIVE_URL = `${BING_ORIGIN}/HPImageArchive.aspx`
/** 一天最多 8 张；这里只要今天 + 前两天，正好够一张卡的轮播 */
const SLOT_COUNT = 3
/** Bing 的固定档位里最接近 2x 面板的一张；更大的 3840x2160 对这张卡是浪费 */
const IMAGE_SIZE = '1920x1080'
const REQUEST_TIMEOUT_MS = 4000
const MAX_BYTES = 8 * 1024 * 1024
const LIST_TTL_MS = 30 * 60 * 1000
const IMAGE_TTL_MS = 12 * 60 * 60 * 1000
/** 内存里最多留几天的图；一天三张，留两天的量就够滚动 */
const IMAGE_CACHE_ENTRIES = 6
/** Bing 对无 UA 的请求偶发 403，给一个明确的普通 UA 就够 */
const USER_AGENT =
  'Mozilla/5.0 (compatible; asms2-bing-art/1.0; +https://www.bing.com)'

export const ART_SLOT_COUNT = SLOT_COUNT

/**
 * 拿不到每日一图时退回的静态文件。顺序与 slot 一一对应，图已经随仓库提交，
 * 路由用 302 指向它们，静态服务负责发文件。
 *
 * 放在 public 根目录而不是 public/auth/：Nitro 构建的 copyPublicAssets 不会
 * 为嵌套子目录建目录，放在子目录会导致 `bun run build` 复制静态文件时失败。
 */
export const ART_FALLBACKS = [
  '/auth-art-himalaya.webp',
  '/auth-art-deer.webp',
  '/auth-art-apollo.webp',
] as const

export interface DailyArt {
  /** Bing 的日期戳，如 20261211；换天即换图，也用来做缓存键 */
  startdate: string
  copyright: string
  /** 完整的 https 图片地址 */
  url: string
}

export interface ArtImage {
  body: ArrayBuffer
  contentType: string
}

interface ArchiveImage {
  startdate?: unknown
  urlbase?: unknown
  copyright?: unknown
}

/**
 * 从 HPImageArchive 的响应里挑出可用的图。
 *
 * `urlbase` 只接受站内相对路径：这是个会把请求转出去的地方，不认识的形状
 * 一律丢掉，不能让它带着任意绝对地址去取。
 */
export function parseArchive(payload: unknown): DailyArt[] {
  const images = (payload as { images?: unknown } | null)?.images
  if (!Array.isArray(images)) return []

  const result: DailyArt[] = []
  for (const raw of images) {
    if (!raw || typeof raw !== 'object') continue
    const image = raw as ArchiveImage
    if (typeof image.urlbase !== 'string' || !image.urlbase.startsWith('/')) {
      continue
    }
    result.push({
      startdate: typeof image.startdate === 'string' ? image.startdate : '',
      copyright: typeof image.copyright === 'string' ? image.copyright : '',
      url: `${BING_ORIGIN}${image.urlbase}_${IMAGE_SIZE}.jpg`,
    })
  }
  return result
}

/**
 * 路由参数 → slot。只认一位数字且落在 0..SLOT_COUNT-1，`01`、`-1`、`3`
 * 一律当无效：这个值决定去取第几张图，不接受任何宽容解析。
 */
export function parseSlot(raw: string | undefined): number | null {
  if (!raw || !/^\d$/.test(raw)) return null
  const slot = Number(raw)
  return slot < SLOT_COUNT ? slot : null
}

/**
 * 可注入 fetch 的取图器：路由里用默认单例，测试里换成假 fetch，
 * 免得单测真的去打 bing.com。
 */
export function createArtSource(options: { fetchImpl?: typeof fetch } = {}) {
  const request = options.fetchImpl ?? fetch
  let list: { at: number; items: DailyArt[] } | null = null
  const images = new Map<string, { at: number; image: ArtImage }>()
  const pending = new Map<string, Promise<ArtImage | null>>()

  async function loadList(): Promise<DailyArt[]> {
    if (list && Date.now() - list.at < LIST_TTL_MS) return list.items
    try {
      const response = await request(
        `${ARCHIVE_URL}?format=js&idx=0&n=${SLOT_COUNT}`,
        {
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
        },
      )
      if (!response.ok) throw new Error(`bing ${response.status}`)
      const items = parseArchive(await response.json()).slice(0, SLOT_COUNT)
      if (items.length === 0) throw new Error('bing returned no usable image')
      list = { at: Date.now(), items }
      return items
    } catch {
      // 拉不到就继续用上一次的结果（哪怕过期），总比整块图空着好
      return list?.items ?? []
    }
  }

  async function loadImage(slot: number): Promise<ArtImage | null> {
    const items = await loadList()
    const art = items.at(slot)
    if (!art) return null

    const key = `${slot}:${art.startdate || art.url}`
    const cached = images.get(key)
    if (cached && Date.now() - cached.at < IMAGE_TTL_MS) return cached.image

    // 同一张图被几个浏览器同时要的时候只回源一次
    const running = pending.get(key)
    if (running) return running

    const job = (async (): Promise<ArtImage | null> => {
      try {
        const response = await request(art.url, {
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          headers: { 'user-agent': USER_AGENT, accept: 'image/jpeg,image/*' },
        })
        if (!response.ok) return null
        const contentType = (response.headers.get('content-type') ?? '')
          .split(';')[0]
          .trim()
        if (!contentType.startsWith('image/')) return null
        const declared = Number(response.headers.get('content-length') ?? 0)
        if (declared > MAX_BYTES) return null

        const body = await response.arrayBuffer()
        if (body.byteLength === 0 || body.byteLength > MAX_BYTES) return null

        const image: ArtImage = { body, contentType }
        images.set(key, { at: Date.now(), image })
        prune()
        return image
      } catch {
        return null
      }
    })().finally(() => pending.delete(key))

    pending.set(key, job)
    return job
  }

  function prune() {
    if (images.size <= IMAGE_CACHE_ENTRIES) return
    const oldest = [...images.entries()].sort((a, b) => a[1].at - b[1].at)
    for (const [key] of oldest.slice(0, images.size - IMAGE_CACHE_ENTRIES)) {
      images.delete(key)
    }
  }

  return { loadList, loadImage }
}

export type ArtSource = ReturnType<typeof createArtSource>

export const artSource = createArtSource()

/**
 * 图片出口的完整语义：状态码、缓存头、取不到图时的降级，都在这里。
 *
 * 路由 `/api/auth-art/$slot` 与开发环境的 Vite 中间件共用它——两边各写一份
 * 迟早会走样，尤其“取不到就 302 到静态图”这条。
 */
export async function artResponse(
  slotRaw: string | undefined,
  source: Pick<ArtSource, 'loadImage'> = artSource,
): Promise<Response> {
  const slot = parseSlot(slotRaw)
  if (slot === null) {
    return new Response('Not found', {
      status: 404,
      headers: { 'cache-control': 'no-store' },
    })
  }

  const image = await source.loadImage(slot)
  if (!image) {
    return new Response(null, {
      status: 302,
      headers: {
        location: ART_FALLBACKS[slot],
        // 不要缓存这次降级：Bing 恢复后下一次请求应该重新试它
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
      },
    })
  }

  return new Response(image.body, {
    status: 200,
    headers: {
      'content-type': image.contentType,
      // 地址固定、内容一天一换：浏览器存 1 小时，过期副本最多再用 12 小时。
      // 既不会每次刷新都回源，也不会把昨天的图钉一整天。
      'cache-control': 'public, max-age=3600, stale-while-revalidate=43200',
      'x-content-type-options': 'nosniff',
    },
  })
}

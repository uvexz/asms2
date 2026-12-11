/**
 * 认证卡插画取图器的回归测试。
 *
 * 这段代码会把请求转发到 bing.com，形状不对的输入不能变成“照单转发”，
 * 所以这里盯三件事：只接受站内 urlbase、slot 只认 0..2、Bing 挂掉时
 * 回空让路由退回静态图（而不是抛错或返回半张图）。
 */
import { describe, expect, it, vi } from 'vitest'

import {
  ART_FALLBACKS,
  artResponse,
  createArtSource,
  parseArchive,
  parseSlot,
} from '#/server/art'

function jsonResponse(payload: unknown) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

function imageResponse(bytes = 3) {
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: { 'content-type': 'image/jpeg', 'content-length': String(bytes) },
  })
}

const archive = {
  images: [
    {
      startdate: '20261211',
      urlbase: '/th?id=OHR.ChoptaTrek_EN-US2628208207',
      copyright: 'Chopta, India',
    },
    {
      startdate: '20261210',
      urlbase: '/th?id=OHR.CheshireDeer_EN-US3821670690',
      copyright: 'Cheshire, England',
    },
  ],
}

describe('parseArchive', () => {
  it('拼出 1920x1080 的完整地址', () => {
    expect(parseArchive(archive)).toEqual([
      {
        startdate: '20261211',
        copyright: 'Chopta, India',
        url: 'https://www.bing.com/th?id=OHR.ChoptaTrek_EN-US2628208207_1920x1080.jpg',
      },
      {
        startdate: '20261210',
        copyright: 'Cheshire, England',
        url: 'https://www.bing.com/th?id=OHR.CheshireDeer_EN-US3821670690_1920x1080.jpg',
      },
    ])
  })

  it('丢掉绝对地址与缺字段的条目', () => {
    expect(
      parseArchive({
        images: [
          { urlbase: 'https://evil.example/x' },
          { urlbase: '/th?id=ok', startdate: 20261209 },
          { nothing: true },
          null,
        ],
      }),
    ).toEqual([
      {
        startdate: '',
        copyright: '',
        url: 'https://www.bing.com/th?id=ok_1920x1080.jpg',
      },
    ])
  })

  it('形状不对时给空数组，不抛错', () => {
    expect(parseArchive(null)).toEqual([])
    expect(parseArchive({ images: 'nope' })).toEqual([])
    expect(parseArchive('<html>')).toEqual([])
  })
})

describe('parseSlot', () => {
  it('只认 0..2 的纯数字', () => {
    expect(parseSlot('0')).toBe(0)
    expect(parseSlot('2')).toBe(2)
    expect(parseSlot('3')).toBeNull()
    expect(parseSlot('-1')).toBeNull()
    expect(parseSlot('1.0')).toBeNull()
    expect(parseSlot('01')).toBeNull()
    expect(parseSlot('')).toBeNull()
    expect(parseSlot(undefined)).toBeNull()
  })
})

describe('createArtSource', () => {
  it('列表只回源一次，图片按 slot 取并缓存', async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      return url.includes('HPImageArchive')
        ? jsonResponse(archive)
        : imageResponse(5)
    })

    const source = createArtSource({ fetchImpl })
    const first = await source.loadImage(0)
    const second = await source.loadImage(0)

    expect(first?.contentType).toBe('image/jpeg')
    expect(second?.body.byteLength).toBe(5)
    // 两次取图 + 一次列表，缓存没有让请求翻倍
    expect(fetchImpl).toHaveBeenCalledTimes(2)

    await source.loadImage(1)
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })

  it('Bing 不可达时返回 null，交给路由退回静态图', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('offline')
    })
    const source = createArtSource({ fetchImpl })
    await expect(source.loadImage(0)).resolves.toBeNull()
  })

  it('内容不是图片就丢掉，避免把错误页当成插画发出去', async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      return url.includes('HPImageArchive')
        ? jsonResponse(archive)
        : new Response('<html>blocked</html>', {
            status: 200,
            headers: { 'content-type': 'text/html' },
          })
    })
    const source = createArtSource({ fetchImpl })
    await expect(source.loadImage(0)).resolves.toBeNull()
  })

  it('越界的 slot 直接回 null，不去请求图片', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(archive))
    const source = createArtSource({ fetchImpl })
    await expect(source.loadImage(9)).resolves.toBeNull()
    expect(fetchImpl).toHaveBeenCalledTimes(1) // 只有列表那一次
  })
})

describe('artResponse', () => {
  const source = (
    image: { body: ArrayBuffer; contentType: string } | null,
  ) => ({
    loadImage: async () => image,
  })

  it('取到图就直出字节，并带上可缓存的头', async () => {
    const response = await artResponse(
      '0',
      source({
        body: new Uint8Array([1, 2, 3]).buffer,
        contentType: 'image/jpeg',
      }),
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/jpeg')
    expect(response.headers.get('cache-control')).toContain('public')
    expect(new Uint8Array(await response.arrayBuffer()).byteLength).toBe(3)
  })

  it('取不到图就 302 到静态图，且这次降级不缓存', async () => {
    const response = await artResponse('1', source(null))
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe(ART_FALLBACKS[1])
    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  it('slot 不合法时 404，不去碰取图器', async () => {
    let called = 0
    const response = await artResponse('9', {
      loadImage: async () => {
        called += 1
        return null
      },
    })
    expect(response.status).toBe(404)
    expect(called).toBe(0)
  })
})

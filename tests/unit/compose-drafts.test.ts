import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  loadLatestComposeDraft,
  removeComposeDraft,
  saveComposeDraft,
} from '#/components/mail/compose/draft-store'

class MemoryStorage {
  private readonly values = new Map<string, string>()

  get length() {
    return this.values.size
  }

  key(index: number) {
    return Array.from(this.values.keys())[index] ?? null
  }

  getItem(key: string) {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string) {
    this.values.set(key, value)
  }

  removeItem(key: string) {
    this.values.delete(key)
  }

  keys() {
    return Array.from(this.values.keys())
  }
}

let store: MemoryStorage

beforeEach(() => {
  store = new MemoryStorage()
  vi.stubGlobal('window', { localStorage: store })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('写信本机草稿', () => {
  it('每个窗口各存一份，按最近修改取回', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    saveComposeDraft('u1', {
      id: 'a',
      to: 'alice@example.com',
      subject: 'A',
      text: 'first',
      updatedAt: 0,
    })
    vi.setSystemTime(new Date('2026-01-01T00:00:05Z'))
    saveComposeDraft('u1', {
      id: 'b',
      to: 'bob@example.com',
      subject: 'B',
      text: 'second',
      updatedAt: 0,
    })

    expect(loadLatestComposeDraft('u1', new Set())?.id).toBe('b')
    expect(loadLatestComposeDraft('u1', new Set(['b']))?.id).toBe('a')
  })

  it('不同用户之间的草稿互不可见', () => {
    saveComposeDraft('u1', {
      id: 'a',
      to: 'alice@example.com',
      text: 'hello',
      updatedAt: 0,
    })
    expect(loadLatestComposeDraft('u2', new Set())).toBeNull()
  })

  it('没有内容时不留下空草稿', () => {
    saveComposeDraft('u1', {
      id: 'a',
      to: 'alice@example.com',
      text: 'hello',
      updatedAt: 0,
    })
    saveComposeDraft('u1', {
      id: 'a',
      to: '',
      subject: '',
      text: '   ',
      updatedAt: 0,
    })
    expect(loadLatestComposeDraft('u1', new Set())).toBeNull()
    expect(store.keys()).toEqual([])
  })

  it('发送成功后按窗口 id 删除对应草稿', () => {
    saveComposeDraft('u1', {
      id: 'a',
      to: 'alice@example.com',
      text: 'hello',
      updatedAt: 0,
    })
    removeComposeDraft('u1', 'a')
    expect(loadLatestComposeDraft('u1', new Set())).toBeNull()
  })

  it('旧版单草稿会迁进 v2 并清掉旧键', () => {
    store.setItem(
      'asms2:compose:draft:v1:u1',
      JSON.stringify({
        fromId: 'box-1',
        to: 'alice@example.com',
        cc: 'carol@example.com',
        subject: '旧草稿',
        text: '正文',
        mode: 'plain',
      }),
    )
    const draft = loadLatestComposeDraft('u1', new Set())
    expect(draft).toMatchObject({
      fromId: 'box-1',
      to: 'alice@example.com',
      cc: 'carol@example.com',
      subject: '旧草稿',
      text: '正文',
      mode: 'plain',
    })
    expect(store.getItem('asms2:compose:draft:v1:u1')).toBeNull()
    expect(
      store.keys().some((key) => key.startsWith('asms2:compose:draft:v2:u1:')),
    ).toBe(true)
  })
})

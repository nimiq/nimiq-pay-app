import type { Listing } from './mini-app-catalog'
import { Capacitor } from '@capacitor/core'
import { flushPromises } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { sha256Hex } from '@/lib/crypto'
import { artwork, groupFor, parseSnapshot, useMyApps } from './my-apps'

const storage = { getItem: vi.fn(), setItem: vi.fn() }
const catalog = reactive<{ listings: Listing[] }>({ listings: [] })
const request = vi.fn()
const getInfo = vi.fn()
vi.mock('./app', () => ({ kv: () => storage }))
vi.mock('./mini-app-catalog', () => ({ useMiniAppCatalog: () => catalog }))
vi.mock('@/lib', () => ({ isTestnet: false }))
vi.mock('@capacitor/core', () => ({ Capacitor: { DEBUG: false } }))
vi.mock('@capacitor/device', () => ({ Device: { getId: async () => ({ identifier: 'local-id' }) } }))
vi.mock('@capacitor/app', () => ({ App: { getInfo: () => getInfo() } }))

const shop = 'nimiq/nimshop'
const swap = 'nimiq/swapspace'
const scope = 'competition/cycle2/shop'
function listing(id: string): Listing {
  return {
    id,
    name: id,
    slug: id.split('/')[1],
    url: 'https://example.com/',
    availability: 'listed',
    type: 'nimiq',
    category: 'Shopping & deals',
    featured: false,
    developer: null,
    logo: '',
    source: null,
    description: '',
    submissions: [],
  }
}
function snapshot() {
  return { version: 1, generatedAt: new Date().toISOString(), apps: [{ id: shop, scope, activeSaves: 20 }] }
}

describe('my Apps', () => {
  let pinia: ReturnType<typeof createPinia>
  beforeEach(() => {
    Capacitor.DEBUG = false
    pinia = createPinia()
    setActivePinia(pinia)
    vi.stubGlobal('fetch', request)
    vi.stubEnv('PROD', false)
    catalog.listings = [listing(swap), listing(shop)]
    storage.getItem.mockResolvedValue(null)
    storage.setItem.mockResolvedValue(undefined)
    getInfo.mockResolvedValue({ id: 'com.nimiq.pay' })
    request.mockImplementation(async (url: string) => url.endsWith('.json')
      ? new Response(JSON.stringify(snapshot()), { headers: { etag: '"fresh"' } })
      : new Response(null, { status: 204 }))
  })
  afterEach(() => {
    disposePinia(pinia)
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.resetAllMocks()
  })

  it('keeps only explicit shortcuts after removing the default, using current catalog URLs', async () => {
    const store = useMyApps()
    await flushPromises()
    expect(store.saved.map(item => item.id)).toEqual([swap])
    store.toggle(swap, 'my_apps')
    store.toggle(shop, 'detail')
    await flushPromises()
    expect(store.saved.map(item => item.id)).toEqual([shop])
    const raw = storage.setItem.mock.calls.at(-1)?.[1]
    expect(raw).not.toContain('example.com')
    expect(request).not.toHaveBeenCalled()
    catalog.listings = []
    expect(store.saved).toEqual([])
    catalog.listings = [{ ...listing(shop), url: 'https://new.example/' }]
    expect(store.saved[0].url).toBe('https://new.example/')
    storage.getItem.mockResolvedValue(raw)
    store.$dispose()
    const restored = useMyApps()
    await flushPromises()
    expect(restored.saved.map(item => item.id)).toEqual([shop])
  })

  it('does not overwrite a library if reading storage fails', async () => {
    storage.getItem.mockRejectedValueOnce(new Error('locked'))
    const store = useMyApps()
    await flushPromises()
    store.toggle(shop, 'detail')
    expect(store.storageError).toBe(true)
    expect(storage.setItem).not.toHaveBeenCalled()
    store.retryStorage()
    await flushPromises()
    expect(store.ready).toBe(true)
  })

  it('reflows pages for the widget and reserves the final Add slot', async () => {
    const store = useMyApps()
    await flushPromises()
    for (let n = 0; n < 39; n++) {
      const id = `nimiq/test-${n}`
      catalog.listings.push(listing(id))
      store.toggle(id, 'detail')
    }
    expect(store.pages.map(page => page.length)).toEqual([16, 24, 0])
    store.resize('icon')
    expect(store.pages.map(page => page.length)).toEqual([23, 17])
    store.move(swap, 'nimiq/test-0')
    expect(store.pages[0][1].id).toBe(swap)
    store.move(swap, undefined, true)
    expect(store.pages[2].map(item => item.id)).toEqual([swap])
  })

  it.each([swap, shop])('moves %s back to a page containing only the catalog', async (id) => {
    const store = useMyApps()
    await flushPromises()
    store.move(swap, undefined, true)
    store.toggle(shop, 'detail')
    expect(store.pages.map(page => page.length)).toEqual([0, 2])
    store.move(id, undefined, false)
    expect(store.pages.map(page => page.map(item => item.id))).toEqual([[id], [id === swap ? shop : swap]])
  })

  it('excludes games from financial picks and prefers wide artwork', () => {
    const game = { ...listing(shop), category: 'Games', media: { wide: 'wide', cover: 'cover' } }
    catalog.listings = [game]
    expect(groupFor(game)).toBe('Other apps')
    expect(useMyApps().picks).toEqual([])
    expect(artwork(game)).toBe('wide')
  })

  it('ignores stale, duplicate, future and unrounded publication data', () => {
    const data = snapshot()
    const now = Date.parse(data.generatedAt)
    expect(parseSnapshot(data, now)?.apps.get(shop)?.activeSaves).toBe(20)
    expect(parseSnapshot(data, now + 48 * 3600000)).toBeUndefined()
    expect(parseSnapshot(data, now - 700000)).toBeUndefined()
    expect(parseSnapshot({ ...data, apps: [...data.apps, ...data.apps] }, now)).toBeUndefined()
    data.apps[0].activeSaves = 9
    expect(parseSnapshot(data, now)).toBeUndefined()
  })

  it('skips reporting in native debug builds with the production bundle ID', async () => {
    vi.stubEnv('PROD', true)
    Capacitor.DEBUG = true
    const store = useMyApps()
    await flushPromises()
    store.toggle(shop, 'detail')
    store.metric({ event: 'catalog_view', tab: 'discover' })
    await flushPromises()
    expect(request.mock.calls.some(([, init]) => init.method === 'POST')).toBe(false)
  })

  it('uses the server scope and sends no votes for the default shortcut', async () => {
    vi.stubEnv('PROD', true)
    const store = useMyApps()
    await flushPromises()
    store.toggle(swap, 'my_apps')
    await flushPromises()
    expect(request).toHaveBeenCalledTimes(1)
    store.toggle(shop, 'detail')
    await flushPromises()
    store.metric({ event: 'open', appId: shop, source: 'my_apps' })
    store.toggle(shop, 'my_apps')
    await flushPromises()
    const posts = request.mock.calls.slice(1).map(([, init]) => JSON.parse(init.body))
    const statsId = sha256Hex(`mini-app-stats:local-id:${scope}`)
    expect(posts.filter(body => body.action).map(body => body.action)).toEqual(['save', 'remove'])
    expect(posts.find(body => body.event === 'open')).toMatchObject({ statsId, appId: shop })
    expect(posts.find(body => body.action === 'save')).toMatchObject({ statsId, appId: shop })
    expect(JSON.stringify(posts)).not.toMatch(/local-id|example\.com/)
  })

  it('keeps removals and re-adds newer than acknowledged changes across restarts and clock corrections', async () => {
    vi.stubEnv('PROD', true)
    vi.useFakeTimers({ toFake: ['Date'] })
    const now = Date.now()
    const actions = []
    for (const offset of [300000, 0, -60000]) {
      vi.setSystemTime(now + offset)
      const store = useMyApps()
      await flushPromises()
      store.toggle(shop, 'detail')
      await flushPromises()
      const raw = storage.setItem.mock.calls.at(-1)?.[1]
      expect(JSON.parse(raw).pending).toEqual([])
      storage.getItem.mockResolvedValue(raw)
      const [, init] = request.mock.calls.filter(([url]) => url.endsWith('/saves')).at(-1)!
      actions.push(JSON.parse(init.body))
      store.$dispose()
    }
    expect(actions.map(action => action.action)).toEqual(['save', 'remove', 'save'])
    expect(actions[1].changedAt).toBeGreaterThan(actions[0].changedAt)
    expect(actions[2].changedAt).toBeGreaterThan(actions[1].changedAt)
  })

  it('retries a rejected removal after the device clock is corrected and the wallet restarts', async () => {
    vi.stubEnv('PROD', true)
    vi.useFakeTimers({ toFake: ['Date'] })
    const now = Date.now()
    const store = useMyApps()
    await flushPromises()
    store.toggle(shop, 'detail')
    await flushPromises()
    vi.setSystemTime(now + 86400000)
    request.mockResolvedValueOnce(new Response(null, { status: 204 })).mockResolvedValueOnce(new Response(null, { status: 400 }))
    store.toggle(shop, 'detail')
    await flushPromises()
    storage.getItem.mockResolvedValue(storage.setItem.mock.calls.at(-1)?.[1])
    store.$dispose()
    vi.setSystemTime(now)
    const restored = useMyApps()
    await flushPromises()
    restored.toggle(shop, 'detail')
    await flushPromises()
    const changes = request.mock.calls.filter(([url]) => url.endsWith('/saves')).map(([, init]) => JSON.parse(init.body))
    expect(changes.map(change => change.action)).toEqual(['save', 'remove', 'remove', 'save'])
    expect(changes.map(change => change.changedAt)).toEqual([now, now + 86400000, now + 1, now + 2])
  })

  it('retries offline saves without changing their timestamp or repeating the add metric', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.stubEnv('PROD', true)
    const store = useMyApps()
    await flushPromises()
    request.mockResolvedValueOnce(new Response(null, { status: 204 })).mockRejectedValueOnce(new Error('offline'))
    store.toggle(shop, 'detail')
    await flushPromises()
    await vi.advanceTimersByTimeAsync(10000)
    await flushPromises()
    const bodies = request.mock.calls.filter(([url]) => url.endsWith('/saves')).map(([, init]) => init.body)
    expect(bodies).toHaveLength(2)
    expect(bodies[1]).toBe(bodies[0])
    expect(request.mock.calls.filter(([url]) => url.endsWith('/metrics'))).toHaveLength(1)
  })
})

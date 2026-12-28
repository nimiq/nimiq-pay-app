import type { CompetitionMiniApp, Listing } from './mini-app-catalog'
import { Capacitor } from '@capacitor/core'
import { flushPromises } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { i18n } from '@/i18n/i18n-setup'
import { sha256Hex } from '@/lib/crypto'
import { artwork, CATALOG, groupFor, parseSnapshot, useMyApps } from './my-apps'

const storage = { getItem: vi.fn(), setItem: vi.fn() }
const catalog = reactive<{ listings: Listing[] }>({ listings: [] })
const request = vi.fn()
const getInfo = vi.fn()
const preferences = new Map<string, string>()
const flags = reactive({ myAppsDefaults: [] as string[] })
const { trackMyAppsMetric } = vi.hoisted(() => ({ trackMyAppsMetric: vi.fn() }))
vi.mock('@/lib/analytics', () => ({ trackMyAppsMetric }))
vi.mock('./app', () => ({ kv: () => storage }))
vi.mock('./feature-flags', () => ({ useFeatureFlags: () => flags }))
vi.mock('@capacitor/preferences', () => ({ Preferences: {
  get: async ({ key }: { key: string }) => ({ value: preferences.get(key) ?? null }),
  set: async ({ key, value }: { key: string, value: string }) => void preferences.set(key, value),
} }))
vi.mock('./mini-app-catalog', () => ({ useMiniAppCatalog: () => catalog, competitionCycleNumber: (cycle: string) => Number(cycle.slice(5)) }))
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
    preferences.clear()
    flags.myAppsDefaults = []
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
    expect(request.mock.calls.map(([url]) => url)).toEqual(['https://stats.nimpay.app/v1/mini-apps/stats.json'])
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

  it('keeps apps on their page when the catalog resizes and reserves the final Add slot', async () => {
    const store = useMyApps()
    await flushPromises()
    for (let n = 0; n < 39; n++) {
      const id = `nimiq/test-${n}`
      catalog.listings.push(listing(id))
      store.toggle(id, 'detail')
    }
    expect(store.pages.map(page => page.length)).toEqual([17, 24, 0])
    expect(store.adds).toEqual([undefined, undefined, { column: 0, row: 0 }])
    store.resize('icon')
    expect(store.size).toBe('icon')
    expect(store.pages.map(page => page.length)).toEqual([17, 24, 0])
    expect(store.fits('large')).toBe(true)
    expect(store.fits('expanded')).toBe(false)
    store.resize('expanded')
    expect(store.size).toBe('icon')
    store.move(swap, 'nimiq/test-0')
    expect(store.pages[0][2].id).toBe(swap)
    store.move(swap, undefined, true)
    expect(store.pages.map(page => page.length)).toEqual([16, 24, 1])
    expect(store.pages[2].map(item => item.id)).toEqual([swap])
    expect(store.adds).toEqual([{ column: 0, row: 4 }, undefined, { column: 1, row: 0 }])
  })

  it('places entries in order on a four by six grid, leaving holes for wide tiles', async () => {
    const store = useMyApps()
    await flushPromises()
    store.toggle(shop, 'detail')
    expect(store.pages[0].map(({ id, column, row, columns, rows }) => [id, column, row, columns, rows])).toEqual([
      [CATALOG, 0, 0, 4, 2],
      [swap, 0, 2, 1, 1],
      [shop, 1, 2, 1, 1],
    ])
    store.move(CATALOG, swap)
    store.resize('featured')
    expect(store.pages[0].map(({ id, column, row }) => [id, column, row])).toEqual([[swap, 0, 0], [CATALOG, 1, 0], [shop, 3, 0]])
    store.toggle('nimiq/missing', 'detail')
    expect(store.adds).toEqual([{ column: 0, row: 1 }])
  })

  it('adds the catalog to libraries saved before it could move', async () => {
    storage.getItem.mockResolvedValue(JSON.stringify({ shortcuts: [{ id: shop }], size: 'unknown', pending: [] }))
    const store = useMyApps()
    await flushPromises()
    expect(store.size).toBe('large')
    expect(store.pages[0].map(entry => entry.id)).toEqual([CATALOG, shop])
    expect(store.saved.map(item => item.id)).toEqual([shop])
    store.toggle(CATALOG, 'my_apps')
    expect(store.pages[0].map(entry => entry.id)).toEqual([CATALOG, shop])
  })

  it('resizes an app tile only to sizes that keep its page unchanged, and saves the size', async () => {
    const store = useMyApps()
    await flushPromises()
    store.toggle(shop, 'detail')
    store.resize('featured', swap)
    expect(store.pages[0].map(({ id, size, column, row, columns, rows }) => [id, size, column, row, columns, rows])).toEqual([
      [CATALOG, 'large', 0, 0, 4, 2],
      [swap, 'featured', 0, 2, 2, 2],
      [shop, 'icon', 2, 2, 1, 1],
    ])
    await flushPromises()
    expect(JSON.parse(storage.setItem.mock.calls.at(-1)![1]).shortcuts.find((item: { id: string }) => item.id === swap).size).toBe('featured')
    expect(store.fits('expanded', swap)).toBe(false)
    store.resize('showcase', swap)
    expect(store.pages[0].map(({ id, size, column, row }) => [id, size, column, row])).toEqual([[CATALOG, 'large', 0, 0], [swap, 'showcase', 0, 2], [shop, 'icon', 0, 5]])
    store.resize('strip', swap)
    expect(store.pages[0][1]).toMatchObject({ size: 'strip', column: 0, row: 2, columns: 3, rows: 1 })
    store.resize('strip')
    expect(store.pages[0].map(({ id, column, row, columns }) => [id, column, row, columns])).toEqual([[CATALOG, 0, 0, 3], [swap, 0, 1, 3], [shop, 3, 1, 1]])
    store.resize('large')
    store.resize('featured', swap)
    for (let n = 0; n < 10; n++) {
      const id = `nimiq/test-${n}`
      catalog.listings.push(listing(id))
      store.toggle(id, 'detail')
    }
    expect(store.pages.map(page => page.length)).toEqual([13])
    expect(store.fits('large', swap)).toBe(false)
    store.resize('large', swap)
    expect(store.pages[0][1].size).toBe('featured')
    store.resize('icon', swap)
    expect(store.pages[0][1]).toMatchObject({ size: 'icon', columns: 1, rows: 1 })
  })

  it('shows apps saved with an unknown size as icons', async () => {
    storage.getItem.mockResolvedValue(JSON.stringify({ shortcuts: [{ id: CATALOG }, { id: shop, size: 'huge' }, { id: swap, size: 'banner' }], size: 'icon', pending: [] }))
    const store = useMyApps()
    await flushPromises()
    expect(store.pages[0].map(({ id, size }) => [id, size])).toEqual([[CATALOG, 'icon'], [shop, 'icon'], [swap, 'banner']])
  })

  it('announces each app the user adds, even when the same app is added again', async () => {
    const store = useMyApps()
    await flushPromises()
    store.toggle(shop, 'detail')
    const first = store.arrival
    expect(first).toEqual({ id: shop })
    store.toggle(shop, 'my_apps')
    expect(store.arrival).toBe(first)
    store.toggle(shop, 'detail')
    expect(store.arrival).toEqual({ id: shop })
    expect(store.arrival).not.toBe(first)
  })

  it('restores a removed app to its old place and page', async () => {
    const store = useMyApps()
    await flushPromises()
    store.toggle(shop, 'detail')
    store.move(shop, undefined, true)
    const order = store.arrangement()
    store.toggle(swap, 'my_apps')
    expect(store.pages.map(page => page.map(item => item.id))).toEqual([[CATALOG], [shop]])
    store.restore(order)
    expect(store.pages.map(page => page.map(item => item.id))).toEqual([[CATALOG, swap], [shop]])
  })

  it.each([swap, shop])('moves %s back to the page with the catalog', async (id) => {
    const store = useMyApps()
    await flushPromises()
    store.toggle(shop, 'detail')
    store.move(swap, undefined, true)
    store.move(shop, swap)
    expect(store.pages.map(page => page.length)).toEqual([1, 2])
    store.move(id, CATALOG)
    expect(store.pages.map(page => page.map(item => item.id))).toEqual([[id, CATALOG], [id === swap ? shop : swap]])
  })

  it('labels the Save category apart from the Save button', () => {
    const store = useMyApps()
    expect(store.groupLabels.Save).toBe('Save')
    i18n.setLocaleMessage('es', { 'Save': 'Guardar', 'Save (Mini App category)': 'Ahorrar' })
    i18n.locale = 'es'
    expect(store.groupLabels.Save).toBe('Ahorrar')
    i18n.setLocaleMessage('es', { 'Save (Mini App category)': 'Ahorrar (categoría de Mini App)' })
    expect(store.groupLabels.Save).toBe('Ahorrar')
    i18n.locale = 'en'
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

  it('reports adds, removes and metrics to PostHog when stats reporting is off', async () => {
    trackMyAppsMetric.mockReset()
    const store = useMyApps()
    await flushPromises()
    store.toggle(shop, 'detail')
    store.toggle(shop, 'my_apps')
    store.metric({ event: 'search', hasResults: false })
    await flushPromises()
    expect(trackMyAppsMetric.mock.calls.map(([metric]) => metric)).toEqual([
      { event: 'add', appId: shop, source: 'detail' },
      { event: 'remove', appId: shop, source: 'my_apps' },
      { event: 'search', hasResults: false },
    ])
    expect(request.mock.calls.some(([, init]) => init.method === 'POST')).toBe(false)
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

  it('undoes a removal without voting for the default shortcut', async () => {
    vi.stubEnv('PROD', true)
    const store = useMyApps()
    await flushPromises()
    let order = store.arrangement()
    store.toggle(swap, 'my_apps')
    store.restore(order)
    await flushPromises()
    expect(request).toHaveBeenCalledTimes(1)
    expect(store.saved.map(item => item.id)).toEqual([swap])
    store.toggle(shop, 'detail')
    await flushPromises()
    order = store.arrangement()
    store.toggle(shop, 'my_apps')
    store.restore(order)
    await flushPromises()
    const posts = request.mock.calls.slice(1).map(([, init]) => JSON.parse(init.body))
    expect(posts.filter(body => body.action).map(body => [body.action, body.appId])).toEqual([['save', shop], ['save', shop]])
    expect(store.saved.map(item => item.id)).toEqual([swap, shop])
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

  it('picks featured money apps, then apps people use, then competition winners of any kind, newest cycle first', async () => {
    const award = (cycle: string) => [{ cycle, award: 'Winner', screenshots: [] as string[] } as CompetitionMiniApp]
    catalog.listings = [
      listing(swap),
      listing('nimiq/plain'),
      { ...listing('nimiq/old-game'), category: 'Games', submissions: award('cycle1') },
      { ...listing('nimiq/winner'), submissions: award('cycle3') },
      listing(shop),
      { ...listing('nimiq/game'), category: 'Games', featured: true },
      { ...listing('nimiq/featured'), featured: true },
    ]
    const store = useMyApps()
    await flushPromises()
    expect(store.picks.map(item => item.id)).toEqual(['nimiq/featured', shop, 'nimiq/winner', 'nimiq/old-game'])
    store.toggle(shop, 'detail')
    expect(store.promos.map(item => item.id)).toEqual(['nimiq/featured', 'nimiq/winner', 'nimiq/old-game'])
    expect(store.popular).toEqual(store.promos)
    catalog.listings = [...catalog.listings, ...['a', 'b', 'c', 'd', 'e'].map(name => ({ ...listing(`nimiq/${name}`), featured: true }))]
    expect(store.promos.map(item => item.id)).toEqual(['nimiq/featured', 'nimiq/a', 'nimiq/b', 'nimiq/c'])
    expect(store.popular.map(item => item.id)).toEqual(['nimiq/d', 'nimiq/e', 'nimiq/winner', 'nimiq/old-game'])
  })

  it('shows cached stats before the network answers and revalidates with the stored ETag', async () => {
    const first = useMyApps()
    await flushPromises()
    expect(first.stats.size).toBe(1)
    first.$dispose()
    request.mockReset()
    request.mockReturnValue(new Promise(() => {}))
    const store = useMyApps()
    await flushPromises()
    expect(store.stats.size).toBe(1)
    expect(request.mock.calls.at(-1)?.[1].headers).toEqual({ 'If-None-Match': '"fresh"' })
  })

  it('adds each default app from PostHog once and keeps it removed afterwards', async () => {
    flags.myAppsDefaults = [shop, 'not an id']
    const store = useMyApps()
    await flushPromises()
    expect(store.saved.map(item => item.id)).toEqual([swap, shop])
    store.toggle(shop, 'my_apps')
    flags.myAppsDefaults = [shop]
    await flushPromises()
    expect(store.saved.map(item => item.id)).toEqual([swap])
  })

  it('adds new apps to the first page with room and leaves later pages as they are', async () => {
    catalog.listings = [listing(swap), listing(shop), listing('nimiq/later'), listing('nimiq/new')]
    const store = useMyApps()
    await flushPromises()
    store.toggle('nimiq/later', 'detail')
    store.move('nimiq/later', undefined, true)
    expect(store.pages.map(page => page.map(entry => entry.id))).toEqual([[CATALOG, swap], ['nimiq/later']])
    store.toggle('nimiq/new', 'detail')
    expect(store.pages.map(page => page.map(entry => entry.id))).toEqual([[CATALOG, swap, 'nimiq/new'], ['nimiq/later']])
  })

  it('moves a dragged app to the neighbouring page and reports the page it landed on', async () => {
    const [x, a, b, c] = ['nimiq/x', 'nimiq/a', 'nimiq/b', 'nimiq/c']
    catalog.listings = [listing(swap), listing(x), listing(a), listing(b), listing(c)]
    const store = useMyApps()
    await flushPromises()
    ;[x, a, b, c].forEach(app => store.toggle(app, 'detail'))
    store.move(x, undefined, true)
    store.move(a, undefined, true)
    store.move(b, a)
    store.move(c, undefined, true)
    expect(store.pages.map(page => page.map(entry => entry.id))).toEqual([[CATALOG, swap], [x], [a, b], [c]])
    expect(store.shift(x, 1)).toBe(1)
    expect(store.pages.map(page => page.map(entry => entry.id))).toEqual([[CATALOG, swap], [x, a, b], [c]])
    expect(store.shift(x, -1)).toBe(0)
    expect(store.pages.map(page => page.map(entry => entry.id))).toEqual([[CATALOG, x, swap], [a, b], [c]])
  })

  it('leaves the layout alone when a dragged app does not fit on the neighbouring page', async () => {
    const icons = Array.from({ length: 13 }, (_, i) => `nimiq/icon-${i}`)
    const big = 'nimiq/big'
    catalog.listings = [listing(swap), ...icons.map(listing), listing(big)]
    const store = useMyApps()
    await flushPromises()
    icons.forEach(app => store.toggle(app, 'detail'))
    store.toggle(big, 'detail')
    store.move(big, undefined, true)
    store.resize('expanded', big)
    const layout = store.pages.map(page => page.map(entry => entry.id))
    expect(layout[1]).toEqual([big])
    expect(store.shift(big, -1)).toBeUndefined()
    expect(store.pages.map(page => page.map(entry => entry.id))).toEqual(layout)
  })

  it('keeps a full page together when a big card goes to the next page and back', async () => {
    const icons = Array.from({ length: 11 }, (_, i) => `nimiq/icon-${i}`)
    catalog.listings = [listing(swap), ...icons.map(listing), listing(shop)]
    const store = useMyApps()
    await flushPromises()
    icons.forEach(app => store.toggle(app, 'detail'))
    store.resize('showcase')
    store.toggle(shop, 'detail')
    const pages = () => store.pages.map(page => page.map(entry => entry.id))
    expect(pages()).toEqual([[CATALOG, swap, ...icons], [shop]])
    expect(store.shift(CATALOG, 1)).toBe(1)
    expect(pages()).toEqual([[swap, ...icons], [CATALOG, shop]])
    expect(store.shift(CATALOG, -1)).toBe(0)
    expect(pages()).toEqual([[swap, ...icons, CATALOG], [shop]])
  })

  it('reports a visit with the layout only when coming from Home', async () => {
    catalog.listings = [listing(swap), listing(shop)]
    const store = useMyApps()
    await flushPromises()
    store.toggle(shop, 'detail')
    store.resize('featured', shop)
    store.move(shop, undefined, true)
    trackMyAppsMetric.mockClear()
    store.show(1, 'swipe')
    expect(store.page).toBe(1)
    expect(trackMyAppsMetric).toHaveBeenCalledExactlyOnceWith({ event: 'viewed', entry: 'swipe', appCount: 2, pageCount: 2, bigCount: 1, catalogSize: 'large' })
    store.show(2, 'swipe')
    store.show(0, 'footer')
    expect(store.page).toBe(0)
    expect(trackMyAppsMetric).toHaveBeenCalledOnce()
    store.show(2, 'footer')
    expect(trackMyAppsMetric).toHaveBeenLastCalledWith(expect.objectContaining({ event: 'viewed', entry: 'footer' }))
  })

  it('drops a big card in the free spot closest to where it is held', async () => {
    const icons = Array.from({ length: 7 }, (_, i) => `nimiq/icon-${i}`)
    catalog.listings = [listing(swap), ...icons.map(listing)]
    const store = useMyApps()
    await flushPromises()
    icons.forEach(app => store.toggle(app, 'detail'))
    store.resize('showcase')
    store.move(CATALOG, swap)
    const order = () => store.entries.map(entry => entry.id)
    expect(order()).toEqual([swap, CATALOG, ...icons])
    store.moveNear(CATALOG, 0, 1)
    expect(order()).toEqual([swap, CATALOG, ...icons])
    store.moveNear(CATALOG, 0, 0)
    expect(order()).toEqual([CATALOG, swap, ...icons])
    store.moveNear(CATALOG, 0, 1)
    expect(order()).toEqual([swap, ...icons.slice(0, 3), CATALOG, ...icons.slice(3)])
    store.moveNear(CATALOG, 0, 0)
    store.resize('featured', icons[6])
    store.moveNear(icons[6], 2, 3)
    expect(store.entries.find(entry => entry.id === icons[6])).toMatchObject({ page: 0, column: 2, row: 3 })
  })

  it('moves a big card above the big card that starts a later page', async () => {
    const icons = Array.from({ length: 7 }, (_, i) => `nimiq/icon-${i}`)
    catalog.listings = [listing(swap), ...icons.map(listing), listing(shop), listing('nimiq/wide')]
    const store = useMyApps()
    await flushPromises()
    ;[...icons, shop, 'nimiq/wide'].forEach(app => store.toggle(app, 'detail'))
    store.shift('nimiq/wide', 1)
    store.shift(shop, 1)
    store.resize('expanded', shop)
    store.resize('large', 'nimiq/wide')
    store.restore(store.arrangement().map(item => ({ ...item, breakBefore: false })))
    const pages = () => store.pages.slice(0, 2).map(page => page.map(entry => entry.id))
    const first = [CATALOG, swap, ...icons]
    expect(pages()).toEqual([first, [shop, 'nimiq/wide']])
    store.moveNear('nimiq/wide', 0, 0)
    expect(pages()).toEqual([first, ['nimiq/wide', shop]])
    store.moveNear('nimiq/wide', 0, 4)
    expect(pages()).toEqual([first, [shop, 'nimiq/wide']])
  })

  it('adds a default app once even when the flag lists it twice', async () => {
    flags.myAppsDefaults = [shop, shop]
    const store = useMyApps()
    await flushPromises()
    expect(store.saved.map(item => item.id)).toEqual([swap, shop])
  })
})

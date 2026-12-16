import type { WidgetChain } from '@/lib/mini-app-widget-chain'
import type { WidgetDefinition, WidgetShape } from '@/lib/mini-app-widgets'
import type { GridItem } from '@/lib/my-apps-grid'
import type { StoredLayout, Tile } from '@/lib/my-apps-reconcile'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import swapSpaceIcon from '@/assets/mini-apps/swapspace.svg'
import { widgetKey } from '@/lib/mini-app-widgets'
import { appUrlFor } from '@/lib/my-apps-apps'
import { overlaps } from '@/lib/my-apps-grid'
import { tileIdForApp, tileIdForWidget, toGridItems } from '@/lib/my-apps-reconcile'

const app = await vi.hoisted(async () => {
  const { reactive } = await import('vue')
  return reactive({ language: 'en', widgetsEnabled: true })
})
const flags = await vi.hoisted(async () => {
  const { reactive } = await import('vue')
  return reactive({ blockedWidgetOrigins: [] as string[], blockedWidgetOriginsKnown: true, widgetsSwitchedOff: false, refreshBlockedWidgetOrigins: () => {}, reloadFlags: () => {} })
})
const miniApps = await vi.hoisted(async () => {
  const { reactive } = await import('vue')
  return reactive({
    popularDApps: [{ name: 'Swap', url: 'https://swap.example' }] as { name: string, url: string }[],
    recentlyViewedDApps: [] as { name: string, url: string, icon: string }[],
    iconForUrl: (url: string) => `${url}icon.png`,
  })
})
const account = await vi.hoisted(async () => {
  const { reactive } = await import('vue')
  return reactive({ name: 'a' })
})
const { closeAllModals, confirm, events, fetchWidgetFile, fetchWidgetImage, fetchWidgetRefresh, findWidgetFile, keychain, kvState, memory, preferences, setToast } = vi.hoisted(() => ({
  closeAllModals: vi.fn(),
  memory: new Map<string, string>(),
  kvState: { failingRead: '', layoutWrites: 0 },
  preferences: new Map<string, string>(),
  keychain: { saved: new Map<string, unknown>(), errors: new Map<string, Error>(), writes: [] as string[] },
  events: { app: {} as Record<string, () => void> },
  confirm: vi.fn(),
  setToast: vi.fn(),
  fetchWidgetFile: vi.fn(),
  fetchWidgetImage: vi.fn(),
  fetchWidgetRefresh: vi.fn(),
  findWidgetFile: vi.fn(),
}))
const { trackMyAppKept, trackMyAppRemoved, trackWidgetAdded, trackWidgetRefreshFailures, trackWidgetRemoved } = vi.hoisted(() => ({
  trackMyAppKept: vi.fn(),
  trackMyAppRemoved: vi.fn(),
  trackWidgetAdded: vi.fn(),
  trackWidgetRefreshFailures: vi.fn(),
  trackWidgetRemoved: vi.fn(),
}))

const build = vi.hoisted(() => ({ miniApps: true }))
vi.mock('@/lib', () => ({
  isTestnet: false,
  isDev: false,
  get isMiniAppsEnabled() {
    return build.miniApps
  },
}))
vi.mock('@/lib/mini-app-widget-sources', async original => ({ isWidgetOrigin: (await original<typeof import('@/lib/mini-app-widget-sources')>()).isWidgetOrigin, fetchWidgetFile, fetchWidgetImage, fetchWidgetRefresh, findWidgetFile }))
vi.mock('@/stores/app', () => ({
  kv: () => ({
    getItem: async (key: string) => {
      if (key === kvState.failingRead)
        throw new Error('read failed')
      return memory.get(key)
    },
    setItem: async (key: string, value: string) => {
      if (key === 'myAppsLayout')
        kvState.layoutWrites++
      memory.set(key, value)
    },
    removeItem: async (key: string) => { memory.delete(key) },
  }),
  useApp: () => app,
}))
vi.mock('@/stores/conn', () => ({ useConn: () => ({ query: async () => [] }) }))
vi.mock('@/stores/mini-apps', () => ({ stripTrailingSlash: (url: string) => url.replace(/\/$/, ''), useMiniApps: () => miniApps }))
vi.mock('@/stores/nimiq-network', () => ({ useNimiqNetwork: () => ({ height: 1000 }) }))
vi.mock('@/stores/feature-flags', async original => ({ isWidgetOriginBlocked: (await original<typeof import('./feature-flags')>()).isWidgetOriginBlocked, useFeatureFlags: () => flags }))
vi.mock('@/stores/local-wallet', () => ({ useLocalWallet: () => ({}) }))
vi.mock('@/lib/mini-app-widget-accounts', async original => ({
  ...await original<typeof import('@/lib/mini-app-widget-accounts')>(),
  accountKey: async () => `widgets:${account.name}`,
  currentAccountKey: () => `widgets:${account.name}`,
  currentMyAppsKey: () => `layout:${account.name}`,
}))
vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: async ({ key }: { key: string }) => ({ value: preferences.get(key) ?? null }),
    set: async ({ key, value }: { key: string, value: string }) => { preferences.set(key, value) },
    remove: async ({ key }: { key: string }) => { preferences.delete(key) },
  },
}))
vi.mock('@aparajita/capacitor-secure-storage', async () => ({
  ...await vi.importActual<typeof import('@aparajita/capacitor-secure-storage')>('@aparajita/capacitor-secure-storage'),
  SecureStorage: {
    get: async (key: string) => {
      const error = keychain.errors.get(key)
      if (error)
        throw error
      return structuredClone(keychain.saved.get(key) ?? null)
    },
    set: async (key: string, value: unknown) => {
      keychain.writes.push(key)
      keychain.saved.set(key, structuredClone(value))
    },
    remove: async (key: string) => { keychain.saved.delete(key) },
  },
}))
vi.mock('@capacitor/app', () => ({
  App: { addListener: async (event: string, listener: () => void) => {
    events.app[event] = listener
    return { remove: async () => {} }
  } },
}))
vi.mock('@/i18n/i18n-setup', () => ({ i18n: { t: (message: string, values: Record<string, unknown> = {}) => message.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name])) } }))
vi.mock('@/lib/mini-app-confirmation', () => ({ requestUserConfirmation: confirm }))
vi.mock('@/composables/useToast', () => ({ useToast: () => ({ setToast }) }))
vi.mock('@/composables/useModal', () => ({ useModal: () => ({ closeAllModals }) }))
vi.mock('@/stores/polygon-usdt', () => ({}))
vi.mock('@/stores/remote-signer', () => ({}))
vi.mock('@/composables/useLogger', () => ({ useLogger: () => ({ log: vi.fn(), warn: vi.fn(), error: vi.fn() }) }))
vi.mock('@/lib/analytics', () => ({ trackMyAppKept, trackMyAppRemoved, trackWidgetAdded, trackWidgetRefreshFailures, trackWidgetRemoved }))

const NOW = Date.UTC(2026, 11, 6, 12)
const SWAP_SPACE = 'https://swapspace.nimpay.app/'
const X = 'https://x.example/'
const CATALOG = 'catalog p0 r0 c0 4x2'
const SWAP_SPACE_ICON = `app ${SWAP_SPACE} p0 r2 c0 1x1`

function definition(id: string, sizes: WidgetShape[] = ['2x2'], extra: Partial<WidgetDefinition> = {}): WidgetDefinition {
  return { id, name: `${id} widget`, sizes, content: { value: { text: id }, tone: 'neutral', rows: [] }, translations: {}, ...extra }
}

function storedWidget(scope: string, widgetId: string, size: string, sizes: string[], extra: object = {}) {
  return { scope, widgetId, network: 'mainnet', size, definition: { ...definition(widgetId), sizes }, definitionCheckedAt: NOW, failures: 0, updatedAt: NOW, ...extra }
}

function drawn(tiles: Tile[]): string[] {
  return tiles.map((tile) => {
    const name = tile.kind === 'catalog' ? 'catalog' : tile.kind === 'app' ? `app ${tile.appUrl}` : `extra ${tile.widget.widgetId}`
    const widget = tile.kind === 'app' && tile.widget ? ` [${tile.widget.widgetId}]` : ''
    return `${name}${widget} p${tile.p} r${tile.r} c${tile.c} ${tile.w}x${tile.h}`
  })
}

function storedLayout(): StoredLayout {
  return JSON.parse(memory.get('myAppsLayout')!).mainnet
}

function savedCopy(key: string): { install?: string, layout: Record<string, StoredLayout> } {
  return keychain.saved.get(key) as { install?: string, layout: Record<string, StoredLayout> }
}

function fakeChain(): WidgetChain {
  return { nimiqHeight: () => 1000, nimiqTransaction: async () => 'pending', nimiqReceived: async () => false, polygonTransaction: async () => 'pending', accounts: () => [] }
}

// A store left running would react to the next test's changes.
const running: { $dispose: () => void }[] = []

async function setup() {
  setActivePinia(createPinia())
  const { useMiniAppWidgets } = await import('./mini-app-widgets')
  const { useMyApps } = await import('./my-apps')
  const widgets = useMiniAppWidgets()
  const myApps = useMyApps()
  running.push(myApps, widgets)
  await flushPromises()
  return { myApps, widgets }
}

async function withMainAndMore() {
  const stores = await setup()
  stores.widgets.add(X, definition('main', ['2x2']), [], 'mini_app', { appUrl: X, isDefault: true })
  stores.widgets.add(X, definition('more', ['4x1']), [], 'mini_app', { appUrl: X, isDefault: false })
  await flushPromises()
  expect(drawn(stores.myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, `app ${X} [main] p0 r2 c1 2x2`, 'extra more p0 r4 c0 4x1'])
  return stores
}

function shrunkToIcon(tiles: Tile[], id: string) {
  const items: GridItem[] = toGridItems({ rows: 6, tiles, hidden: {} }).map(item => item.id === id ? { ...item, w: 1, h: 1 } : item)
  return { items, item: items.find(item => item.id === id)!, pageFull: false }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  memory.clear()
  kvState.failingRead = ''
  kvState.layoutWrites = 0
  preferences.clear()
  preferences.set('miniAppWidgetsInstall', 'this-install')
  keychain.saved.clear()
  keychain.errors.clear()
  keychain.writes = []
  events.app = {}
  account.name = 'a'
  app.widgetsEnabled = true
  flags.widgetsSwitchedOff = false
  miniApps.popularDApps = [{ name: 'Swap', url: 'https://swap.example' }]
  miniApps.recentlyViewedDApps = []
  vi.clearAllMocks()
  fetchWidgetFile.mockResolvedValue({ ok: false, error: 'offline', transient: true })
})

afterEach(() => {
  running.splice(0).forEach(store => store.$dispose())
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('a new user', () => {
  it('starts a new user with the catalog at 4x2 and SwapSpace', async () => {
    const { myApps } = await setup()
    expect(myApps.ready).toBe(true)
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON])
    expect(myApps.appTiles.map(tile => tile.name)).toEqual(['SwapSpace'])
    expect(myApps.pages).toBe(1)
    expect(myApps.rows).toBe(6)
    expect(myApps.iconFor(SWAP_SPACE)).toBe(swapSpaceIcon)
    expect(drawn(storedLayout().tiles)).toEqual([CATALOG, SWAP_SPACE_ICON])
    expect(keychain.saved.has('layout:a')).toBe(false)
    miniApps.popularDApps = [...miniApps.popularDApps, { name: 'SwapSpace by Nimiq', url: SWAP_SPACE }]
    expect(myApps.appTiles.map(tile => tile.name)).toEqual(['SwapSpace by Nimiq'])
    expect(myApps.iconFor(SWAP_SPACE)).toBe(`${SWAP_SPACE}icon.png`)
  })

  it('moves today\'s Home widgets into My Apps once', async () => {
    memory.set('miniAppWidgets', JSON.stringify([
      storedWidget('https://alpha.example/', 'price', 'small', ['small', 'medium', 'large']),
      storedWidget('https://alpha.example/', 'chart', 'medium', ['small', 'medium', 'large']),
      storedWidget('https://beta.example/', 'beta', 'icon', ['icon', 'medium']),
    ]))
    miniApps.recentlyViewedDApps = [{ name: 'Alpha', url: 'https://alpha.example', icon: '' }]
    const migrated = [
      CATALOG,
      SWAP_SPACE_ICON,
      'app https://alpha.example/ [price] p0 r2 c1 2x2',
      'extra chart p0 r4 c0 4x1',
      'app https://beta.example/ p0 r5 c0 1x1',
    ]
    const first = await setup()
    expect(drawn(first.myApps.tiles)).toEqual(migrated)
    expect(first.myApps.appTiles.map(tile => tile.name)).toEqual(['SwapSpace', 'Alpha', 'beta.example'])
    expect(first.widgets.widgets.map(w => [w.widgetId, w.size, w.legacySize])).toEqual([['price', '2x2', undefined], ['chart', '4x1', undefined]])
    expect(trackMyAppKept).not.toHaveBeenCalled()
    running.splice(0).forEach(store => store.$dispose())
    const again = await setup()
    expect(drawn(again.myApps.tiles)).toEqual(migrated)
    expect(again.widgets.widgets.map(w => w.widgetId)).toEqual(['price', 'chart'])
    expect(trackWidgetRemoved).toHaveBeenCalledTimes(1)
  })
})

describe('keeping apps', () => {
  it('keeps an app once and puts it after the last app', async () => {
    const { myApps } = await setup()
    expect(myApps.keep({ url: 'https://swap.example/trade?pair=nim', name: 'Swap' }, 'catalog_tile')).toEqual({ page: 0 })
    expect(myApps.keep({ url: 'https://plain.example/game/', name: 'Game' }, 'keep_toast')).toEqual({ page: 0 })
    expect(myApps.keep({ url: 'https://swap.example/', name: 'Swap' }, 'keep_toast')).toEqual({ page: 0 })
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, 'app https://swap.example p0 r2 c1 1x1', 'app https://plain.example/game/ p0 r2 c2 1x1'])
    expect(myApps.appTiles.map(tile => tile.name)).toEqual(['SwapSpace', 'Swap', 'Game'])
    expect(trackMyAppKept.mock.calls).toEqual([['https://swap.example', 'catalog_tile'], ['https://plain.example/game/', 'keep_toast']])
    for (let i = 0; i < 13; i++)
      expect(myApps.keep({ url: `https://app${i}.example/`, name: `App ${i}` }, 'keep_toast')).toEqual({ page: 0 })
    expect(myApps.keep({ url: 'https://last.example/', name: 'Last' }, 'keep_toast')).toEqual({ page: 1 })
    expect(drawn(myApps.tiles).at(-1)).toBe('app https://last.example/ p1 r0 c0 1x1')
    expect(myApps.pages).toBe(2)
  })

  it('puts a kept app beside a tall widget', async () => {
    const { myApps, widgets } = await setup()
    widgets.add(X, definition('main', ['2x2']), [], 'mini_app', { appUrl: X, isDefault: true })
    await flushPromises()
    myApps.keep({ url: 'https://plain.example/', name: 'Plain' }, 'keep_toast')
    expect(drawn(myApps.tiles).at(-1)).toBe('app https://plain.example/ p0 r2 c3 1x1')
  })

  it('shows a kept app\'s tile at once, and offers View only when no page on screen has taken it after the turn', async () => {
    const { myApps } = await setup()
    const id = tileIdForApp('https://plain.example/')
    const toast = { duration: 4000, position: 'bottom', positionAnchor: 'my-apps-dots', htmlAttributes: { 'data-hold-ui': '' } }
    myApps.keep({ url: 'https://plain.example/', name: 'Plain' }, 'catalog_tile')
    expect(myApps.shown).toEqual({ page: 0, tileId: id })
    await nextTick()
    expect(setToast).toHaveBeenCalledExactlyOnceWith({ message: 'Added to My Apps', ...toast, action: { label: 'View', run: expect.any(Function) } })
    const view = setToast.mock.calls[0]![0].action.run as () => void
    myApps.shownTileId = undefined
    expect(myApps.moveTile(id, { p: 1, r: 0, c: 0 })).toBe(true)
    view()
    expect(myApps.shown).toEqual({ page: 1, tileId: id })
    expect(closeAllModals).toHaveBeenCalledOnce()

    myApps.shownTileId = undefined
    setToast.mockClear()
    expect(myApps.keep({ url: 'https://plain.example/game?level=2', name: 'Game' }, 'keep_toast')).toEqual({ page: 1 })
    expect(myApps.shown).toEqual({ page: 1, tileId: id })
    myApps.shownTileId = undefined
    await nextTick()
    expect(setToast).toHaveBeenCalledExactlyOnceWith({ message: 'Plain is on page 2 of My Apps', ...toast })
    expect(trackMyAppKept).toHaveBeenCalledOnce()

    myApps.removeTile(id)
    closeAllModals.mockClear()
    view()
    expect(myApps.shown).toBeUndefined()
    expect(closeAllModals).not.toHaveBeenCalled()
  })

  it('offers View for each of two apps kept in a row, and the second View shows the second app', async () => {
    const { myApps } = await setup()
    myApps.keep({ url: 'https://plain.example/', name: 'Plain' }, 'catalog_tile')
    await nextTick()
    myApps.keep({ url: 'https://other.example/', name: 'Other' }, 'catalog_tile')
    await nextTick()
    expect(setToast.mock.calls.map(([toast]) => [toast.message, toast.action?.label])).toEqual([['Added to My Apps', 'View'], ['Added to My Apps', 'View']])
    myApps.shownTileId = undefined
    setToast.mock.calls[1]![0].action.run()
    expect(myApps.shown).toEqual({ page: 0, tileId: tileIdForApp('https://other.example/') })
  })

  it('follows the tile it was asked to show to another page at once, and forgets it for good once the tile is gone', async () => {
    const { myApps } = await setup()
    const id = tileIdForApp('https://plain.example/')
    myApps.keep({ url: 'https://plain.example/', name: 'Plain' }, 'catalog_tile')
    expect(myApps.moveTile(id, { p: 1, r: 0, c: 0 })).toBe(true)
    expect(myApps.shown).toEqual({ page: 1, tileId: id })
    const token = myApps.removeTile(id)
    await nextTick()
    expect(myApps.shown).toBeUndefined()
    myApps.undo(token!)
    await flushPromises()
    expect(myApps.tiles.some(tile => tile.id === id)).toBe(true)
    expect(myApps.shown).toBeUndefined()
  })

  it('keeps nothing and says nothing before My Apps is read', async () => {
    setActivePinia(createPinia())
    const { useMiniAppWidgets } = await import('./mini-app-widgets')
    const { useMyApps } = await import('./my-apps')
    const widgets = useMiniAppWidgets()
    const myApps = useMyApps()
    running.push(myApps, widgets)
    expect(myApps.ready).toBe(false)
    expect(myApps.keep({ url: 'https://plain.example/', name: 'Plain' }, 'catalog_tile')).toEqual({ page: 0 })
    expect(setToast).not.toHaveBeenCalled()
    expect(trackMyAppKept).not.toHaveBeenCalled()
    await flushPromises()
    expect(myApps.isKept('https://plain.example/')).toBe(false)
  })

  it('isKept matches a deep link of a kept catalog app', async () => {
    const { myApps } = await setup()
    expect(myApps.isKept('https://swap.example/pay?amount=1#top')).toBe(false)
    myApps.keep({ url: 'https://swap.example/', name: 'Swap' }, 'catalog_tile')
    expect(myApps.isKept('https://swap.example/pay?amount=1#top')).toBe(true)
    expect(myApps.isKept('https://swap.example.evil.example/')).toBe(false)
    expect(myApps.isKept('https://other.example/')).toBe(false)
  })

  it('isKept matches a deeper page of SwapSpace', async () => {
    const { myApps } = await setup()
    expect(myApps.isKept('https://swapspace.nimpay.app/status/42?ref=mail')).toBe(true)
    expect(myApps.isKept('https://swapspace.nimpay.app')).toBe(true)
    expect(myApps.isKept('http://swapspace.nimpay.app/')).toBe(false)
  })

  it('a widget added from a deeper page of a kept app attaches to that app\'s tile', async () => {
    const { myApps, widgets } = await setup()
    // As the host does for a Mini App open at a deeper page.
    const appUrl = appUrlFor('https://swapspace.nimpay.app/status/42', myApps.appTiles.map(tile => tile.appUrl))
    widgets.add(SWAP_SPACE, definition('status', ['2x2']), [], 'mini_app', { appUrl, isDefault: true })
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, `app ${SWAP_SPACE} [status] p0 r2 c0 2x2`])
    expect(trackMyAppKept).not.toHaveBeenCalled()
  })

  it('a Mini App\'s widgets.add of the default widget turns the kept icon into it', async () => {
    const { myApps, widgets } = await setup()
    myApps.keep({ url: 'https://plain.example/', name: 'Plain' }, 'keep_toast')
    widgets.add('https://plain.example/', definition('main', ['4x1', '2x2']), [], 'mini_app', { appUrl: 'https://plain.example/', isDefault: true })
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, 'app https://plain.example/ [main] p0 r2 c0 4x1', `app ${SWAP_SPACE} p0 r3 c0 1x1`])
    expect(widgets.widgets.map(w => w.size)).toEqual(['4x1'])
  })

  it('keeps the app of a widget a Mini App adds, and says so', async () => {
    const { myApps, widgets } = await setup()
    widgets.add(X, definition('main', ['2x2']), [], 'mini_app', { appUrl: X, isDefault: false })
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, `app ${X} p0 r2 c1 1x1`, 'extra main p0 r2 c2 2x2'])
    expect(trackMyAppKept).toHaveBeenCalledExactlyOnceWith(X, 'widget')
  })
})

describe('the name of an app', () => {
  const LUMEN = 'http://127.0.0.1:8790/lumen/'

  it('is the name of its kept app tile before a recently viewed app on its origin', async () => {
    miniApps.recentlyViewedDApps = [{ name: '127.0.0.1/lumen', url: 'http://127.0.0.1:8790', icon: '' }]
    const { myApps } = await setup()
    myApps.keep({ url: LUMEN, name: 'Lumen Coffee' }, 'keep_toast')
    expect(myApps.nameFor(LUMEN)).toBe('Lumen Coffee')
  })

  it('is the catalog\'s name before the kept app tile\'s', async () => {
    const { myApps } = await setup()
    myApps.keep({ url: 'https://swap.example', name: 'My Swap' }, 'keep_toast')
    expect(myApps.nameFor('https://swap.example')).toBe('Swap')
  })

  it('is a recently viewed app\'s name, then the host, for an app with no kept tile', async () => {
    miniApps.recentlyViewedDApps = [{ name: 'Alpha', url: 'https://alpha.example', icon: '' }]
    const { myApps } = await setup()
    myApps.keep({ url: LUMEN, name: 'Lumen Coffee' }, 'keep_toast')
    expect(myApps.nameFor('https://alpha.example/pay/')).toBe('Alpha')
    expect(myApps.nameFor('http://127.0.0.1:8790/other/')).toBe('127.0.0.1')
  })
})

describe('offering to keep a closed Mini App', () => {
  const PLAIN = { url: 'https://plain.example/', name: 'Plain' }
  const offerToast = (name = 'Plain') => ({ message: `Keep ${name} close?`, duration: 4000, position: 'bottom', positionAnchor: 'my-apps-dots', htmlAttributes: { 'data-hold-ui': '' }, action: { label: 'Add', run: expect.any(Function) } })

  afterEach(() => {
    build.miniApps = true
  })

  it('offers to keep an app that was closed and is not kept', async () => {
    const { myApps } = await setup()
    myApps.offerKeep(PLAIN)
    expect(setToast).toHaveBeenCalledExactlyOnceWith(offerToast())
    expect(trackMyAppKept).not.toHaveBeenCalled()
  })

  it('offers each app at most once per launch', async () => {
    const { myApps } = await setup()
    myApps.offerKeep(PLAIN)
    myApps.offerKeep(PLAIN)
    myApps.offerKeep({ url: 'https://plain.example/game?level=2', name: 'Plain' })
    expect(setToast).toHaveBeenCalledOnce()
    myApps.offerKeep({ url: 'https://other.example/', name: 'Other' })
    expect(setToast).toHaveBeenCalledTimes(2)
    account.name = 'b'
    await flushPromises()
    setToast.mockClear()
    myApps.offerKeep(PLAIN)
    expect(setToast).toHaveBeenCalledOnce()
  })

  it('does not offer an app removed this launch', async () => {
    const { myApps } = await setup()
    myApps.keep(PLAIN, 'catalog_tile')
    myApps.removeTile(tileIdForApp(PLAIN.url))
    setToast.mockClear()
    myApps.offerKeep({ url: 'https://plain.example/game', name: 'Plain' })
    expect(setToast).not.toHaveBeenCalled()

    const token = myApps.removeTile(tileIdForApp(SWAP_SPACE))
    myApps.undo(token!)
    myApps.offerKeep({ url: SWAP_SPACE, name: 'SwapSpace' })
    expect(setToast).not.toHaveBeenCalled()
  })

  it('names the app as the catalog does, and as the Added toast will', async () => {
    const { myApps } = await setup()
    myApps.offerKeep({ url: 'https://swap.example/', name: 'swap.example' })
    myApps.offerKeep({ url: 'https://plain.example/', name: 'plain.example' })
    expect(setToast.mock.calls.map(([toast]) => toast.message)).toEqual(['Keep Swap close?', 'Keep plain.example close?'])
  })

  it('does not offer a deeper page of a kept app', async () => {
    const { myApps } = await setup()
    myApps.offerKeep({ url: 'https://swapspace.nimpay.app/status/abc123?from=nim', name: 'SwapSpace' })
    myApps.offerKeep({ url: SWAP_SPACE, name: 'SwapSpace' })
    expect(setToast).not.toHaveBeenCalled()
  })

  it('does not offer an app kept without its folder\'s slash', async () => {
    const old = 'https://host.example/old-app'
    memory.set('myAppsLayout', JSON.stringify({ mainnet: { rows: 6, hidden: {}, tiles: [
      { kind: 'catalog', id: 'catalog', p: 0, r: 0, c: 0, w: 4, h: 2 },
      { kind: 'app', id: tileIdForApp(old), appUrl: old, name: 'Old', p: 0, r: 2, c: 0, w: 1, h: 1 },
    ] } }))
    memory.set('myAppsLayoutRestored', String(NOW))
    const { myApps } = await setup()
    myApps.offerKeep({ url: `${old}/`, name: 'Old' })
    expect(setToast).not.toHaveBeenCalled()
  })

  it('keeps the app from the toast and says on which page', async () => {
    const { myApps } = await setup()
    myApps.offerKeep(PLAIN)
    const add = setToast.mock.calls[0]![0].action.run as () => void
    setToast.mockClear()
    add()
    expect(trackMyAppKept).toHaveBeenCalledExactlyOnceWith('https://plain.example/', 'keep_toast')
    expect(myApps.shown).toEqual({ page: 0, tileId: tileIdForApp('https://plain.example/') })
    await nextTick()
    expect(setToast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: 'Added to My Apps' }))
    expect(myApps.isKept(PLAIN.url)).toBe(true)
  })

  it('offers nothing before My Apps is read, with Mini Apps off, or while the app is in the background', async () => {
    setActivePinia(createPinia())
    const { useMiniAppWidgets } = await import('./mini-app-widgets')
    const { useMyApps } = await import('./my-apps')
    const { useLocks } = await import('./locks')
    const widgets = useMiniAppWidgets()
    const myApps = useMyApps()
    running.push(myApps, widgets)
    myApps.offerKeep(PLAIN)
    expect(setToast).not.toHaveBeenCalled()
    await flushPromises()
    build.miniApps = false
    myApps.offerKeep(PLAIN)
    build.miniApps = true
    useLocks().isAppInBackground = true
    myApps.offerKeep(PLAIN)
    expect(setToast).not.toHaveBeenCalled()
    useLocks().isAppInBackground = false
    myApps.offerKeep(PLAIN)
    expect(setToast).toHaveBeenCalledOnce()
  })
})

describe.each([
  ['switched off in Settings', (off: boolean) => { app.widgetsEnabled = !off }],
  ['paused for everyone', (off: boolean) => { flags.widgetsSwitchedOff = off }],
])('%s', (_, turnOff) => {
  it('has no pages, offers and keeps nothing, changes and fetches nothing, and is the same page again afterwards', async () => {
    const fetching = vi.spyOn(globalThis, 'fetch')
    const { myApps, widgets } = await withMainAndMore()
    const before = drawn(myApps.tiles)
    const stored = memory.get('myAppsLayout')
    expect(myApps.enabled).toBe(true)
    expect(myApps.pages).toBe(1)

    turnOff(true)
    await flushPromises()
    vi.clearAllMocks()
    expect(myApps.enabled).toBe(false)
    expect(myApps.pages).toBe(0)
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, `app ${X} p0 r2 c1 1x1`])
    myApps.offerKeep({ url: 'https://plain.example/', name: 'Plain' })
    expect(myApps.keep({ url: 'https://plain.example/', name: 'Plain' }, 'catalog_menu')).toEqual({ page: 0 })
    expect(myApps.moveTile(tileIdForApp(X), { p: 0, r: 3, c: 3 })).toBe(false)
    expect(await myApps.setTileShape('catalog', { shape: { w: 4, h: 1 } })).toEqual({ done: false })
    expect(myApps.removeTile(tileIdForApp(SWAP_SPACE))).toBeUndefined()
    await flushPromises()
    expect(setToast).not.toHaveBeenCalled()
    expect(trackMyAppKept).not.toHaveBeenCalled()
    expect(trackMyAppRemoved).not.toHaveBeenCalled()
    expect(myApps.isKept('https://plain.example/')).toBe(false)
    expect(memory.get('myAppsLayout')).toBe(stored)
    expect(widgets.widgets.map(w => w.widgetId)).toEqual(['main', 'more'])
    expect(fetching).not.toHaveBeenCalled()
    for (const fetcher of [fetchWidgetFile, fetchWidgetImage, fetchWidgetRefresh, findWidgetFile])
      expect(fetcher).not.toHaveBeenCalled()

    turnOff(false)
    await flushPromises()
    expect(myApps.pages).toBe(1)
    expect(drawn(myApps.tiles)).toEqual(before)
    expect(memory.get('myAppsLayout')).toBe(stored)
  })

  it('forgets the tile it was asked to show, so the page does not turn to it later, and View on a toast still open does nothing', async () => {
    const { myApps } = await setup()
    myApps.keep({ url: 'https://plain.example/', name: 'Plain' }, 'catalog_menu')
    expect(myApps.shown).toEqual({ page: 0, tileId: tileIdForApp('https://plain.example/') })
    await nextTick()
    const view = setToast.mock.calls[0]![0].action.run as () => void

    turnOff(true)
    await flushPromises()
    expect(myApps.shown).toBeUndefined()
    view()
    await flushPromises()
    expect(closeAllModals).not.toHaveBeenCalled()
    expect(myApps.shown).toBeUndefined()
    turnOff(false)
    await flushPromises()
    expect(myApps.shown).toBeUndefined()
  })
})

describe('rows', () => {
  it('fits a layout saved on a taller screen', async () => {
    const [Y, Z] = ['https://y.example/', 'https://z.example/']
    const tall: StoredLayout = { rows: 8, hidden: {}, tiles: [
      { kind: 'catalog', id: 'catalog', p: 0, r: 0, c: 0, w: 4, h: 2 },
      { kind: 'app', id: tileIdForApp(SWAP_SPACE), appUrl: SWAP_SPACE, name: 'SwapSpace', p: 0, r: 2, c: 0, w: 1, h: 1 },
      { kind: 'app', id: tileIdForApp(X), appUrl: X, name: 'X', p: 0, r: 4, c: 0, w: 2, h: 4, widget: { scope: X, widgetId: 'tall' } },
      { kind: 'app', id: tileIdForApp(Y), appUrl: Y, name: 'Y', p: 0, r: 7, c: 3, w: 1, h: 1 },
      { kind: 'app', id: tileIdForApp(Z), appUrl: Z, name: 'Z', p: 1, r: 0, c: 0, w: 1, h: 1 },
    ] }
    memory.set('myAppsLayout', JSON.stringify({ mainnet: tall }))
    memory.set('myAppsLayoutRestored', String(NOW))
    memory.set('miniAppWidgets', JSON.stringify([storedWidget(X, 'tall', '2x4', ['2x4'], { appUrl: X, isDefault: true })]))
    const { myApps, widgets } = await setup()
    expect(myApps.rows).toBe(8)
    expect(drawn(myApps.tiles)).toEqual(drawn(tall.tiles))
    myApps.setRows(4)
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, 'app https://y.example/ p0 r3 c3 1x1', 'app https://z.example/ p1 r0 c0 1x1', `app ${X} [tall] p1 r0 c1 2x4`])
    expect(myApps.tiles.every(tile => tile.r + tile.h <= 4 && myApps.tiles.every(other => other === tile || !overlaps(tile, other)))).toBe(true)
    expect(myApps.pages).toBe(2)
    expect(storedLayout().rows).toBe(4)
    expect(widgets.widgets.map(w => w.size)).toEqual(['2x4'])
  })
})

describe('accounts', () => {
  it('starts the next account without the previous account\'s widgets', async () => {
    const { myApps, widgets } = await withMainAndMore()
    keychain.writes = []
    account.name = 'b'
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON])
    expect(widgets.widgets).toEqual([])
    expect(keychain.writes.filter(key => key.endsWith(':b'))).toEqual([])
    expect(drawn(savedCopy('layout:a').layout.mainnet!.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, `app ${X} [main] p0 r2 c1 2x2`, 'extra more p0 r4 c0 4x1'])
  })

  it('starts the next account from its own layout', async () => {
    const { myApps } = await setup()
    myApps.keep({ url: 'https://plain.example/', name: 'Plain' }, 'keep_toast')
    await flushPromises()
    expect(drawn(savedCopy('layout:a').layout.mainnet!.tiles)).toContain('app https://plain.example/ p0 r2 c1 1x1')
    account.name = 'b'
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON])
    myApps.keep({ url: 'https://other.example/', name: 'Other' }, 'keep_toast')
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, 'app https://other.example/ p0 r2 c1 1x1'])
    expect(drawn(savedCopy('layout:a').layout.mainnet!.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, 'app https://plain.example/ p0 r2 c1 1x1'])
    expect(keychain.writes.filter(key => key.startsWith('layout:'))).toEqual(['layout:a'])
  })

  it('forgets the tile it was asked to show when the account changes', async () => {
    const { myApps } = await setup()
    myApps.keep({ url: 'https://plain.example/', name: 'Plain' }, 'catalog_tile')
    expect(myApps.shown).toEqual({ page: 0, tileId: tileIdForApp('https://plain.example/') })
    account.name = 'b'
    await flushPromises()
    expect(myApps.shown).toBeUndefined()
  })

  it('restores the account\'s layout after a logout, without the install in it', async () => {
    const first = await setup()
    first.myApps.keep({ url: 'https://plain.example/', name: 'Plain' }, 'keep_toast')
    await flushPromises()
    expect(savedCopy('layout:a')).toEqual({ install: 'this-install', layout: { mainnet: expect.objectContaining({ rows: 6 }) } })
    running.splice(0).forEach(store => store.$dispose())
    memory.clear()
    const again = await setup()
    expect(drawn(again.myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, 'app https://plain.example/ p0 r2 c1 1x1'])
    expect(memory.has('myAppsLayoutRestored')).toBe(true)
  })

  it('leaves the layout as it is, marks nothing restored and stores nothing when the saved copy cannot be read now', async () => {
    const here: StoredLayout = { rows: 6, hidden: {}, tiles: [
      { kind: 'catalog', id: 'catalog', p: 0, r: 0, c: 0, w: 4, h: 2 },
      { kind: 'app', id: tileIdForApp(X), appUrl: X, name: 'X', p: 0, r: 3, c: 3, w: 1, h: 1 },
    ] }
    const raw = JSON.stringify({ mainnet: here })
    memory.set('myAppsLayout', raw)
    keychain.saved.set('layout:a', { install: 'this-install', layout: { mainnet: { ...here, tiles: [here.tiles[0]] } } })
    keychain.errors.set('layout:a', new Error('keychain busy'))
    const { myApps } = await setup()
    expect(myApps.ready).toBe(true)
    expect(drawn(myApps.tiles)).toEqual([CATALOG, `app ${X} p0 r3 c3 1x1`])
    expect(memory.has('myAppsLayoutRestored')).toBe(false)
    myApps.keep({ url: 'https://plain.example/', name: 'Plain' }, 'keep_toast')
    await flushPromises()
    expect(myApps.isKept('https://plain.example/')).toBe(true)
    expect(memory.get('myAppsLayout')).toBe(raw)
    expect(keychain.writes.filter(key => key.startsWith('layout:'))).toEqual([])
  })

  it('changes no widget while the saved copy cannot be read, and moves them in once it can', async () => {
    memory.set('miniAppWidgets', JSON.stringify([
      storedWidget('https://alpha.example/', 'price', 'small', ['small', 'medium', 'large']),
      storedWidget('https://beta.example/', 'beta', 'icon', ['icon', 'medium']),
    ]))
    keychain.errors.set('layout:a', new Error('keychain busy'))
    const first = await setup()
    expect(drawn(first.myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON])
    expect(first.widgets.widgets.map(w => [w.widgetId, w.legacySize])).toEqual([['price', 'small'], ['beta', 'icon']])
    expect(trackWidgetRemoved).not.toHaveBeenCalled()
    running.splice(0).forEach(store => store.$dispose())
    keychain.errors.clear()
    const again = await setup()
    expect(drawn(again.myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, 'app https://alpha.example/ [price] p0 r2 c1 2x2', 'app https://beta.example/ p0 r2 c3 1x1'])
    expect(again.widgets.widgets.map(w => [w.widgetId, w.legacySize])).toEqual([['price', undefined]])
  })

  it('stores nothing and changes no widget for the rest of the session when the saved layout it read cannot be stored, and restores that layout at the next start', async () => {
    const saved: StoredLayout = { rows: 6, hidden: {}, tiles: [
      { kind: 'catalog', id: 'catalog', p: 0, r: 0, c: 0, w: 4, h: 2 },
      { kind: 'app', id: tileIdForApp(X), appUrl: X, name: 'X', p: 0, r: 3, c: 3, w: 1, h: 1 },
    ] }
    keychain.saved.set('layout:a', { install: 'this-install', layout: { mainnet: saved } })
    memory.set('miniAppWidgets', JSON.stringify([
      storedWidget('https://alpha.example/', 'price', 'small', ['small', 'medium', 'large']),
      storedWidget('https://beta.example/', 'beta', 'icon', ['icon', 'medium']),
    ]))
    kvState.failingRead = 'miniAppWidgets'
    const { myApps, widgets } = await setup()
    expect(memory.has('myAppsLayoutRestored')).toBe(false)
    myApps.keep({ url: 'https://plain.example/', name: 'Plain' }, 'keep_toast')
    kvState.failingRead = ''
    await widgets.readAgain()
    await flushPromises()
    expect(widgets.widgets.map(w => [w.widgetId, w.size, w.legacySize])).toEqual([['price', '2x2', 'small'], ['beta', '4x1', 'icon']])
    expect(trackWidgetRemoved).not.toHaveBeenCalled()
    expect(kvState.layoutWrites).toBe(0)
    expect(memory.has('myAppsLayout')).toBe(false)
    expect(keychain.writes.filter(key => key.startsWith('layout:'))).toEqual([])
    running.splice(0).forEach(store => store.$dispose())
    const again = await setup()
    expect(drawn(again.myApps.tiles)).toEqual([CATALOG, `app ${X} p0 r2 c0 1x1`, 'app https://alpha.example/ [price] p0 r4 c0 2x2', 'app https://beta.example/ p0 r4 c2 1x1'])
    expect(again.widgets.widgets.map(w => [w.widgetId, w.legacySize])).toEqual([['price', undefined]])
    expect(memory.has('myAppsLayoutRestored')).toBe(true)
  })

  it('stores nothing while the widget list cannot be read, and stores the layout once it is read', async () => {
    memory.set('miniAppWidgets', JSON.stringify([storedWidget(X, 'main', '2x2', ['2x2'], { appUrl: X, isDefault: true })]))
    kvState.failingRead = 'miniAppWidgets'
    const { myApps, widgets } = await setup()
    expect(widgets.widgetsUnreadable).toBe(true)
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON])
    myApps.keep({ url: 'https://plain.example/', name: 'Plain' }, 'keep_toast')
    await flushPromises()
    expect(memory.has('myAppsLayout')).toBe(false)
    expect(kvState.layoutWrites).toBe(0)
    expect(keychain.writes.filter(key => key.startsWith('layout:'))).toEqual([])
    kvState.failingRead = ''
    await widgets.readAgain()
    await flushPromises()
    expect(drawn(storedLayout().tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, 'app https://plain.example/ p0 r2 c1 1x1', `app ${X} [main] p0 r2 c2 2x2`])
  })

  it('sanitises a stored layout with a duplicate tile id, two catalogs and an orphan extra tile', async () => {
    memory.set('myAppsLayout', JSON.stringify({ mainnet: { rows: 6, hidden: { 'https://gone.example/': 'https://gone.example/#w', [X]: 42 }, tiles: [
      { kind: 'catalog', id: 'catalog', p: 0, r: 0, c: 0, w: 4, h: 2 },
      { kind: 'catalog', id: 'catalog', p: 0, r: 5, c: 3, w: 1, h: 1 },
      { kind: 'app', id: tileIdForApp(SWAP_SPACE), appUrl: SWAP_SPACE, name: 'SwapSpace', p: 0, r: 2, c: 0, w: 1, h: 1 },
      { kind: 'app', id: tileIdForApp(SWAP_SPACE), appUrl: SWAP_SPACE, name: 'SwapSpace', p: 0, r: 3, c: 3, w: 1, h: 1 },
      { kind: 'app', id: tileIdForApp(X), appUrl: X, name: 'X', p: 0, r: 2, c: 1, w: 2, h: 2, widget: { scope: X, widgetId: 'main' } },
      { kind: 'widget', id: tileIdForWidget(`${X}#main`), appUrl: X, widget: { scope: X, widgetId: 'main' }, p: 0, r: 4, c: 0, w: 4, h: 1 },
      { kind: 'widget', id: tileIdForWidget('https://orphan.example/#w'), appUrl: 'https://orphan.example/', widget: { scope: 'https://orphan.example/', widgetId: 'w' }, p: 0, r: 5, c: 0, w: 2, h: 1 },
      { kind: 'app', id: 'not its id', appUrl: 'https://odd.example/', name: 'Odd', p: 0, r: 4, c: 0, w: 1, h: 1 },
      { kind: 'app', id: tileIdForApp('https://neg.example/'), appUrl: 'https://neg.example/', name: 'Neg', p: -1, r: 0, c: 0, w: 1, h: 1 },
      'not a tile',
    ] } }))
    memory.set('myAppsLayoutRestored', String(NOW))
    memory.set('miniAppWidgets', JSON.stringify([storedWidget(X, 'main', '2x2', ['2x2'], { appUrl: X, isDefault: true })]))
    const { myApps } = await setup()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, `app ${X} [main] p0 r2 c1 2x2`])
    expect(storedLayout().hidden).toEqual({})
  })
})

describe('held widgets and undo', () => {
  it('holds the widget of a tile shrunk to an icon until the toast ends, and undo brings it back with its token', async () => {
    const { myApps, widgets } = await setup()
    widgets.add(X, definition('main', ['2x2']), [], 'mini_app', { appUrl: X, isDefault: true })
    await flushPromises()
    expect(await widgets.setToken(X, 'main', 'secret')).toBe(true)
    const id = tileIdForApp(X)
    const token = myApps.resizeTile(id, shrunkToIcon(myApps.tiles, id))
    await flushPromises()
    expect(token).toBeTypeOf('number')
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, `app ${X} p0 r2 c1 1x1`])
    expect(widgets.widgets.map(w => w.widgetId)).toEqual(['main'])
    expect(myApps.canUndo).toBe(true)
    miniApps.popularDApps = [...miniApps.popularDApps]
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, `app ${X} p0 r2 c1 1x1`])
    myApps.undo(token!)
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, `app ${X} [main] p0 r2 c1 2x2`])
    expect(widgets.widgets[0]!.token).toBe('secret')
    expect(myApps.canUndo).toBe(false)

    const again = myApps.resizeTile(id, shrunkToIcon(myApps.tiles, id))
    myApps.flushHeld(again!)
    await flushPromises()
    expect(widgets.widgets).toEqual([])
    expect(myApps.canUndo).toBe(false)
    myApps.undo(again!)
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, `app ${X} p0 r2 c1 1x1`])
  })

  it('does not bring back on Undo a widget the Mini App removed meanwhile', async () => {
    const { myApps, widgets } = await withMainAndMore()
    const removal = myApps.removeTile(tileIdForWidget(`${X}#more`))
    widgets.remove(X, 'more')
    await flushPromises()
    myApps.undo(removal!)
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, `app ${X} [main] p0 r2 c1 2x2`])
    expect(widgets.widgets.map(w => w.widgetId)).toEqual(['main'])

    const shrink = myApps.resizeTile(tileIdForApp(X), shrunkToIcon(myApps.tiles, tileIdForApp(X)))
    widgets.remove(X, 'main')
    await flushPromises()
    myApps.undo(shrink!)
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, `app ${X} p0 r2 c1 1x1`])
    expect(widgets.widgets).toEqual([])
  })

  it('removing an app removes its extra widgets too, and undo restores all of them', async () => {
    const { myApps, widgets } = await withMainAndMore()
    const token = myApps.removeTile(tileIdForApp(X))
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON])
    expect(widgets.widgets.map(w => w.widgetId)).toEqual(['main', 'more'])
    myApps.undo(token!)
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, `app ${X} [main] p0 r2 c1 2x2`, 'extra more p0 r4 c0 4x1'])
    expect(trackMyAppRemoved).not.toHaveBeenCalled()
    myApps.removeTile(tileIdForApp(X))
    events.app.pause!()
    await flushPromises()
    expect(widgets.widgets).toEqual([])
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON])
    expect(trackWidgetRemoved).toHaveBeenCalledTimes(2)
    expect(trackMyAppRemoved).toHaveBeenCalledExactlyOnceWith(X)
  })

  it('counts an app removed once its Undo is no longer offered, also one without widgets', async () => {
    const { myApps } = await setup()
    const token = myApps.removeTile(tileIdForApp(SWAP_SPACE))
    expect(trackMyAppRemoved).not.toHaveBeenCalled()
    myApps.flushHeld(token!)
    expect(trackMyAppRemoved).toHaveBeenCalledExactlyOnceWith(SWAP_SPACE)
    myApps.flushHeld(token!)
    myApps.moveTile('catalog', { p: 0, r: 1, c: 0 })
    expect(trackMyAppRemoved).toHaveBeenCalledOnce()
  })

  it('counts an app removed when another change or a wallet switch ends its Undo', async () => {
    const { myApps } = await setup()
    myApps.keep({ url: 'https://plain.example/', name: 'Plain' }, 'keep_toast')
    myApps.removeTile(tileIdForApp(SWAP_SPACE))
    myApps.removeTile(tileIdForApp('https://plain.example/'))
    expect(trackMyAppRemoved).toHaveBeenCalledExactlyOnceWith(SWAP_SPACE)
    account.name = 'b'
    await flushPromises()
    expect(trackMyAppRemoved).toHaveBeenCalledTimes(2)
    expect(trackMyAppRemoved).toHaveBeenLastCalledWith('https://plain.example/')
  })

  it('removes only its widget with an extra tile, for good before the next held change', async () => {
    const { myApps, widgets } = await withMainAndMore()
    myApps.removeTile(tileIdForWidget(`${X}#more`))
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, `app ${X} [main] p0 r2 c1 2x2`])
    expect(widgets.widgets.map(w => w.widgetId)).toEqual(['main', 'more'])
    expect(trackMyAppRemoved).not.toHaveBeenCalled()
    const token = myApps.resizeTile(tileIdForApp(X), shrunkToIcon(myApps.tiles, tileIdForApp(X)))
    await flushPromises()
    expect(widgets.widgets.map(w => w.widgetId)).toEqual(['main'])
    myApps.undo(token!)
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, `app ${X} [main] p0 r2 c1 2x2`])
  })

  it('cannot remove the catalog', async () => {
    const { myApps } = await setup()
    expect(myApps.removeTile('catalog')).toBeUndefined()
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON])
    expect(myApps.canUndo).toBe(false)
  })

  it('names the change whose Undo is offered, until it ends', async () => {
    const { myApps } = await setup()
    expect(myApps.undoToken).toBeUndefined()
    const token = myApps.removeTile(tileIdForApp(SWAP_SPACE))
    expect(myApps.undoToken).toBe(token)
    myApps.flushHeld(token!)
    expect(myApps.undoToken).toBeUndefined()
  })

  it('sizes a tile from the Widgets sheet, and undo puts the old size back', async () => {
    const { myApps, widgets } = await setup()
    widgets.add(X, definition('main', ['2x2', '4x2']), [], 'mini_app', { appUrl: X, isDefault: true })
    await flushPromises()
    const shaped = await myApps.setTileShape(tileIdForApp(X), { widget: { scope: X, widgetId: 'main' }, shape: { w: 4, h: 2 } })
    expect(shaped).toEqual({ done: true, undoToken: expect.any(Number) })
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, `app ${X} [main] p0 r2 c0 4x2`, `app ${SWAP_SPACE} p0 r4 c0 1x1`])
    expect(widgets.widgets.map(w => w.size)).toEqual(['4x2'])
    myApps.undo(shaped.undoToken!)
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, `app ${X} [main] p0 r2 c1 2x2`])
    expect(widgets.widgets.map(w => w.size)).toEqual(['2x2'])
  })

  it('turns an icon into a widget the user sized, asking first when it wants the addresses', async () => {
    const { myApps, widgets } = await setup()
    widgets.widgetFiles.set(SWAP_SPACE, { widgets: [definition('price', ['2x2', '4x1'], { permissions: ['addresses'] })] })
    confirm.mockResolvedValueOnce(false)
    const choice = { widget: { scope: SWAP_SPACE, widgetId: 'price' }, shape: { w: 4, h: 1 } }
    expect(await myApps.setTileShape(tileIdForApp(SWAP_SPACE), choice)).toEqual({ done: false })
    expect(widgets.widgets).toEqual([])
    confirm.mockResolvedValueOnce(true)
    const shaped = await myApps.setTileShape(tileIdForApp(SWAP_SPACE), choice)
    expect(shaped).toEqual({ done: true, undoToken: expect.any(Number) })
    await flushPromises()
    expect(confirm).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'widget', url: SWAP_SPACE, widgetName: 'price widget' }))
    expect(drawn(myApps.tiles)).toEqual([CATALOG, `app ${SWAP_SPACE} [price] p0 r2 c0 4x1`])
    expect(widgets.widgets.map(w => [w.widgetId, w.size, w.isDefault, w.grants])).toEqual([['price', '4x1', true, ['addresses']]])
    expect(trackWidgetAdded).toHaveBeenCalledWith(SWAP_SPACE, 'price', 'widgets_sheet')
    myApps.undo(shaped.undoToken!)
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON])
    expect(widgets.widgets).toEqual([])
  })

  it('sizes the catalog from the Widgets sheet, and undo puts the old size back', async () => {
    const { myApps } = await setup()
    expect(await myApps.setTileShape('catalog', { shape: { w: 4, h: 2 } })).toEqual({ done: false })
    expect(myApps.canUndo).toBe(false)
    const shaped = await myApps.setTileShape('catalog', { shape: { w: 2, h: 2 } })
    expect(shaped).toEqual({ done: true, undoToken: expect.any(Number) })
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual(['catalog p0 r0 c0 2x2', `app ${SWAP_SPACE} p0 r0 c2 1x1`])
    myApps.undo(shaped.undoToken!)
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON])
  })

  it('leaves the catalog as it is when the size picked has no room', async () => {
    const tiles = [
      { kind: 'catalog', id: 'catalog', p: 0, r: 0, c: 0, w: 4, h: 2 },
      { kind: 'app', id: tileIdForApp(X), appUrl: X, name: 'X', widget: { scope: X, widgetId: 'main' }, p: 0, r: 2, c: 0, w: 4, h: 4 },
    ]
    memory.set('myAppsLayout', JSON.stringify({ mainnet: { rows: 6, hidden: {}, tiles } }))
    memory.set('myAppsLayoutRestored', String(NOW))
    memory.set('miniAppWidgets', JSON.stringify([storedWidget(X, 'main', '4x4', ['4x4'], { appUrl: X, isDefault: true })]))
    memory.set('miniAppWidgetsRestored', String(NOW))
    const { myApps } = await setup()
    const before = [CATALOG, `app ${X} [main] p0 r2 c0 4x4`]
    expect(drawn(myApps.tiles)).toEqual(before)
    expect(await myApps.setTileShape('catalog', { shape: { w: 4, h: 3 } })).toEqual({ done: false })
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual(before)
    expect(myApps.canUndo).toBe(false)
  })
})

describe('closing up around a new size', () => {
  it('closes up the icons in their order around a widget set to a smaller shape while widgets are on', async () => {
    const [A, B, C, D, E, F] = ['a', 'b', 'c', 'd', 'e', 'f'].map(name => `https://${name}.example/`) as [string, string, string, string, string, string]
    const icon = (appUrl: string, r: number, c: number) => ({ kind: 'app', id: tileIdForApp(appUrl), appUrl, name: appUrl, p: 0, r, c, w: 1, h: 1 })
    memory.set('myAppsLayout', JSON.stringify({ mainnet: { rows: 6, hidden: {}, tiles: [
      { kind: 'catalog', id: 'catalog', p: 0, r: 0, c: 0, w: 4, h: 2 },
      { kind: 'app', id: tileIdForApp(X), appUrl: X, name: 'X', widget: { scope: X, widgetId: 'main' }, p: 0, r: 2, c: 0, w: 2, h: 2 },
      icon(A, 2, 2),
      icon(B, 2, 3),
      icon(C, 3, 2),
      icon(D, 3, 3),
      icon(E, 4, 0),
      icon(F, 4, 1),
    ] } }))
    memory.set('myAppsLayoutRestored', String(NOW))
    memory.set('miniAppWidgets', JSON.stringify([storedWidget(X, 'main', '2x2', ['2x2', '2x1'], { appUrl: X, isDefault: true })]))
    memory.set('miniAppWidgetsRestored', String(NOW))
    const { myApps, widgets } = await setup()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, `app ${X} [main] p0 r2 c0 2x2`, `app ${A} p0 r2 c2 1x1`, `app ${B} p0 r2 c3 1x1`, `app ${C} p0 r3 c2 1x1`, `app ${D} p0 r3 c3 1x1`, `app ${E} p0 r4 c0 1x1`, `app ${F} p0 r4 c1 1x1`])

    const shaped = await myApps.setTileShape(tileIdForApp(X), { widget: { scope: X, widgetId: 'main' }, shape: { w: 2, h: 1 } })
    expect(shaped).toEqual({ done: true, undoToken: expect.any(Number) })
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, `app ${X} [main] p0 r2 c0 2x1`, `app ${A} p0 r2 c2 1x1`, `app ${B} p0 r2 c3 1x1`, `app ${C} p0 r3 c0 1x1`, `app ${D} p0 r3 c1 1x1`, `app ${E} p0 r3 c2 1x1`, `app ${F} p0 r3 c3 1x1`])
    expect(widgets.widgets.map(w => w.size)).toEqual(['2x1'])
  })
})

describe('adding from the Widgets sheet', () => {
  it('adds a further widget after the last app, and shows its card', async () => {
    const { myApps, widgets } = await setup()
    widgets.add(X, definition('main', ['2x2']), [], 'mini_app', { appUrl: X, isDefault: true })
    await flushPromises()
    expect(await myApps.addWidgetTile(X, X, definition('more', ['4x1']))).toEqual({ added: true })
    expect(myApps.shown).toEqual({ page: 0, tileId: tileIdForWidget(widgetKey(X, 'more')) })
    await flushPromises()
    expect(confirm).not.toHaveBeenCalled()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, `app ${X} [main] p0 r2 c1 2x2`, 'extra more p0 r4 c0 4x1'])
    expect(trackWidgetAdded).toHaveBeenLastCalledWith(X, 'more', 'widgets_sheet')
  })

  it('adds and shows nothing when the user declines', async () => {
    const { myApps, widgets } = await setup()
    widgets.add(X, definition('main', ['2x2']), [], 'mini_app', { appUrl: X, isDefault: true })
    await flushPromises()
    confirm.mockResolvedValueOnce(false)
    expect(await myApps.addWidgetTile(X, X, definition('more', ['4x1'], { permissions: ['addresses'] }))).toEqual({ added: false })
    expect(myApps.shown).toBeUndefined()
    expect(widgets.widgets).toHaveLength(1)
  })

  it('refuses a second widget past the Mini App limit', async () => {
    const { myApps, widgets } = await setup()
    for (let i = 0; i < 6; i++)
      widgets.add(X, definition(`w${i}`, ['2x1']), [], 'mini_app', { appUrl: X, isDefault: i === 0 })
    await flushPromises()
    expect(await myApps.addWidgetTile(X, X, definition('seventh', ['2x1'], { permissions: ['addresses'] }))).toEqual({ added: false, refusal: 'mini_app_limit' })
    expect(myApps.shown).toBeUndefined()
    expect(confirm).not.toHaveBeenCalled()
    expect(widgets.widgets).toHaveLength(6)
    expect(myApps.tiles.filter(tile => tile.kind !== 'catalog' && tile.widget)).toHaveLength(6)
  })

  it('adds a widget from an icon as its own card in the picked shape after the last tile, on the next page when it does not fit, and keeps the icon', async () => {
    const { myApps, widgets } = await setup()
    widgets.add('https://big.example/', definition('big', ['4x3']), [], 'mini_app', { appUrl: 'https://big.example/', isDefault: true })
    myApps.keep({ url: X, name: 'Alice' }, 'catalog_tile')
    await flushPromises()
    const before = drawn(myApps.tiles)
    const main = definition('main', ['2x2', '4x2'])
    widgets.widgetFiles.set(X, { widgets: [main] })
    expect(await myApps.addWidgetTile(X, X, main, { w: 4, h: 2 })).toEqual({ added: true })
    await flushPromises()
    expect(widgets.widgets.find(w => w.widgetId === 'main')).toMatchObject({ size: '4x2', appUrl: X })
    expect(widgets.widgets.find(w => w.widgetId === 'main')).not.toHaveProperty('isDefault')
    expect(drawn(myApps.tiles)).toEqual([...before, 'extra main p1 r0 c0 4x2'])
    expect(myApps.shown).toEqual({ page: 1, tileId: tileIdForWidget(widgetKey(X, 'main')) })
  })

  it('adds a widget removed a moment ago again as its own card, which ends that removal\'s Undo', async () => {
    const { myApps, widgets } = await withMainAndMore()
    const token = myApps.removeTile(tileIdForWidget(widgetKey(X, 'more')))!
    await flushPromises()
    expect(myApps.canUndo).toBe(true)
    expect(await myApps.addWidgetTile(X, X, definition('more', ['2x1', '4x1']), { w: 2, h: 1 })).toEqual({ added: true })
    myApps.flushHeld(token)
    await flushPromises()
    expect(myApps.canUndo).toBe(false)
    expect(widgets.widgets.map(w => [w.widgetId, w.size])).toEqual([['main', '2x2'], ['more', '2x1']])
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, `app ${X} [main] p0 r2 c1 2x2`, 'extra more p0 r4 c0 2x1'])
  })

  it('keeps a removed widget\'s Undo when the user declines adding it again', async () => {
    const { myApps, widgets } = await withMainAndMore()
    const token = myApps.removeTile(tileIdForWidget(widgetKey(X, 'more')))!
    await flushPromises()
    confirm.mockResolvedValueOnce(false)
    expect(await myApps.addWidgetTile(X, X, definition('more', ['4x1'], { permissions: ['addresses'] }))).toEqual({ added: false })
    expect(myApps.canUndo).toBe(true)
    myApps.undo(token)
    await flushPromises()
    expect(widgets.widgets.map(w => w.widgetId)).toEqual(['main', 'more'])
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, `app ${X} [main] p0 r2 c1 2x2`, 'extra more p0 r4 c0 4x1'])
  })

  it('says nothing was added, and asks nothing, for a widget that is already stored', async () => {
    const { myApps, widgets } = await withMainAndMore()
    expect(await myApps.addWidgetTile(X, X, definition('more', ['4x1'], { permissions: ['addresses'] }))).toEqual({ added: false })
    expect(confirm).not.toHaveBeenCalled()
    expect(myApps.shown).toBeUndefined()
    expect(widgets.widgets).toHaveLength(2)
  })

  it('shows the tile a Mini App\'s new widget lands on: the app\'s icon turned into it, or its own card', async () => {
    const { myApps, widgets } = await setup()
    widgets.add(X, definition('main', ['2x2']), [], 'mini_app', { appUrl: X, isDefault: true })
    myApps.showWidget({ scope: X, widgetId: 'main' })
    expect(myApps.shown).toEqual({ page: 0, tileId: tileIdForApp(X) })
    widgets.add(X, definition('more', ['4x1']), [], 'mini_app', { appUrl: X, isDefault: false })
    myApps.showWidget({ scope: X, widgetId: 'more' })
    expect(myApps.shown).toEqual({ page: 0, tileId: tileIdForWidget(widgetKey(X, 'more')) })
    myApps.shownTileId = undefined
    myApps.showWidget({ scope: X, widgetId: 'gone' })
    expect(myApps.shown).toBeUndefined()
  })
})

describe('re-checks', () => {
  it('tells the user when a widget that no longer fits is removed', async () => {
    const { myApps, widgets } = await withMainAndMore()
    fetchWidgetFile.mockResolvedValue({ ok: true, value: { widgets: [definition('main', ['2x2']), definition('more', ['4x4'])] } })
    await widgets.tick({ chain: fakeChain(), at: NOW + 3_600_000 })
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, `app ${X} [main] p0 r2 c1 2x2`])
    expect(widgets.widgets.map(w => w.widgetId)).toEqual(['main'])
    expect(setToast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: 'more widget was removed', subtitle: 'x.example no longer offers a size that fits here', position: 'bottom', positionAnchor: 'my-apps-dots' }))
  })
})

describe('ticks', () => {
  it('reads a layout that could not be read again when a page shows, and is ready once it is read', async () => {
    memory.set('myAppsLayout', JSON.stringify({ mainnet: { rows: 6, hidden: {}, tiles: [
      { kind: 'catalog', id: 'catalog', p: 0, r: 0, c: 0, w: 4, h: 2 },
      { kind: 'app', id: tileIdForApp(X), appUrl: X, name: 'X', p: 0, r: 3, c: 3, w: 1, h: 1 },
    ] } }))
    memory.set('myAppsLayoutRestored', String(NOW))
    kvState.failingRead = 'myAppsLayout'
    const { myApps } = await setup()
    expect(myApps.ready).toBe(false)
    const shown = ref(false)
    const scope = effectScope()
    scope.run(() => myApps.startTicking(shown, ref(false)))
    shown.value = true
    await flushPromises()
    expect(myApps.ready).toBe(false)
    expect(kvState.layoutWrites).toBe(0)
    kvState.failingRead = ''
    shown.value = false
    await nextTick()
    shown.value = true
    await flushPromises()
    expect(myApps.ready).toBe(true)
    expect(drawn(myApps.tiles)).toEqual([CATALOG, `app ${X} p0 r3 c3 1x1`])
    myApps.keep({ url: 'https://plain.example/', name: 'Plain' }, 'keep_toast')
    await flushPromises()
    expect(drawn(storedLayout().tiles)).toEqual([CATALOG, `app ${X} p0 r3 c3 1x1`, 'app https://plain.example/ p0 r4 c0 1x1'])
    scope.stop()
  })

  it('reads the widgets again each time the page shows, and never ticks while it shows no widget', async () => {
    const { myApps, widgets } = await setup()
    widgets.add(X, definition('main'), [], 'mini_app', { appUrl: X, isDefault: true })
    const tick = vi.spyOn(widgets, 'tick').mockResolvedValue(undefined)
    const readAgain = vi.spyOn(widgets, 'readAgain').mockResolvedValue(undefined)
    vi.useRealTimers()
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const shown = ref(false)
    const scope = effectScope()
    scope.run(() => myApps.startTicking(shown, ref(false)))
    shown.value = true
    await nextTick()
    expect(readAgain).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(30_000)
    shown.value = false
    await nextTick()
    shown.value = true
    await nextTick()
    vi.advanceTimersByTime(30_000)
    expect(readAgain).toHaveBeenCalledTimes(2)
    expect(tick).not.toHaveBeenCalled()
    scope.stop()
  })

  it('ticks while the page is shown with a widget, and stops when either turns false', async () => {
    const { myApps, widgets } = await setup()
    const tick = vi.spyOn(widgets, 'tick').mockResolvedValue(undefined)
    const readAgain = vi.spyOn(widgets, 'readAgain').mockResolvedValue(undefined)
    vi.useRealTimers()
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const shown = ref(false)
    const showsWidget = ref(true)
    const scope = effectScope()
    scope.run(() => myApps.startTicking(shown, showsWidget))
    expect(tick).not.toHaveBeenCalled()
    shown.value = true
    await nextTick()
    expect(readAgain).toHaveBeenCalledTimes(1)
    expect(tick).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(15_000)
    expect(tick).toHaveBeenCalledTimes(2)
    showsWidget.value = false
    await nextTick()
    vi.advanceTimersByTime(30_000)
    expect(tick).toHaveBeenCalledTimes(2)
    showsWidget.value = true
    await nextTick()
    expect(tick).toHaveBeenCalledTimes(3)
    shown.value = false
    await nextTick()
    vi.advanceTimersByTime(30_000)
    expect(tick).toHaveBeenCalledTimes(3)
    app.widgetsEnabled = false
    shown.value = true
    await nextTick()
    vi.advanceTimersByTime(30_000)
    expect(tick).toHaveBeenCalledTimes(3)
    expect(readAgain).toHaveBeenCalledTimes(2)
    app.widgetsEnabled = true
    await nextTick()
    expect(tick).toHaveBeenCalledTimes(4)
    scope.stop()
    vi.advanceTimersByTime(30_000)
    expect(tick).toHaveBeenCalledTimes(4)
  })

  it('forces a tick on refresh when a tile shows a widget', async () => {
    const { myApps, widgets } = await withMainAndMore()
    const tick = vi.spyOn(widgets, 'tick').mockResolvedValue(undefined)
    await myApps.refreshWidgets()
    expect(tick).toHaveBeenCalledExactlyOnceWith({ force: true })
  })

  it('reaches nothing on refresh while widgets are off or no tile shows one', async () => {
    const { myApps, widgets } = await setup()
    const tick = vi.spyOn(widgets, 'tick')
    await myApps.refreshWidgets()
    expect(tick).not.toHaveBeenCalled()
    widgets.add(X, definition('main'), [], 'mini_app', { appUrl: X, isDefault: true })
    await flushPromises()
    app.widgetsEnabled = false
    await nextTick()
    vi.clearAllMocks()
    await myApps.refreshWidgets()
    expect(tick).not.toHaveBeenCalled()
    expect(fetchWidgetRefresh).not.toHaveBeenCalled()
    expect(fetchWidgetFile).not.toHaveBeenCalled()
  })
})

describe('the account copy after the move from Home', () => {
  it('saves the moved Home widgets to the account copy, so a login after a logout finds them on their tiles', async () => {
    memory.set('miniAppWidgets', JSON.stringify([
      storedWidget('https://alpha.example/', 'price', 'small', ['small', 'medium', 'large']),
      storedWidget('https://alpha.example/', 'chart', 'medium', ['small', 'medium', 'large']),
    ]))
    memory.set('miniAppWidgetsRestored', String(NOW))
    const migrated = [CATALOG, SWAP_SPACE_ICON, 'app https://alpha.example/ [price] p0 r2 c1 2x2', 'extra chart p0 r4 c0 4x1']
    const first = await setup()
    expect(drawn(first.myApps.tiles)).toEqual(migrated)
    expect(drawn(savedCopy('layout:a').layout.mainnet!.tiles)).toEqual(migrated)
    running.splice(0).forEach(store => store.$dispose())
    memory.clear()
    const again = await setup()
    expect(drawn(again.myApps.tiles)).toEqual(migrated)
  })

  it('changes no tile and saves nothing while this account\'s widgets cannot be restored, and finds the layout as saved once they are', async () => {
    const saved = [CATALOG, SWAP_SPACE_ICON, `app ${X} [main] p0 r2 c1 2x2`, 'extra more p0 r4 c0 4x1']
    await withMainAndMore()
    expect(drawn(savedCopy('layout:a').layout.mainnet!.tiles)).toEqual(saved)
    running.splice(0).forEach(store => store.$dispose())
    memory.clear()
    keychain.errors.set('widgets:a', new Error('keychain busy'))
    const two = await setup()
    expect(two.widgets.restoreFailed).toBe(true)
    expect(drawn(two.myApps.tiles)).toEqual(saved)
    two.myApps.keep({ url: 'https://plain.example/', name: 'Plain' }, 'keep_toast')
    await flushPromises()
    expect(drawn(savedCopy('layout:a').layout.mainnet!.tiles)).toEqual(saved)
    expect(drawn(storedLayout().tiles)).toEqual(saved)
    running.splice(0).forEach(store => store.$dispose())
    keychain.errors.clear()
    const three = await setup()
    expect(drawn(three.myApps.tiles)).toEqual(saved)
    expect(three.widgets.widgets.map(w => w.widgetId)).toEqual(['main', 'more'])
  })
})

describe('one app, one tile', () => {
  it('keeps an app kept before the catalog lists it as one app', async () => {
    const { myApps } = await setup()
    myApps.keep({ url: 'https://a.example/game/', name: 'Game' }, 'keep_toast')
    miniApps.popularDApps = [...miniApps.popularDApps, { name: 'Game', url: 'https://a.example/game/' }]
    await flushPromises()
    expect(myApps.isKept('https://a.example/game/level/2')).toBe(true)
    expect(myApps.keep({ url: 'https://a.example/game/', name: 'Game' }, 'catalog_tile')).toEqual({ page: 0 })
    expect(myApps.appTiles.map(tile => [tile.appUrl, tile.name])).toEqual([[SWAP_SPACE, 'SwapSpace'], ['https://a.example/game/', 'Game']])
    expect(trackMyAppKept).toHaveBeenCalledOnce()
  })

  it('adds a widget of a kept app the catalog lists later to its tile, without keeping it again', async () => {
    const { myApps, widgets } = await setup()
    myApps.keep({ url: 'https://a.example/game/', name: 'Game' }, 'keep_toast')
    miniApps.popularDApps = [...miniApps.popularDApps, { name: 'Game', url: 'https://a.example/game/' }]
    await flushPromises()
    trackMyAppKept.mockClear()
    const appUrl = appUrlFor('https://a.example/game/level/2', myApps.appTiles.map(tile => tile.appUrl))
    widgets.add('https://a.example/game/', definition('score', ['2x2']), [], 'mini_app', { appUrl, isDefault: true })
    widgets.add('https://a.example/game/', definition('level', ['4x1']), [], 'mini_app', { appUrl: 'https://a.example/game/', isDefault: false })
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, 'app https://a.example/game/ [score] p0 r2 c1 2x2', 'extra level p0 r4 c0 4x1'])
    expect(trackMyAppKept).not.toHaveBeenCalled()
  })

  it('keeps a widget on its own tile when two tiles stored before this rule share its folder', async () => {
    const game = 'https://a.example/game'
    const tiles = [
      { kind: 'catalog', id: 'catalog', p: 0, r: 0, c: 0, w: 4, h: 2 },
      { kind: 'app', id: tileIdForApp(game), appUrl: game, name: 'Game', p: 0, r: 2, c: 0, w: 1, h: 1 },
      { kind: 'app', id: tileIdForApp(`${game}/`), appUrl: `${game}/`, name: 'Game', widget: { scope: `${game}/`, widgetId: 'score' }, p: 0, r: 2, c: 1, w: 2, h: 2 },
    ]
    memory.set('myAppsLayout', JSON.stringify({ mainnet: { rows: 6, hidden: {}, tiles } }))
    memory.set('myAppsLayoutRestored', String(NOW))
    memory.set('miniAppWidgets', JSON.stringify([storedWidget(`${game}/`, 'score', '2x2', ['2x2'], { appUrl: `${game}/`, isDefault: true })]))
    memory.set('miniAppWidgetsRestored', String(NOW))
    const { myApps, widgets } = await setup()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, `app ${game} p0 r2 c0 1x1`, `app ${game}/ [score] p0 r2 c1 2x2`])
    const token = myApps.removeTile(tileIdForApp(game))!
    myApps.flushHeld(token)
    await flushPromises()
    expect(widgets.widgets.map(w => w.widgetId)).toEqual(['score'])
    expect(drawn(myApps.tiles)).toEqual([CATALOG, `app ${game}/ [score] p0 r2 c1 2x2`])
  })

  it('matches apps stored with or without their folder\'s slash', async () => {
    const [old, fresh] = ['https://host.example/old-app', 'https://host.example/new-app/']
    memory.set('myAppsLayout', JSON.stringify({ mainnet: { rows: 6, hidden: {}, tiles: [
      { kind: 'catalog', id: 'catalog', p: 0, r: 0, c: 0, w: 4, h: 2 },
      { kind: 'app', id: tileIdForApp(old), appUrl: old, name: 'Old', p: 0, r: 2, c: 0, w: 1, h: 1 },
      { kind: 'app', id: tileIdForApp(fresh), appUrl: fresh, name: 'New', p: 0, r: 3, c: 0, w: 1, h: 1 },
    ] } }))
    memory.set('myAppsLayoutRestored', String(NOW))
    memory.set('miniAppWidgets', JSON.stringify([storedWidget(fresh, 'price', '2x2', ['2x2'], { appUrl: 'https://host.example/new-app', isDefault: true })]))
    memory.set('miniAppWidgetsRestored', String(NOW))
    const { myApps, widgets } = await setup()
    expect(myApps.isKept(`${old}/`)).toBe(true)
    expect(myApps.isKept(`${old}/orders?id=1`)).toBe(true)
    expect(myApps.keep({ url: `${old}/`, name: 'Old' }, 'catalog_tile')).toEqual({ page: 0 })
    expect(trackMyAppKept).not.toHaveBeenCalled()
    const appUrl = appUrlFor(`${old}/orders`, myApps.appTiles.map(tile => tile.appUrl))
    widgets.add(`${old}/`, definition('main', ['2x2']), [], 'mini_app', { appUrl, isDefault: true })
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, `app ${old} [main] p0 r2 c0 2x2`, `app ${fresh} [price] p0 r2 c2 2x2`])
  })

  it('keeps an app the move from Home placed before the catalog loaded, once the catalog lists it', async () => {
    miniApps.popularDApps = []
    memory.set('miniAppWidgets', JSON.stringify([storedWidget('https://late.example/', 'price', 'small', ['small'])]))
    const { myApps } = await setup()
    const placed = [CATALOG, SWAP_SPACE_ICON, 'app https://late.example/ [price] p0 r2 c1 2x2']
    expect(drawn(myApps.tiles)).toEqual(placed)
    miniApps.popularDApps = [{ name: 'Late', url: 'https://late.example' }]
    await flushPromises()
    expect(myApps.isKept('https://late.example/pay')).toBe(true)
    expect(myApps.keep({ url: 'https://late.example', name: 'Late' }, 'catalog_tile')).toEqual({ page: 0 })
    expect(drawn(myApps.tiles)).toEqual(placed)
    expect(myApps.appTiles.map(tile => tile.name)).toEqual(['SwapSpace', 'Late'])
  })
})

describe('undo after later changes', () => {
  it('ends only its own Undo when an earlier toast goes, so a later removal stays undoable', async () => {
    const { myApps, widgets } = await setup()
    const Y = 'https://y.example/'
    widgets.add(X, definition('main'), [], 'mini_app', { appUrl: X, isDefault: true })
    widgets.add(Y, definition('ymain'), [], 'mini_app', { appUrl: Y, isDefault: true })
    await flushPromises()
    const first = myApps.removeTile(tileIdForApp(X))!
    const withoutX = drawn(myApps.tiles)
    expect(withoutX).toContainEqual(expect.stringContaining(`app ${Y} [ymain]`))
    const second = myApps.removeTile(tileIdForApp(Y))!
    expect(second).not.toBe(first)
    myApps.flushHeld(first)
    myApps.undo(first)
    await flushPromises()
    expect(myApps.canUndo).toBe(true)
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON])
    expect(widgets.widgets.map(w => w.widgetId)).toEqual(['ymain'])
    myApps.undo(second)
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual(withoutX)
    const third = myApps.removeTile(tileIdForApp(Y))!
    myApps.flushHeld(second)
    await flushPromises()
    expect(widgets.widgets.map(w => w.widgetId)).toEqual(['ymain'])
    myApps.flushHeld(third)
    await flushPromises()
    expect(myApps.canUndo).toBe(false)
    expect(widgets.widgets).toEqual([])
  })

  it('removes nothing for a tile that is gone, and keeps the last Undo', async () => {
    const { myApps, widgets } = await withMainAndMore()
    const token = myApps.removeTile(tileIdForWidget(`${X}#more`))
    expect(myApps.removeTile(tileIdForApp('https://gone.example/'))).toBeUndefined()
    await flushPromises()
    expect(myApps.canUndo).toBe(true)
    expect(widgets.widgets.map(w => w.widgetId)).toEqual(['main', 'more'])
    myApps.undo(token!)
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, `app ${X} [main] p0 r2 c1 2x2`, 'extra more p0 r4 c0 4x1'])
  })

  it('does nothing for a missing token once no Undo is offered', async () => {
    const { myApps, widgets } = await withMainAndMore()
    const missing = myApps.removeTile('catalog') as number
    expect(() => myApps.undo(missing)).not.toThrow()
    myApps.flushHeld(missing)
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, `app ${X} [main] p0 r2 c1 2x2`, 'extra more p0 r4 c0 4x1'])
    expect(widgets.widgets.map(w => w.widgetId)).toEqual(['main', 'more'])
  })

  it('ends a removal\'s Undo when an app is kept, a tile moved or a tile resized afterwards, so Undo cannot drop them', async () => {
    const { myApps, widgets } = await withMainAndMore()
    const removed = myApps.removeTile(tileIdForWidget(`${X}#more`))!
    myApps.keep({ url: 'https://plain.example/', name: 'Plain' }, 'keep_toast')
    await flushPromises()
    expect(myApps.canUndo).toBe(false)
    expect(widgets.widgets.map(w => w.widgetId)).toEqual(['main'])
    myApps.undo(removed)
    expect(myApps.isKept('https://plain.example/')).toBe(true)
    const unkept = myApps.removeTile(tileIdForApp('https://plain.example/'))!
    expect(myApps.moveTile(tileIdForApp(X), { p: 0, r: 4, c: 0 })).toBe(true)
    expect(myApps.canUndo).toBe(false)
    myApps.undo(unkept)
    await flushPromises()
    expect(myApps.isKept('https://plain.example/')).toBe(false)
    expect(myApps.tiles.find(tile => tile.id === tileIdForApp(X))).toMatchObject({ r: 4, c: 0 })
    const swapRemoved = myApps.removeTile(tileIdForApp(SWAP_SPACE))!
    const items = toGridItems({ rows: 6, tiles: myApps.tiles, hidden: {} }).map(item => item.id === 'catalog' ? { ...item, h: 1 } : item)
    expect(myApps.resizeTile('catalog', { items, item: items.find(item => item.id === 'catalog')!, pageFull: false })).toBeUndefined()
    expect(myApps.canUndo).toBe(false)
    myApps.undo(swapRemoved)
    expect(myApps.isKept(SWAP_SPACE)).toBe(false)
  })

  it('leaves a tile that shows a widget as it is when asked for another widget of its app', async () => {
    const { myApps, widgets } = await withMainAndMore()
    widgets.widgetFiles.set(X, { widgets: [definition('main', ['2x2']), definition('more', ['4x1']), definition('other', ['2x2', '4x1'], { permissions: ['addresses'] })] })
    const before = drawn(myApps.tiles)
    expect(await myApps.setTileShape(tileIdForApp(X), { widget: { scope: X, widgetId: 'other' }, shape: { w: 2, h: 2 } })).toEqual({ done: false })
    expect(await myApps.setTileShape(tileIdForWidget(widgetKey(X, 'more')), { widget: { scope: X, widgetId: 'other' }, shape: { w: 4, h: 1 } })).toEqual({ done: false })
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual(before)
    expect(widgets.widgets.map(w => w.widgetId)).toEqual(['main', 'more'])
    expect(myApps.canUndo).toBe(false)
    expect(confirm).not.toHaveBeenCalled()
  })

  it('brings back the same widget, token and all, when a widget shrunk to an icon is picked again; undo makes it an icon again for good', async () => {
    const { myApps, widgets } = await setup()
    const main = definition('main', ['2x2', '4x1'], { permissions: ['addresses'] })
    widgets.add(X, main, ['addresses'], 'mini_app', { appUrl: X, isDefault: true })
    await flushPromises()
    expect(await widgets.setToken(X, 'main', 'secret')).toBe(true)
    widgets.widgetFiles.set(X, { widgets: [main] })
    const id = tileIdForApp(X)
    myApps.resizeTile(id, shrunkToIcon(myApps.tiles, id))
    await flushPromises()
    vi.clearAllMocks()
    const picked = await myApps.setTileShape(id, { widget: { scope: X, widgetId: 'main' }, shape: { w: 4, h: 1 } })
    expect(picked).toEqual({ done: true, undoToken: expect.any(Number) })
    await flushPromises()
    expect(confirm).not.toHaveBeenCalled()
    expect(trackWidgetAdded).not.toHaveBeenCalled()
    expect(trackWidgetRemoved).not.toHaveBeenCalled()
    expect(widgets.widgets.map(w => [w.widgetId, w.size, w.token])).toEqual([['main', '4x1', 'secret']])
    expect(drawn(myApps.tiles)).toEqual([CATALOG, `app ${X} [main] p0 r2 c0 4x1`, `app ${SWAP_SPACE} p0 r3 c0 1x1`])
    myApps.undo(picked.undoToken!)
    await flushPromises()
    expect(drawn(myApps.tiles)).toEqual([CATALOG, SWAP_SPACE_ICON, `app ${X} p0 r2 c1 1x1`])
    expect(widgets.widgets).toEqual([])
    expect(myApps.canUndo).toBe(false)
  })
})

describe('row limits', () => {
  it('keeps between 4 and 8 rows, so a tall widget is not lost to a short measurement', async () => {
    const { myApps, widgets } = await setup()
    widgets.add(X, definition('tall', ['2x4']), [], 'mini_app', { appUrl: X, isDefault: true })
    await flushPromises()
    myApps.setRows(3)
    await flushPromises()
    expect(myApps.rows).toBe(4)
    expect(widgets.widgets.map(w => w.widgetId)).toEqual(['tall'])
    expect(myApps.tiles.find(tile => tile.id === tileIdForApp(X))).toMatchObject({ w: 2, h: 4 })
    myApps.setRows(12)
    expect(myApps.rows).toBe(8)
  })

  it('has no measured rows until the grid measures some', async () => {
    const { myApps } = await setup()
    expect(myApps.measuredRows).toBeUndefined()
    myApps.setRows(7)
    expect(myApps.measuredRows).toBe(7)
  })

  it('reads a layout stored with fewer than 4 rows as 4', async () => {
    memory.set('myAppsLayout', JSON.stringify({ mainnet: { rows: 2, hidden: {}, tiles: [{ kind: 'catalog', id: 'catalog', p: 0, r: 0, c: 0, w: 4, h: 2 }] } }))
    memory.set('myAppsLayoutRestored', String(NOW))
    const { myApps } = await setup()
    expect(myApps.rows).toBe(4)
    expect(storedLayout().rows).toBe(4)
  })
})

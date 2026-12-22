import type { Component } from 'vue'
import type { WidgetDefinition, WidgetFile } from '@/lib/mini-app-widgets'
import type { GridItem, ResizeResult, Shape } from '@/lib/my-apps-grid'
import type { MyAppsGrab } from '@/lib/my-apps-pager'
import type { StoredLayout, Tile, WidgetRef } from '@/lib/my-apps-reconcile'
import type { WidgetView } from '@/stores/mini-app-widgets'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref, shallowReactive } from 'vue'
import { pageCount, sizeOut } from '@/lib/my-apps-grid'
import { myAppsGrabKey, myAppsPagerPageKey } from '@/lib/my-apps-pager'
import { iconView } from '@/lib/my-apps-reconcile'
import { getGoogleFaviconUrl } from '@/lib/site-metadata'

const { clearToast, confirm, flags, impact, interpolate, launchMiniApp, observed, pendingReads, preferences, setToast, shareMiniApp, showModal } = vi.hoisted(() => ({
  interpolate: (message: string, values: Record<string, unknown> = {}) => message.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key])),
  clearToast: vi.fn(),
  confirm: vi.fn(),
  flags: { refreshBlockedWidgetOrigins: vi.fn() },
  impact: vi.fn(() => Promise.resolve()),
  launchMiniApp: vi.fn(),
  preferences: new Map<string, string>(),
  pendingReads: new Map<string, Promise<void>>(),
  setToast: vi.fn(),
  shareMiniApp: vi.fn(),
  showModal: vi.fn(),
  observed: { callback: undefined as undefined | ((entries: Array<{ contentRect: { width: number, height: number } }>) => void) },
}))
const { currentToast, documentVisibility, isMyAppsVisible, miniApps, myApps, reducedMotion, showAnimations, widgets } = await vi.hoisted(async () => {
  const { reactive, ref } = await import('vue')
  const blockedScopes = reactive(new Set<string>())
  return {
    miniApps: reactive({
      popularDApps: [{ name: 'Listed', url: 'https://listed.example' }],
      featuredDApps: [] as { name: string, url: string, icon: string, featured: boolean }[],
      nonFeaturedDApps: [] as { name: string, url: string, icon: string, featured: boolean }[],
      getMiniAppReportUrl: (url: string) => `${url}report`,
    }),
    currentToast: ref<object | null>(null),
    documentVisibility: ref<'visible' | 'hidden'>('visible'),
    isMyAppsVisible: ref(true),
    showAnimations: ref(false),
    reducedMotion: ref(false),
    myApps: reactive({
      ready: true,
      rows: 6,
      measuredRows: undefined as number | undefined,
      tiles: [] as Tile[],
      pages: 1,
      undoToken: undefined as number | undefined,
      canUndo: false,
      shownTileId: undefined as string | undefined,
      shown: undefined as { page: number, tileId: string } | undefined,
      isKept: (_url: string) => false,
      keep: vi.fn<(app: { url: string, name: string }, source: 'keep_toast' | 'catalog_tile') => { page: number }>(),
      setRows: vi.fn(),
      startTicking: vi.fn(),
      removeTile: vi.fn<(id: string) => number | undefined>(),
      previewMove: vi.fn<(id: string, to: { p: number, r: number, c: number }) => GridItem[] | null>(),
      moveTile: vi.fn<(id: string, to: { p: number, r: number, c: number }) => boolean>(),
      resizeTile: vi.fn<(id: string, result: ResizeResult) => number | undefined>(),
      setTileShape: vi.fn<(id: string, choice: { widget?: WidgetRef, shape: Shape }) => Promise<{ done: boolean, undoToken?: number }>>(),
      addWidgetTile: vi.fn<(appUrl: string, scope: string, definition: WidgetDefinition, shape?: Shape) => Promise<{ added: boolean, refusal?: string }>>(),
      undo: vi.fn(),
      flushHeld: vi.fn(),
      nameFor: (appUrl: string) => `name of ${appUrl}`,
      iconFor: (appUrl: string) => `${appUrl}logo.png`,
    }),
    widgets: reactive({
      active: true,
      views: [] as WidgetView[],
      widgetFiles: new Map<string, WidgetFile>(),
      discover: vi.fn(),
      approveName: vi.fn(),
      revokePermissions: vi.fn(),
      grantPermissions: vi.fn(),
      askablePermissions: vi.fn(() => ['addresses']),
      widgetName: vi.fn(() => 'Swap status'),
      addRefusal: vi.fn<(scope: string) => string | undefined>(),
      blockedScopes,
      isBlocked: (scope: string) => blockedScopes.has(scope),
      previewView: vi.fn<(scope: string, definition: WidgetFile['widgets'][number]) => WidgetView>(),
      isOnHome: vi.fn<(scope: string, widgetId: string) => boolean>(),
      observe: vi.fn(),
      loadPreviewImages: vi.fn(),
      clearPreviewImages: vi.fn(),
    }),
  }
})

vi.mock('pinia', () => ({ storeToRefs: <T>(store: T) => store }))
vi.mock('@vueuse/core', async original => ({
  ...await original<object>(),
  useDocumentVisibility: () => documentVisibility,
  useResizeObserver: (_target: unknown, callback: typeof observed.callback) => {
    observed.callback = callback
  },
}))
vi.mock('motion-v', () => ({
  AnimatePresence: defineComponent({ template: '<slot />' }),
  motion: { div: defineComponent({ template: '<div><slot /></div>' }), span: defineComponent({ template: '<span><slot /></span>' }) },
  useReducedMotion: () => reducedMotion,
}))
vi.mock('@capacitor/haptics', () => ({ Haptics: { impact }, ImpactStyle: { Light: 'LIGHT' } }))
vi.mock('@/stores/my-apps', () => ({ useMyApps: () => myApps }))
const device = vi.hoisted(() => ({ isWeb: true }))
vi.mock('@/composables/useDevice', () => ({ useDevice: () => device }))
const isMiniAppActive = await vi.hoisted(async () => (await import('vue')).ref(false))
vi.mock('@/lib/mini-app-active', () => ({ isMiniAppActive }))
vi.mock('@/stores/mini-app-widgets', () => ({ useMiniAppWidgets: () => widgets }))
vi.mock('@/stores/locks', () => ({ useLocks: () => ({ isMyAppsVisible }) }))
vi.mock('@/stores/feature-flags', () => ({ useFeatureFlags: () => flags }))
vi.mock('@/stores/app', () => ({
  useApp: () => ({ language: 'en', selectedFiat: 'EUR', showAnimations }),
  kvPreferences: () => ({
    getItem: async (key: string) => {
      const value = preferences.get(key) ?? null
      await pendingReads.get(key)
      return value
    },
    setItem: async (key: string, value: string) => { preferences.set(key, value) },
    removeItem: async (key: string) => { preferences.delete(key) },
  }),
}))
vi.mock('@/stores/mini-apps', () => ({
  stripTrailingSlash: (url: string) => url.replace(/\/$/, ''),
  useMiniApps: () => miniApps,
}))
vi.mock('@/stores/competition-mini-apps', () => ({ useCompetitionMiniApps: () => ({ apps: [], isLoading: false, hasLoaded: true, load: vi.fn() }) }))
vi.mock('@/composables/useModal', () => ({ Modal: { MiniApps: 'MiniApps' }, useModal: () => ({ showModal }) }))
vi.mock('@/composables/useToast', () => ({ useToast: () => ({ setToast, clearToast, toast: currentToast }) }))
vi.mock('@/lib/mini-app-launcher', () => ({ launchMiniApp }))
vi.mock('@/lib/mini-app-share', () => ({ shareMiniApp }))
vi.mock('@/lib/mini-app-confirmation', () => ({ requestUserConfirmation: confirm }))
vi.mock('@/i18n/i18n-setup', () => ({ i18n: { t: interpolate } }))

const { default: MyAppsPage } = await import('./MyAppsPage.vue')
const { motion } = await import('motion-v')

enableAutoUnmount(afterEach)

const SWAP_SPACE = 'https://swapspace.nimpay.app/'
const X = 'https://x.example/users/alice/'
const catalog: Tile = { kind: 'catalog', id: 'catalog', p: 0, r: 0, c: 0, w: 4, h: 2 }
const swapSpace: Tile = { kind: 'app', id: `app ${SWAP_SPACE}`, appUrl: SWAP_SPACE, name: 'SwapSpace', p: 0, r: 2, c: 0, w: 1, h: 1 }

function app(appUrl: string, name: string, box: Pick<Tile, 'p' | 'r' | 'c' | 'w' | 'h'>, widgetId?: string): Tile {
  return { kind: 'app', id: `app ${appUrl}`, appUrl, name, ...box, ...(widgetId ? { widget: { scope: appUrl, widgetId } } : {}) }
}

function extra(appUrl: string, widgetId: string, box: Pick<Tile, 'p' | 'r' | 'c' | 'w' | 'h'>): Tile {
  return { kind: 'widget', id: `widget ${appUrl}#${widgetId}`, appUrl, widget: { scope: appUrl, widgetId }, ...box }
}

function view(scope: string, widgetId: string, extra: Partial<WidgetView> = {}): WidgetView {
  return { key: `${scope}#${widgetId}`, scope, widgetId, appName: 'X', appIcon: '', size: '2x2', sizes: ['2x2'], value: { text: 'Hi' }, tone: 'neutral', rows: [], url: `${scope}orders?id=1`, launchTitle: 'x.example/users/alice', analyticsName: 'x.example', ...extra }
}

const tiles = ref<Tile[]>([])
const Portal = defineComponent({ props: { to: { type: String, required: true } }, template: '<div data-testid="portal" :data-to="to"><slot /></div>' })

function render({ index = 0, page = 1, width = 336, height = 630, widget = true as boolean | Component, frame = true as boolean | Component, card = true, grab = shallowReactive<MyAppsGrab>({}), errorHandler = undefined as ((error: unknown) => void) | undefined } = {}) {
  const pagerPage = ref(page)
  const wrapper = mount(MyAppsPage, {
    props: { index },
    global: {
      config: { errorHandler },
      provide: { [myAppsPagerPageKey as symbol]: pagerPage, [myAppsGrabKey as symbol]: grab },
      mocks: { $t: interpolate },
      stubs: { MiniAppWidget: widget, MiniAppActionsSheet: true, MyAppsHoldCard: card, MyAppsHoldFrame: frame, DialogPortal: Portal, teleport: true },
    },
    attachTo: document.body,
  })
  observed.callback?.([{ contentRect: { width, height } }])
  return { wrapper, pagerPage }
}

function cells(wrapper: ReturnType<typeof render>['wrapper']) {
  return Object.fromEntries(wrapper.findAll('[data-testid="my-apps-tile"]').map(cell => [cell.attributes('data-tile'), cell.attributes('style')]))
}

function cell(wrapper: ReturnType<typeof render>['wrapper'], id: string) {
  return wrapper.get(`[data-tile="${id}"]`)
}

function more(wrapper: ReturnType<typeof render>['wrapper'], id: string) {
  return cell(wrapper, id).get('[data-testid="my-apps-more"]')
}

function holdCard(wrapper: ReturnType<typeof render>['wrapper']) {
  return wrapper.findComponent({ name: 'MyAppsHoldCard' })
}

function placeOnScreen(cells: Record<string, { left: number, top: number, width: number, height: number }>) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const box = this.dataset.tile ? cells[this.dataset.tile] : this.tagName === 'SECTION' ? { left: 0, top: 0, width: 390, height: 700 } : this.tagName === 'HEADER' ? { left: 0, top: 24, width: 390, height: 56 } : undefined
    return box ? new DOMRect(box.left, box.top, box.width, box.height) : new DOMRect()
  })
}

function setWindow(innerWidth: number, innerHeight: number) {
  Object.assign(window, { innerWidth, innerHeight })
}

function resizeWindow(innerWidth: number, innerHeight: number, grid: { width: number, height: number }) {
  setWindow(innerWidth, innerHeight)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(grid as DOMRect)
  window.dispatchEvent(new Event('resize'))
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  setWindow(1024, 768)
  device.isWeb = true
  isMiniAppActive.value = false
  observed.callback = undefined
  preferences.clear()
  preferences.set('myAppsTipSeen', 'true')
  pendingReads.clear()
  currentToast.value = null
  documentVisibility.value = 'visible'
  isMyAppsVisible.value = true
  showAnimations.value = false
  reducedMotion.value = false
  tiles.value = [catalog, swapSpace]
  Object.assign(myApps, { ready: true, rows: 6, measuredRows: undefined, undoToken: undefined })
  Object.defineProperty(myApps, 'tiles', { configurable: true, get: () => tiles.value })
  Object.defineProperty(myApps, 'pages', { configurable: true, get: () => pageCount(tiles.value) })
  Object.defineProperty(myApps, 'appTiles', { configurable: true, get: () => tiles.value.filter(tile => tile.kind === 'app').sort((a, b) => a.p - b.p || a.r - b.r || a.c - b.c) })
  Object.assign(myApps, { canUndo: false, shownTileId: undefined })
  Object.defineProperty(myApps, 'shown', { configurable: true, get: () => {
    const tile = tiles.value.find(it => it.id === myApps.shownTileId)
    return tile && { page: tile.p, tileId: tile.id }
  } })
  Object.assign(miniApps, { featuredDApps: [], nonFeaturedDApps: [] })
  Object.assign(widgets, { active: true, views: [] })
  widgets.widgetFiles.clear()
  widgets.blockedScopes.clear()
  widgets.discover.mockImplementation(() => Promise.resolve({ ok: false }))
  widgets.addRefusal.mockReturnValue(undefined)
  widgets.isOnHome.mockReturnValue(false)
  widgets.previewView.mockImplementation((scope, definition) => view(scope, definition.id, { size: definition.sizes[0], sizes: definition.sizes }))
})

describe('myAppsPage', () => {
  it('draws each tile at its cell', async () => {
    tiles.value = [catalog, swapSpace, app('https://b.example/', 'B', { p: 0, r: 2, c: 3, w: 1, h: 1 }), app('https://c.example/', 'C', { p: 1, r: 0, c: 0, w: 1, h: 1 })]
    const { wrapper } = render()
    await nextTick()
    expect(cells(wrapper)).toEqual({
      'catalog': 'left: 5px; top: 5px; width: 326px; height: 200px;',
      [`app ${SWAP_SPACE}`]: 'left: 5px; top: 215px; width: 74px; height: 95px;',
      'app https://b.example/': 'left: 257px; top: 215px; width: 74px; height: 95px;',
    })
    expect(wrapper.find('[data-testid="my-apps-catalog"]').text()).toContain('Mini App Catalog')
    expect(wrapper.findAll('[data-testid="my-apps-app"]').map(tile => [tile.text(), tile.find('img').attributes('src')])).toEqual([['SwapSpace', `${SWAP_SPACE}logo.png`], ['B', 'https://b.example/logo.png']])
  })

  it('reports the rows that fit its measured height, and only heights it can measure', async () => {
    render({ height: 742 })
    expect(myApps.setRows).toHaveBeenCalledExactlyOnceWith(7)
    observed.callback?.([{ contentRect: { width: 0, height: 0 } }])
    expect(myApps.setRows).toHaveBeenCalledOnce()
    observed.callback?.([{ contentRect: { width: 336, height: 412 } }])
    expect(myApps.setRows).toHaveBeenLastCalledWith(4)
  })

  it('skips what it measures while the window is shorter than its full height, as with the keyboard up', async () => {
    setWindow(392, 800)
    const { wrapper } = render()
    await nextTick()
    const drawn = cells(wrapper)
    setWindow(392, 500)
    observed.callback?.([{ contentRect: { width: 336, height: 330 } }])
    resizeWindow(392, 500, { width: 336, height: 330 })
    await nextTick()
    expect(myApps.setRows).toHaveBeenCalledExactlyOnceWith(6)
    expect(cells(wrapper)).toEqual(drawn)
    resizeWindow(392, 800, { width: 336, height: 630 })
    expect(myApps.setRows.mock.calls).toEqual([[6], [6]])
  })

  it('measures again from the window when its full height returns', async () => {
    setWindow(391, 500)
    const { wrapper } = render({ height: 412 })
    expect(myApps.setRows).toHaveBeenLastCalledWith(4)
    resizeWindow(391, 800, { width: 336, height: 630 })
    await nextTick()
    expect(myApps.setRows.mock.calls).toEqual([[4], [6]])
    expect(cells(wrapper)[`app ${SWAP_SPACE}`]).toBe('left: 5px; top: 215px; width: 74px; height: 95px;')
  })

  it('starts its full height over when the window width changes', async () => {
    setWindow(393, 800)
    render()
    setWindow(600, 960)
    observed.callback?.([{ contentRect: { width: 576, height: 790 } }])
    expect(myApps.setRows.mock.calls).toEqual([[6], [7]])
  })

  it('measures again once a full-screen Mini App closes, and draws a page mounted after it, but skips the keyboard', async () => {
    tiles.value = [catalog, swapSpace, app('https://c.example/', 'C', { p: 1, r: 0, c: 0, w: 1, h: 1 })]
    setWindow(411, 845)
    const { wrapper } = render({ width: 388, height: 672 })
    await nextTick()
    expect(cells(wrapper)[swapSpace.id]).toBe('left: 5px; top: 229px; width: 87px; height: 102px;')
    isMiniAppActive.value = true
    resizeWindow(411, 869, { width: 388, height: 696 })
    await nextTick()
    expect(cells(wrapper)[swapSpace.id]).toBe('left: 5px; top: 237px; width: 87px; height: 106px;')
    isMiniAppActive.value = false
    resizeWindow(411, 845, { width: 388, height: 672 })
    await nextTick()
    expect(cells(wrapper)[swapSpace.id]).toBe('left: 5px; top: 229px; width: 87px; height: 102px;')

    const { wrapper: next } = render({ index: 1, width: 388, height: 672 })
    await nextTick()
    expect(cells(next)['app https://c.example/']).toBe('left: 5px; top: 5px; width: 87px; height: 102px;')
    expect(myApps.setRows.mock.calls).toEqual([[6], [6], [6]])

    resizeWindow(411, 500, { width: 388, height: 327 })
    await nextTick()
    expect(cells(wrapper)[swapSpace.id]).toBe('left: 5px; top: 229px; width: 87px; height: 102px;')
    expect(cells(next)['app https://c.example/']).toBe('left: 5px; top: 5px; width: 87px; height: 102px;')
    expect(myApps.setRows).toHaveBeenCalledTimes(3)
  })

  it('takes no rows while a Mini App is open, as its full screen makes the window taller for a while', async () => {
    setWindow(412, 864)
    render({ width: 388, height: 690 })
    isMiniAppActive.value = true
    resizeWindow(412, 888, { width: 388, height: 714 })
    isMiniAppActive.value = false
    resizeWindow(412, 864, { width: 388, height: 690 })
    expect(myApps.setRows.mock.calls).toEqual([[6], [6]])
  })

  it('measures a window a hardware keyboard bar shrinks a little, but takes rows from it only while no input has focus', async () => {
    setWindow(413, 845)
    const { wrapper } = render({ width: 388, height: 600 })
    await nextTick()
    const input = document.body.appendChild(document.createElement('input'))
    try {
      input.focus()
      resizeWindow(413, 797, { width: 388, height: 552 })
      await nextTick()
      expect(cells(wrapper)[swapSpace.id]).toBe('left: 5px; top: 189px; width: 87px; height: 82px;')
      expect(myApps.setRows.mock.calls).toEqual([[6]])
      input.blur()
      resizeWindow(413, 845, { width: 388, height: 600 })
      expect(myApps.setRows.mock.calls).toEqual([[6], [6]])
      resizeWindow(413, 797, { width: 388, height: 552 })
      expect(myApps.setRows.mock.calls).toEqual([[6], [6], [5]])
    }
    finally {
      input.remove()
    }
  })

  it('takes the rows it skipped for a focused input when it is next shown, with no resize in between', async () => {
    setWindow(415, 864)
    const input = document.body.appendChild(document.createElement('input'))
    try {
      input.focus()
      const { pagerPage } = render({ page: 0, width: 388, height: 690 })
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 388, height: 690 } as DOMRect)
      pagerPage.value = 1
      await nextTick()
      expect(myApps.setRows).not.toHaveBeenCalled()
      pagerPage.value = 0
      await nextTick()
      input.blur()
      expect(myApps.setRows).not.toHaveBeenCalled()
      pagerPage.value = 1
      await nextTick()
      expect(myApps.setRows.mock.calls).toEqual([[6]])
    }
    finally {
      input.remove()
    }
  })

  it('takes no rows on being shown again once it has them, as a Mini App that just closed leaves the window taller for a while', async () => {
    setWindow(416, 864)
    render({ width: 388, height: 690 })
    myApps.measuredRows = 6
    isMiniAppActive.value = true
    isMyAppsVisible.value = false
    await nextTick()
    resizeWindow(416, 888, { width: 388, height: 714 })
    isMiniAppActive.value = false
    isMyAppsVisible.value = true
    await nextTick()
    expect(myApps.setRows.mock.calls).toEqual([[6]])
    resizeWindow(416, 864, { width: 388, height: 690 })
    expect(myApps.setRows.mock.calls).toEqual([[6], [6]])
    isMyAppsVisible.value = false
    await nextTick()
    isMyAppsVisible.value = true
    await nextTick()
    expect(myApps.setRows.mock.calls).toEqual([[6], [6]])
  })

  it('takes the rows it skipped only once the window is back from a Mini App that closed on the page, if it closes first', async () => {
    setWindow(417, 864)
    const input = document.body.appendChild(document.createElement('input'))
    try {
      input.focus()
      render({ width: 388, height: 690 })
      isMiniAppActive.value = true
      isMyAppsVisible.value = false
      await nextTick()
      input.blur()
      resizeWindow(417, 888, { width: 388, height: 714 })
      isMiniAppActive.value = false
      isMyAppsVisible.value = true
      await nextTick()
      expect(myApps.setRows).not.toHaveBeenCalled()
      resizeWindow(417, 864, { width: 388, height: 690 })
      expect(myApps.setRows.mock.calls).toEqual([[6]])
    }
    finally {
      input.remove()
    }
  })

  it('takes the rows it skipped once a Mini App that closed on the page has given the window back first', async () => {
    setWindow(418, 864)
    const input = document.body.appendChild(document.createElement('input'))
    try {
      input.focus()
      render({ width: 388, height: 690 })
      isMiniAppActive.value = true
      isMyAppsVisible.value = false
      await nextTick()
      input.blur()
      resizeWindow(418, 888, { width: 388, height: 714 })
      resizeWindow(418, 864, { width: 388, height: 690 })
      isMiniAppActive.value = false
      isMyAppsVisible.value = true
      await nextTick()
      expect(myApps.setRows.mock.calls).toEqual([[6]])
    }
    finally {
      input.remove()
    }
  })

  it('counts a window up to 96 px shorter than the tallest as full height, and no shorter', async () => {
    setWindow(414, 845)
    render({ width: 388, height: 672 })
    resizeWindow(414, 749, { width: 388, height: 576 })
    expect(myApps.setRows.mock.calls).toEqual([[6], [5]])
    resizeWindow(414, 748, { width: 388, height: 575 })
    expect(myApps.setRows.mock.calls).toEqual([[6], [5]])
  })

  it('takes no rows from a landscape window on a phone, and keeps its full-height reference', async () => {
    device.isWeb = false
    setWindow(393, 800)
    render()
    expect(myApps.setRows.mock.calls).toEqual([[6]])
    setWindow(800, 393)
    observed.callback?.([{ contentRect: { width: 776, height: 250 } }])
    resizeWindow(800, 393, { width: 776, height: 250 })
    expect(myApps.setRows.mock.calls).toEqual([[6]])
    resizeWindow(393, 700, { width: 336, height: 530 })
    expect(myApps.setRows.mock.calls).toEqual([[6]])
    resizeWindow(393, 800, { width: 336, height: 630 })
    expect(myApps.setRows.mock.calls).toEqual([[6], [6]])
    resizeWindow(393, 700, { width: 336, height: 530 })
    expect(myApps.setRows.mock.calls).toEqual([[6], [6]])
  })

  it('draws a page that mounts in a landscape window on a phone, without taking rows from it', async () => {
    device.isWeb = false
    setWindow(1280, 800)
    const { wrapper } = render({ width: 1256, height: 742 })
    await nextTick()
    expect(Object.keys(cells(wrapper))).toEqual(['catalog', swapSpace.id, 'add'])
    expect(myApps.setRows).not.toHaveBeenCalled()
  })

  it('measures a wide window on the web', async () => {
    setWindow(1280, 800)
    render({ width: 1256, height: 742 })
    expect(myApps.setRows).toHaveBeenCalledExactlyOnceWith(7)
  })

  it('draws its tiles in reading order, so focus follows the page', async () => {
    const d = app('https://d.example/', 'D', { p: 0, r: 3, c: 0, w: 1, h: 1 })
    const c = app('https://c.example/', 'C', { p: 0, r: 2, c: 2, w: 1, h: 1 })
    tiles.value = [d, c, catalog, swapSpace]
    const { wrapper } = render()
    await nextTick()
    expect(wrapper.findAll('[data-testid="my-apps-tile"]').map(cell => cell.attributes('data-tile'))).toEqual(['catalog', swapSpace.id, c.id, d.id, 'add'])
  })

  it('draws nothing before it is measured or before My Apps is ready', async () => {
    const wrapper = mount(MyAppsPage, { props: { index: 0 }, global: { mocks: { $t: (message: string) => message }, stubs: { MyAppsWhatsNewSheet: true } } })
    expect(wrapper.findAll('[data-testid="my-apps-tile"]')).toHaveLength(0)
    myApps.ready = false
    observed.callback?.([{ contentRect: { width: 336, height: 630 } }])
    await nextTick()
    expect(wrapper.findAll('[data-testid="my-apps-tile"]')).toHaveLength(0)
    myApps.ready = true
    await nextTick()
    expect(wrapper.findAll('[data-testid="my-apps-tile"]')).not.toHaveLength(0)
  })

  it('draws a widget tile with its widget at its shape', async () => {
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main'), extra(X, 'more', { p: 0, r: 4, c: 0, w: 4, h: 1 })]
    widgets.views = [view(X, 'main'), view(X, 'more', { size: '4x1' })]
    const { wrapper } = render()
    await nextTick()
    const cards = wrapper.findAllComponents({ name: 'MiniAppWidget' })
    expect(cards.map(card => [card.props('view').widgetId, card.props('shape'), card.props('rowHeight')])).toEqual([['main', '2x2', 105], ['more', '4x1', 105]])
    expect(cells(wrapper)[`app ${X}`]).toBe('left: 89px; top: 215px; width: 158px; height: 200px;')
    observed.callback?.([{ contentRect: { width: 336, height: 600 } }])
    await nextTick()
    expect(wrapper.findAllComponents({ name: 'MiniAppWidget' }).map(card => card.props('rowHeight'))).toEqual([100, 100])
  })

  it('draws an app tile as its icon, and an extra tile not at all, while their widget cannot be shown', async () => {
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main'), extra(X, 'more', { p: 0, r: 4, c: 0, w: 4, h: 1 })]
    const { wrapper } = render()
    await nextTick()
    expect(wrapper.findAllComponents({ name: 'MiniAppWidget' })).toHaveLength(0)
    expect(cells(wrapper)[`app ${X}`]).toBe('left: 89px; top: 215px; width: 74px; height: 95px;')
    expect(cells(wrapper)[`widget ${X}#more`]).toBeUndefined()
  })

  it('draws widget tiles as icons while widgets are off', async () => {
    const layout: StoredLayout = { rows: 6, hidden: {}, tiles: [catalog, swapSpace, app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main'), extra(X, 'more', { p: 0, r: 4, c: 0, w: 4, h: 1 })] }
    widgets.active = false
    widgets.views = [view(X, 'main'), view(X, 'more', { size: '4x1' })]
    tiles.value = iconView(layout).tiles
    const { wrapper } = render()
    await nextTick()
    expect(wrapper.findAllComponents({ name: 'MiniAppWidget' })).toHaveLength(0)
    expect(wrapper.findAll('[data-testid="my-apps-app"]').map(tile => tile.text())).toEqual(['SwapSpace', 'Alice'])
    expect(cells(wrapper)[`app ${X}`]).toBe('left: 89px; top: 215px; width: 74px; height: 95px;')
    expect(Object.keys(cells(wrapper))).not.toContain(`widget ${X}#more`)
  })

  it('shows Add app after the last app on the last page only', async () => {
    tiles.value = [catalog, swapSpace, app('https://b.example/', 'B', { p: 0, r: 5, c: 3, w: 1, h: 1 }), app('https://c.example/', 'C', { p: 1, r: 0, c: 0, w: 1, h: 1 })]
    const first = render({ index: 0 }).wrapper
    await nextTick()
    expect(cells(first).add).toBeUndefined()
    const last = render({ index: 1, page: 2 }).wrapper
    await nextTick()
    expect(cells(last).add).toBe('left: 89px; top: 5px; width: 74px; height: 95px;')
    expect(last.get('[data-testid="my-apps-add"]').text()).toBe('Add app')

    tiles.value = [catalog, swapSpace, app('https://b.example/', 'B', { p: 0, r: 5, c: 3, w: 1, h: 1 })]
    await nextTick()
    expect(cells(first).add).toBeUndefined()
  })

  it('draws Add app beside a tall widget while widgets are on, and after it while they are off', async () => {
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')]
    widgets.views = [view(X, 'main')]
    const { wrapper } = render()
    await nextTick()
    expect(cells(wrapper).add).toBe('left: 257px; top: 215px; width: 74px; height: 95px;')

    widgets.active = false
    await nextTick()
    expect(cells(wrapper).add).toBe('left: 257px; top: 320px; width: 74px; height: 95px;')
  })

  it('launches a tapped app from My Apps', async () => {
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 0, r: 2, c: 1, w: 1, h: 1 }), app('https://listed.example/', 'Listed', { p: 0, r: 2, c: 2, w: 1, h: 1 })]
    const { wrapper } = render()
    await nextTick()
    const [, alice, listed] = wrapper.findAll('[data-testid="my-apps-app"]')
    await alice!.trigger('click')
    expect(launchMiniApp).toHaveBeenLastCalledWith({ url: X, title: 'Alice', source: 'my_apps', icon: `${X}logo.png`, language: 'en', userFiat: 'EUR', analyticsUrl: 'https://x.example/', analyticsName: 'x.example' })
    await listed!.trigger('click')
    expect(launchMiniApp).toHaveBeenLastCalledWith(expect.objectContaining({ url: 'https://listed.example/', title: 'Listed', source: 'my_apps', analyticsUrl: 'https://listed.example/', analyticsName: 'Listed' }))
  })

  it('opens a widget\'s Mini App at the widget URL from My Apps, telling analytics only its site', async () => {
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')]
    widgets.views = [view(X, 'main', { appIcon: 'icon.png' })]
    const { wrapper } = render()
    await nextTick()
    wrapper.findComponent({ name: 'MiniAppWidget' }).vm.$emit('open', `${X}orders?id=1`)
    expect(launchMiniApp).toHaveBeenCalledExactlyOnceWith({ url: `${X}orders?id=1`, title: 'x.example/users/alice', source: 'my_apps', icon: 'icon.png', language: 'en', userFiat: 'EUR', analyticsUrl: 'https://x.example/', analyticsName: 'x.example' })
  })

  it('opens the Mini Apps sheet from the catalog tile and Add app', async () => {
    const { wrapper } = render()
    await nextTick()
    await wrapper.get('[data-testid="my-apps-catalog"] [data-testid="catalog-open"]').trigger('click')
    await wrapper.get('[data-testid="my-apps-add"]').trigger('click')
    expect(showModal.mock.calls).toEqual([
      ['MiniApps', { analytics: { featureName: 'mini_apps', source: 'my_apps_catalog' } }],
      ['MiniApps', { analytics: { featureName: 'mini_apps', source: 'my_apps_add' } }],
    ])
    expect(launchMiniApp).not.toHaveBeenCalled()
  })

  it('keeps the featured app from the catalog tile without opening the sheet', async () => {
    miniApps.featuredDApps = [{ name: 'Shop', url: 'https://shop.example', icon: 'https://shop.example/logo.png', featured: true }]
    const { wrapper } = render()
    await nextTick()
    await wrapper.get('[data-testid="catalog-add"]').trigger('click')
    expect(myApps.keep).toHaveBeenCalledExactlyOnceWith({ url: 'https://shop.example', name: 'Shop' }, 'catalog_tile')
    expect(showModal).not.toHaveBeenCalled()
    expect(launchMiniApp).not.toHaveBeenCalled()
  })

  it('keeps nothing when a press on ♡ Add releases the held catalog tile', async () => {
    miniApps.featuredDApps = [{ name: 'Shop', url: 'https://shop.example', icon: 'https://shop.example/logo.png', featured: true }]
    const { wrapper } = render()
    await nextTick()
    const press = () => wrapper.get('[data-testid="catalog-add"]').element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
    await more(wrapper, catalog.id).trigger('click')
    expect(holdCard(wrapper).exists()).toBe(true)
    press()
    await nextTick()
    expect(myApps.keep).not.toHaveBeenCalled()
    expect(holdCard(wrapper).exists()).toBe(false)
    press()
    expect(myApps.keep).toHaveBeenCalledExactlyOnceWith({ url: 'https://shop.example', name: 'Shop' }, 'catalog_tile')
    expect(showModal).not.toHaveBeenCalled()
  })

  it('turns the catalog tile\'s featured apps on a mouse swipe without opening the sheet or keeping an app, also from ♡ Add', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300)
    miniApps.featuredDApps = ['Shop', 'Books', 'Cinema'].map(name => ({ name, url: `https://${name.toLowerCase()}.example`, icon: '', featured: true }))
    const { wrapper } = render()
    await nextTick()
    const featured = () => wrapper.findComponent({ name: 'MyAppsCatalogTile' }).props('featured')
    function swipeLeft(target: Element) {
      pointer(target, 'pointerdown', 300, 100)
      pointer(target, 'pointermove', 290, 100)
      pointer(target, 'pointermove', 200, 100)
      pointer(target, 'pointerup', 200, 100)
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
    }

    swipeLeft(wrapper.get('[data-testid="catalog-slides"]').element)
    await nextTick()
    expect(featured()).toBe('https://books.example')
    swipeLeft(wrapper.get('[data-testid="catalog-add"]').element)
    await nextTick()
    expect(featured()).toBe('https://cinema.example')
    expect(showModal).not.toHaveBeenCalled()
    expect(myApps.keep).not.toHaveBeenCalled()
  })

  it('lets the catalog tile turn only while its page is shown and no tile is held', async () => {
    const { wrapper, pagerPage } = render()
    await nextTick()
    const tile = () => wrapper.findComponent({ name: 'MyAppsCatalogTile' })
    expect(tile().props()).toMatchObject({ live: true, rotates: true })
    pagerPage.value = 0
    await nextTick()
    expect(tile().props('rotates')).toBe(false)
    pagerPage.value = 1
    isMyAppsVisible.value = false
    await nextTick()
    expect(tile().props('rotates')).toBe(false)
    isMyAppsVisible.value = true
    await more(wrapper, swapSpace.id).trigger('click')
    expect(tile().props('rotates')).toBe(false)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    expect(tile().props('rotates')).toBe(true)

    tile().vm.$emit('update:featured', 'https://shop.example')
    await nextTick()
    expect(tile().props('featured')).toBe('https://shop.example')
  })

  it('pulses the tile it is asked to show once its page has been shown a moment, and only with animations', async () => {
    const pulse = (wrapper: ReturnType<typeof render>['wrapper'], id: string) => cell(wrapper, id).findComponent(motion.div).vm.$attrs.animate
    showAnimations.value = true
    isMyAppsVisible.value = false
    const other = render({ index: 1, page: 1 })
    const { wrapper } = render()
    myApps.shownTileId = swapSpace.id
    await nextTick()
    expect(pulse(wrapper, swapSpace.id)).toEqual({ scale: 1 })
    expect(myApps.shown).toEqual({ page: 0, tileId: swapSpace.id })

    vi.useFakeTimers()
    try {
      isMyAppsVisible.value = true
      await nextTick()
      expect(myApps.shown).toBeUndefined()
      vi.advanceTimersByTime(799)
      await nextTick()
      expect(pulse(wrapper, swapSpace.id)).toEqual({ scale: 1 })
      vi.advanceTimersByTime(1)
      await nextTick()
      expect(pulse(wrapper, swapSpace.id)).toEqual({ scale: [1, 1.09, 1] })
      expect(cell(wrapper, swapSpace.id).findComponent(motion.div).vm.$attrs.transition).toEqual({ duration: 0.8, repeat: 1, ease: 'easeInOut' })
      vi.advanceTimersByTime(1699)
      await nextTick()
      expect(pulse(wrapper, swapSpace.id)).toEqual({ scale: [1, 1.09, 1] })
      vi.advanceTimersByTime(1)
      await nextTick()
      expect(pulse(wrapper, swapSpace.id)).toEqual({ scale: 1 })

      myApps.shownTileId = swapSpace.id
      await nextTick()
      expect(myApps.shown).toBeUndefined()
      vi.advanceTimersByTime(400)
      isMyAppsVisible.value = false
      await nextTick()
      vi.advanceTimersByTime(2000)
      await nextTick()
      expect(pulse(wrapper, swapSpace.id)).toEqual({ scale: 1 })
      isMyAppsVisible.value = true
      await nextTick()
      vi.advanceTimersByTime(799)
      await nextTick()
      expect(pulse(wrapper, swapSpace.id)).toEqual({ scale: 1 })
      vi.advanceTimersByTime(1)
      await nextTick()
      expect(pulse(wrapper, swapSpace.id)).toEqual({ scale: [1, 1.09, 1] })
      vi.advanceTimersByTime(1700)
      isMyAppsVisible.value = false
      await nextTick()
      isMyAppsVisible.value = true
      await nextTick()
      vi.advanceTimersByTime(2000)
      await nextTick()
      expect(pulse(wrapper, swapSpace.id)).toEqual({ scale: 1 })
    }
    finally {
      vi.useRealTimers()
    }
    other.wrapper.unmount()

    reducedMotion.value = true
    myApps.shownTileId = swapSpace.id
    await nextTick()
    expect(myApps.shown).toBeUndefined()
    expect(pulse(wrapper, swapSpace.id)).toEqual({ scale: 1 })
  })

  it('takes a request pending for one of its tiles when it mounts on screen', async () => {
    const pulse = (wrapper: ReturnType<typeof render>['wrapper'], id: string) => cell(wrapper, id).findComponent(motion.div).vm.$attrs.animate
    showAnimations.value = true
    myApps.shownTileId = swapSpace.id
    vi.useFakeTimers()
    try {
      const { wrapper } = render()
      await nextTick()
      expect(myApps.shown).toBeUndefined()
      vi.advanceTimersByTime(800)
      await nextTick()
      expect(pulse(wrapper, swapSpace.id)).toEqual({ scale: [1, 1.09, 1] })
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('opens the Mini Apps sheet with its search focused from the search button', async () => {
    const { wrapper } = render()
    await wrapper.get('[aria-label="Search Mini Apps"]').trigger('click')
    expect(showModal).toHaveBeenCalledExactlyOnceWith('MiniApps', { componentProps: { focusSearch: true }, analytics: { featureName: 'mini_apps', source: 'my_apps_search' } })
  })

  it('draws the catalog as its icon at 1 x 1 and as a card from 2 wide', async () => {
    tiles.value = [{ ...catalog, w: 1, h: 1 }, swapSpace]
    const { wrapper } = render()
    await nextTick()
    expect(wrapper.get('[data-testid="my-apps-catalog"]').text()).toBe('Catalog')
    expect(cells(wrapper).catalog).toBe('left: 5px; top: 5px; width: 74px; height: 95px;')
    tiles.value = [{ ...catalog, w: 2, h: 1 }, swapSpace]
    await nextTick()
    expect(wrapper.get('[data-testid="my-apps-catalog"]').text()).toBe('CatalogAdd apps')
  })

  it('tells My Apps while the page is shown, and that it shows a widget', async () => {
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 1, r: 0, c: 0, w: 2, h: 2 }, 'main')]
    widgets.views = [view(X, 'main')]
    const { pagerPage } = render({ index: 1, page: 2 })
    expect(myApps.startTicking).toHaveBeenCalledOnce()
    const [isShown, showsWidget] = myApps.startTicking.mock.calls[0]! as [{ value: boolean }, { value: boolean }]
    expect(isShown.value).toBe(true)
    expect(showsWidget.value).toBe(true)
    pagerPage.value = 1
    await nextTick()
    expect(isShown.value).toBe(false)
    pagerPage.value = 2
    isMyAppsVisible.value = false
    await nextTick()
    expect(isShown.value).toBe(false)
    isMyAppsVisible.value = true
    documentVisibility.value = 'hidden'
    await nextTick()
    expect(isShown.value).toBe(false)
    documentVisibility.value = 'visible'
    await nextTick()
    expect(isShown.value).toBe(true)
  })

  it('tells My Apps that an icons-only page shows no widget while it is shown', async () => {
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 1, r: 0, c: 0, w: 2, h: 2 }, 'main')]
    widgets.views = [view(X, 'main'), view(X, 'more', { size: '4x1' })]
    render({ index: 0, page: 1 })
    const [isShown, showsWidget] = myApps.startTicking.mock.calls[0]! as [{ value: boolean }, { value: boolean }]
    expect(isShown.value).toBe(true)
    expect(showsWidget.value).toBe(false)
    tiles.value = [...tiles.value, extra(X, 'more', { p: 0, r: 4, c: 0, w: 4, h: 1 })]
    await nextTick()
    expect(showsWidget.value).toBe(true)
  })

  it('gives every tile but Add a More actions button, shown only on keyboard focus, that opens the card', async () => {
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main'), extra(X, 'more', { p: 0, r: 4, c: 0, w: 4, h: 1 })]
    widgets.views = [view(X, 'main', { widgetName: 'Orders' }), view(X, 'more', { size: '4x1' })]
    const { wrapper } = render()
    await nextTick()
    const buttons = wrapper.findAll('[data-testid="my-apps-more"]')
    expect(buttons.map(button => button.attributes('aria-label'))).toEqual(['More actions for Mini App Catalog', 'More actions for SwapSpace', 'More actions for Orders (X)', 'More actions for X'])
    for (const button of buttons) {
      expect(button.classes()).toEqual(expect.arrayContaining(['opacity-0', 'pointer-events-none', 'focus-visible:opacity-100', 'focus-visible:pointer-events-auto', 'bg-white', 'text-space/60']))
      expect(button.attributes('aria-haspopup')).toBe('dialog')
    }
    expect(cell(wrapper, 'add').find('[data-testid="my-apps-more"]').exists()).toBe(false)
  })

  it('opens the card from the More actions button', async () => {
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')]
    widgets.views = [view(X, 'main')]
    const { wrapper } = render()
    await nextTick()
    placeOnScreen({ [swapSpace.id]: { left: 17, top: 290, width: 74, height: 95 }, [`app ${X}`]: { left: 101, top: 290, width: 158, height: 200 } })
    expect(holdCard(wrapper).exists()).toBe(false)
    await more(wrapper, swapSpace.id).trigger('click')
    expect(holdCard(wrapper).props()).toMatchObject({ tile: swapSpace, anchor: { left: 17, top: 290, right: 91, bottom: 385 }, bounds: { left: 0, top: 24, right: 390, bottom: 700 } })
    expect(more(wrapper, swapSpace.id).attributes('aria-expanded')).toBe('true')
    expect(impact).toHaveBeenCalledOnce()
    await more(wrapper, `app ${X}`).trigger('click')
    expect(holdCard(wrapper).props()).toMatchObject({ tile: tiles.value[2], anchor: { left: 96, top: 285, right: 264, bottom: 495 } })
    expect(more(wrapper, swapSpace.id).attributes('aria-expanded')).toBe('false')
  })

  it('opens the card when a tile is held, and from the context menu, without opening the app', async () => {
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')]
    widgets.views = [view(X, 'main')]
    const { wrapper } = render()
    await nextTick()
    vi.useFakeTimers()
    try {
      const icon = wrapper.get('[data-testid="my-apps-app"]')
      icon.element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
      vi.advanceTimersByTime(420)
      icon.element.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
      icon.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
      await nextTick()
      expect(holdCard(wrapper).props('tile')).toEqual(swapSpace)
      expect(launchMiniApp).not.toHaveBeenCalled()
    }
    finally {
      vi.useRealTimers()
    }
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    wrapper.findComponent({ name: 'MiniAppWidget' }).element.dispatchEvent(menu)
    await nextTick()
    expect(menu.defaultPrevented).toBe(true)
    expect(holdCard(wrapper).props('tile')).toEqual(tiles.value[2])
  })

  it('lifts the held tile inside its own box, with the frame around its logo or its card', async () => {
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')]
    widgets.views = [view(X, 'main')]
    const { wrapper } = render()
    await nextTick()
    expect(wrapper.findComponent({ name: 'MyAppsHoldFrame' }).exists()).toBe(false)
    await more(wrapper, swapSpace.id).trigger('click')
    let frame = wrapper.findComponent({ name: 'MyAppsHoldFrame' })
    expect(frame.props()).toMatchObject({ icon: true, handles: false })
    expect(frame.element.closest('[data-tile]')).toBe(cell(wrapper, swapSpace.id).element)
    expect(frame.element.closest('[data-testid="my-apps-app"]')).not.toBeNull()
    expect(wrapper.findComponent({ name: 'MyAppsAppTile' }).props('lifted')).toBe(true)
    expect(cell(wrapper, swapSpace.id).classes()).toContain('z-10')

    await more(wrapper, `app ${X}`).trigger('click')
    frame = wrapper.findComponent({ name: 'MyAppsHoldFrame' })
    expect(frame.props()).toMatchObject({ icon: false, handles: true })
    expect(frame.element.parentElement).toBe(cell(wrapper, `app ${X}`).element)
    expect(frame.classes()).toEqual(expect.arrayContaining(['absolute', '-inset-[5px]']))
    expect(wrapper.findComponent({ name: 'MiniAppWidget' }).props('lifted')).toBe(true)
    expect(wrapper.findComponent({ name: 'MyAppsAppTile' }).props('lifted')).toBe(false)
    expect(cell(wrapper, swapSpace.id).classes()).not.toContain('z-10')

    await more(wrapper, 'catalog').trigger('click')
    expect(wrapper.findComponent({ name: 'MyAppsHoldFrame' }).props()).toMatchObject({ icon: false, handles: true })
    expect(wrapper.findComponent({ name: 'MyAppsCatalogTile' }).props('lifted')).toBe(true)
  })

  it('closes the card when the page turns, when its tile goes away, or after any of its actions', async () => {
    tiles.value = [catalog, swapSpace, app('https://b.example/', 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })]
    const { wrapper, pagerPage } = render()
    await nextTick()
    await more(wrapper, swapSpace.id).trigger('click')
    pagerPage.value = 0
    await nextTick()
    expect(holdCard(wrapper).exists()).toBe(false)

    pagerPage.value = 1
    await more(wrapper, swapSpace.id).trigger('click')
    tiles.value = [catalog, app('https://b.example/', 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })]
    await nextTick()
    await nextTick()
    expect(holdCard(wrapper).exists()).toBe(false)

    for (const action of ['share', 'widgets', 'info', 'remove'] as const) {
      await more(wrapper, 'app https://b.example/').trigger('click')
      holdCard(wrapper).vm.$emit(action)
      await nextTick()
      expect(holdCard(wrapper).exists()).toBe(false)
    }
  })

  it('closes the card when My Apps is hidden, or when the held tile changes shape, but not when its widget only updates', async () => {
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')]
    widgets.views = [view(X, 'main')]
    const { wrapper } = render()
    await nextTick()
    await more(wrapper, swapSpace.id).trigger('click')
    isMyAppsVisible.value = false
    await nextTick()
    expect(holdCard(wrapper).exists()).toBe(false)
    isMyAppsVisible.value = true

    await more(wrapper, `app ${X}`).trigger('click')
    widgets.views = [view(X, 'main', { value: { text: 'Bye' } })]
    await nextTick()
    await nextTick()
    expect(holdCard(wrapper).exists()).toBe(true)
    tiles.value = [catalog, swapSpace, { ...tiles.value[2]!, w: 4 }]
    widgets.views = [view(X, 'main', { size: '4x2' })]
    await nextTick()
    await nextTick()
    expect(holdCard(wrapper).exists()).toBe(false)

    await more(wrapper, `app ${X}`).trigger('click')
    widgets.views = []
    await nextTick()
    await nextTick()
    expect(holdCard(wrapper).exists()).toBe(false)
    expect(wrapper.find(`[data-tile="app ${X}"]`).exists()).toBe(true)
  })

  it('opens nothing when the finger lifts from a held widget, then opens it on a later tap', async () => {
    const Widget = defineComponent({
      name: 'MiniAppWidget',
      props: ['view', 'shape', 'rowHeight', 'lifted'],
      emits: ['open'],
      template: '<button data-testid="widget-open" @click="$emit(\'open\', view.url)" />',
    })
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')]
    widgets.views = [view(X, 'main')]
    const { wrapper } = render({ widget: Widget })
    await nextTick()
    const card = wrapper.get('[data-testid="widget-open"]').element
    const lift = () => {
      card.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
      card.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
    }
    vi.useFakeTimers()
    try {
      card.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
      vi.advanceTimersByTime(420)
      lift()
      await nextTick()
      expect(holdCard(wrapper).exists()).toBe(true)
      card.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
      lift()
      await nextTick()
      expect(holdCard(wrapper).exists()).toBe(false)
      expect(launchMiniApp).not.toHaveBeenCalled()
      card.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
      lift()
      expect(launchMiniApp).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ url: `${X}orders?id=1` }))
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('finds out whether a held app has widgets, once, and only while widgets are on', async () => {
    const B = 'https://b.example/'
    const file: WidgetFile = { widgets: [] }
    const scoped: WidgetFile = { widgets: [{ id: 'price' } as WidgetFile['widgets'][number]] }
    tiles.value = [catalog, swapSpace, app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 }), app(X, 'Alice', { p: 0, r: 2, c: 2, w: 2, h: 2 }, 'main')]
    widgets.views = [view(X, 'main')]
    widgets.widgetFiles.set(X, file)
    const answers = new Map<string, () => void>()
    widgets.discover.mockImplementation((url: string) => new Promise((resolve) => {
      answers.set(url, () => {
        widgets.widgetFiles.set(`${url}shop/`, scoped)
        resolve({ ok: true, value: { scope: `${url}shop/`, file: scoped } })
      })
    }))
    const { wrapper } = render()
    await nextTick()

    await more(wrapper, `app ${B}`).trigger('click')
    expect(widgets.discover).toHaveBeenCalledExactlyOnceWith(B)
    expect(holdCard(wrapper).props('widgetFile')).toBeUndefined()
    expect(wrapper.findComponent({ name: 'MyAppsHoldFrame' }).props('handles')).toBe(false)
    answers.get(B)!()
    await flushPromises()
    expect(holdCard(wrapper).props('widgetFile')).toEqual(scoped)
    expect(wrapper.findComponent({ name: 'MyAppsHoldFrame' }).props('handles')).toBe(true)

    await more(wrapper, swapSpace.id).trigger('click')
    await more(wrapper, `app ${B}`).trigger('click')
    expect(holdCard(wrapper).props('widgetFile')).toEqual(scoped)
    await more(wrapper, `app ${X}`).trigger('click')
    expect(holdCard(wrapper).props('widgetFile')).toEqual(file)
    await more(wrapper, 'catalog').trigger('click')
    expect(widgets.discover.mock.calls).toEqual([[B], [SWAP_SPACE]])

    widgets.discover.mockClear()
    widgets.widgetFiles.clear()
    widgets.active = false
    await more(wrapper, swapSpace.id).trigger('click')
    await more(wrapper, `app ${B}`).trigger('click')
    expect(widgets.discover).not.toHaveBeenCalled()
    expect(wrapper.findComponent({ name: 'MyAppsHoldFrame' }).props('handles')).toBe(false)
  })

  it('finds the widgets of a held tile in the folder of the widget it shows', async () => {
    const shop = `${X}shop/`
    const file: WidgetFile = { widgets: [{ id: 'main' } as WidgetFile['widgets'][number]] }
    tiles.value = [catalog, swapSpace, { kind: 'app', id: `app ${X}`, appUrl: X, name: 'Alice', p: 0, r: 2, c: 1, w: 2, h: 2, widget: { scope: shop, widgetId: 'main' } }]
    widgets.views = [view(shop, 'main')]
    widgets.discover.mockImplementation((url: string) => {
      if (url !== shop)
        return Promise.resolve({ ok: false })
      widgets.widgetFiles.set(shop, file)
      return Promise.resolve({ ok: true, value: { scope: shop, file } })
    })
    const { wrapper } = render()
    await nextTick()
    await more(wrapper, `app ${X}`).trigger('click')
    await flushPromises()
    expect(widgets.discover).toHaveBeenCalledExactlyOnceWith(shop)
    expect(holdCard(wrapper).props('widgetFile')).toEqual(file)
  })

  it('offers neither widgets nor handles for a held app whose site is blocked, though its file was read', async () => {
    const B = 'https://b.example/'
    const scoped: WidgetFile = { widgets: [{ id: 'price', sizes: ['2x2'] } as WidgetFile['widgets'][number]] }
    tiles.value = [catalog, swapSpace, app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })]
    widgets.discover.mockImplementation(() => {
      widgets.widgetFiles.set(B, scoped)
      return Promise.resolve({ ok: true, value: { scope: B, file: scoped } })
    })
    const { wrapper } = render()
    await nextTick()
    await more(wrapper, `app ${B}`).trigger('click')
    await flushPromises()
    expect(holdCard(wrapper).props('widgetFile')).toEqual(scoped)
    expect(wrapper.findComponent({ name: 'MyAppsHoldFrame' }).props('handles')).toBe(true)
    widgets.blockedScopes.add(B)
    await nextTick()
    expect(holdCard(wrapper).props('widgetFile')).toBeUndefined()
    expect(wrapper.findComponent({ name: 'MyAppsHoldFrame' }).props('handles')).toBe(false)
  })

  it('ignores an answer about widgets that comes after its app was let go', async () => {
    const B = 'https://b.example/'
    const scoped: WidgetFile = { widgets: [{ id: 'price' } as WidgetFile['widgets'][number]] }
    const answers = new Map<string, () => void>()
    widgets.discover.mockImplementation((url: string) => new Promise((resolve) => {
      answers.set(url, () => {
        widgets.widgetFiles.set(url, scoped)
        resolve({ ok: true, value: { scope: url, file: scoped } })
      })
    }))
    tiles.value = [catalog, swapSpace, app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })]
    const { wrapper } = render()
    await nextTick()
    await more(wrapper, `app ${B}`).trigger('click')
    await more(wrapper, swapSpace.id).trigger('click')
    answers.get(B)!()
    await flushPromises()
    expect(holdCard(wrapper).props('tile')).toEqual(swapSpace)
    expect(holdCard(wrapper).props('widgetFile')).toBeUndefined()
    await more(wrapper, `app ${B}`).trigger('click')
    expect(holdCard(wrapper).props('widgetFile')).toEqual(scoped)
    expect(widgets.discover).toHaveBeenCalledTimes(2)
  })

  it('ignores a second tap on Remove while the card fades out', async () => {
    const { wrapper } = render()
    await nextTick()
    myApps.removeTile.mockReturnValueOnce(7)
    await more(wrapper, swapSpace.id).trigger('click')
    const onRemove = holdCard(wrapper).vm.$.vnode.props!.onRemove as () => void
    onRemove()
    await nextTick()
    expect(holdCard(wrapper).exists()).toBe(false)
    expect(() => onRemove()).not.toThrow()
    expect(myApps.removeTile).toHaveBeenCalledOnce()
  })

  it('removes a held app and brings it back with Undo', async () => {
    const { wrapper } = render()
    await nextTick()
    myApps.removeTile.mockReturnValueOnce(7)
    await more(wrapper, swapSpace.id).trigger('click')
    holdCard(wrapper).vm.$emit('remove')
    await nextTick()
    expect(myApps.removeTile).toHaveBeenCalledExactlyOnceWith(swapSpace.id)
    expect(holdCard(wrapper).exists()).toBe(false)
    expect(setToast).toHaveBeenCalledExactlyOnceWith({
      message: 'SwapSpace removed',
      subtitle: 'You can add it again from the catalog',
      duration: 4000,
      position: 'bottom',
      positionAnchor: 'my-apps-dots',
      htmlAttributes: { 'data-hold-ui': '' },
      action: { label: 'Undo', run: expect.any(Function) },
      onDidDismiss: expect.any(Function),
    })
    const [{ action, onDidDismiss }] = setToast.mock.calls[0]! as [Required<Toast>]
    action.run()
    expect(myApps.undo).toHaveBeenCalledExactlyOnceWith(7)
    onDidDismiss()
    expect(myApps.flushHeld).toHaveBeenCalledExactlyOnceWith(7)
  })

  it('keeps each removal\'s token with its own toast, and shows none when nothing was removed', async () => {
    tiles.value = [catalog, swapSpace, app('https://b.example/', 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 }), app('https://c.example/', 'C', { p: 0, r: 2, c: 2, w: 1, h: 1 })]
    const { wrapper } = render()
    await nextTick()
    myApps.removeTile.mockReturnValueOnce(1).mockReturnValueOnce(2).mockReturnValueOnce(undefined)
    for (const id of ['app https://b.example/', 'app https://c.example/', swapSpace.id]) {
      await more(wrapper, id).trigger('click')
      holdCard(wrapper).vm.$emit('remove')
    }
    expect(setToast.mock.calls.map(([toast]) => toast.message)).toEqual(['B removed', 'C removed'])
    const [first, second] = setToast.mock.calls.map(([toast]) => toast as Required<Toast>)
    first!.onDidDismiss()
    expect(myApps.flushHeld).toHaveBeenCalledExactlyOnceWith(1)
    second!.action.run()
    expect(myApps.undo).toHaveBeenCalledExactlyOnceWith(2)
  })

  it('closes its toast once Undo is no longer offered', async () => {
    const { wrapper } = render()
    await nextTick()
    myApps.removeTile.mockReturnValueOnce(3)
    myApps.canUndo = true
    await more(wrapper, swapSpace.id).trigger('click')
    holdCard(wrapper).vm.$emit('remove')
    await nextTick()
    clearToast.mockClear()
    myApps.canUndo = false
    await nextTick()
    expect(clearToast).toHaveBeenCalledExactlyOnceWith('SwapSpace removed')
    ;(setToast.mock.calls[0]![0] as Required<Toast>).onDidDismiss()
    myApps.canUndo = true
    await nextTick()
    myApps.canUndo = false
    await nextTick()
    expect(clearToast).toHaveBeenCalledOnce()
  })

  it('gives a second removal with the same name its own Undo toast', async () => {
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main'), extra(X, 'more', { p: 0, r: 4, c: 0, w: 4, h: 1 }), extra(X, 'other', { p: 0, r: 5, c: 0, w: 4, h: 1 })]
    widgets.views = [view(X, 'main'), view(X, 'more', { size: '4x1' }), view(X, 'other', { size: '4x1' })]
    const { wrapper } = render()
    await nextTick()
    myApps.removeTile.mockReturnValueOnce(1).mockReturnValueOnce(2)
    myApps.canUndo = true
    for (const id of [`widget ${X}#more`, `widget ${X}#other`]) {
      await more(wrapper, id).trigger('click')
      holdCard(wrapper).vm.$emit('remove')
    }
    const message = `name of ${X} removed`
    expect(setToast.mock.calls.map(([toast]) => toast.message)).toEqual([message, message])
    expect(clearToast).toHaveBeenLastCalledWith(message)
    expect(clearToast.mock.invocationCallOrder.at(-1)).toBeLessThan(setToast.mock.invocationCallOrder[1]!)
    const [first, second] = setToast.mock.calls.map(([toast]) => toast as Required<Toast>)
    second!.action.run()
    expect(myApps.undo).toHaveBeenCalledExactlyOnceWith(2)
    first!.onDidDismiss()
    clearToast.mockClear()
    myApps.canUndo = false
    await nextTick()
    expect(clearToast).toHaveBeenCalledExactlyOnceWith(message)
  })

  it('removes an extra widget tile under the widget\'s name', async () => {
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main'), extra(X, 'more', { p: 0, r: 4, c: 0, w: 4, h: 1 })]
    widgets.views = [view(X, 'main'), view(X, 'more', { size: '4x1', widgetName: 'Balance' })]
    const { wrapper } = render()
    await nextTick()
    myApps.removeTile.mockReturnValueOnce(4)
    await more(wrapper, `widget ${X}#more`).trigger('click')
    holdCard(wrapper).vm.$emit('remove')
    expect(myApps.removeTile).toHaveBeenCalledExactlyOnceWith(`widget ${X}#more`)
    expect(setToast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: 'Balance removed', subtitle: undefined }))
  })

  it('shares the held app with the actions sheet\'s share', async () => {
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')]
    widgets.views = [view(X, 'main')]
    const { wrapper } = render()
    await nextTick()
    for (const id of [swapSpace.id, `app ${X}`]) {
      await more(wrapper, id).trigger('click')
      holdCard(wrapper).vm.$emit('share')
    }
    expect(shareMiniApp.mock.calls).toEqual([[{ name: 'SwapSpace', url: SWAP_SPACE }], [{ name: 'Alice', url: X }]])
  })

  it('opens the catalog from the catalog\'s card', async () => {
    const { wrapper } = render()
    await nextTick()
    for (const action of ['open', 'info'] as const) {
      await more(wrapper, 'catalog').trigger('click')
      holdCard(wrapper).vm.$emit(action)
    }
    expect(showModal.mock.calls).toEqual([
      ['MiniApps', { analytics: { featureName: 'mini_apps', source: 'my_apps_catalog' } }],
      ['MiniApps', { analytics: { featureName: 'mini_apps', source: 'my_apps_catalog' } }],
    ])
  })

  it('opens a widget\'s actions from ⓘ on its card and acts on what waits for the user', async () => {
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')]
    widgets.views = [view(X, 'main', { widgetName: 'Orders', appAddress: 'x.example', pendingAppName: 'Alice Shop', sharesAddresses: true, pendingPermissions: true })]
    const { wrapper } = render()
    await nextTick()
    await more(wrapper, `app ${X}`).trigger('click')
    holdCard(wrapper).vm.$emit('info')
    await nextTick()
    const sheet = wrapper.findComponent({ name: 'MiniAppActionsSheet' })
    expect(sheet.props('open')).toBe(true)
    expect(sheet.props('context')).toEqual({ app: { name: 'X', url: X, icon: '' }, address: 'x.example', shareable: true, reportUrl: `${X}report`, removable: false, widget: { name: 'Orders' }, newName: 'Alice Shop', sharesAddresses: true, newPermissions: true, stoppedPermissions: undefined })
    sheet.vm.$emit('useNewName')
    sheet.vm.$emit('stopSharing')
    expect(widgets.approveName).toHaveBeenCalledExactlyOnceWith(X, 'Alice Shop')
    expect(widgets.revokePermissions).toHaveBeenCalledExactlyOnceWith(X, 'main')
    confirm.mockResolvedValueOnce(true)
    sheet.vm.$emit('usePermissions')
    await flushPromises()
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ type: 'widgetPermissions', url: X, widgetName: 'Swap status' }))
    expect(widgets.grantPermissions).toHaveBeenCalledExactlyOnceWith(X, 'main', ['addresses'])
  })

  it('opens the actions of an app shown as its icon from ⓘ', async () => {
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')]
    const { wrapper } = render()
    await nextTick()
    for (const id of [swapSpace.id, `app ${X}`]) {
      await more(wrapper, id).trigger('click')
      holdCard(wrapper).vm.$emit('info')
      await nextTick()
    }
    const sheet = wrapper.findComponent({ name: 'MiniAppActionsSheet' })
    expect(sheet.props('context')).toEqual({ app: { name: 'Alice', url: X, icon: `${X}logo.png` }, reportUrl: `${X}report`, removable: false })
  })

  it('acts on what waits for the user from the card', async () => {
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main'), extra(X, 'more', { p: 0, r: 4, c: 0, w: 4, h: 1 })]
    const balance = view(X, 'more', { size: '4x1', widgetName: 'Balance', pendingPermissions: true, pendingAppName: 'Alice Shop' })
    widgets.views = [view(X, 'main'), balance]
    const { wrapper } = render()
    await nextTick()
    await more(wrapper, `app ${X}`).trigger('click')
    holdCard(wrapper).vm.$emit('useNewName', balance)
    expect(widgets.approveName).toHaveBeenCalledExactlyOnceWith(X, 'Alice Shop')
    await nextTick()
    expect(holdCard(wrapper).exists()).toBe(false)
    await more(wrapper, `app ${X}`).trigger('click')
    confirm.mockResolvedValueOnce(true)
    holdCard(wrapper).vm.$emit('usePermissions', balance)
    await flushPromises()
    expect(widgets.askablePermissions).toHaveBeenCalledExactlyOnceWith(X, 'more')
    expect(widgets.grantPermissions).toHaveBeenCalledExactlyOnceWith(X, 'more', ['addresses'])
  })

  it('grants nothing when the user declines the permissions', async () => {
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')]
    widgets.views = [view(X, 'main', { pendingPermissions: true })]
    const { wrapper } = render()
    await nextTick()
    await more(wrapper, `app ${X}`).trigger('click')
    holdCard(wrapper).vm.$emit('info')
    confirm.mockResolvedValueOnce(false)
    wrapper.findComponent({ name: 'MiniAppActionsSheet' }).vm.$emit('usePermissions')
    await flushPromises()
    expect(confirm).toHaveBeenCalledOnce()
    expect(widgets.grantPermissions).not.toHaveBeenCalled()
  })

  it('opens the actions of the widget whose card was used', async () => {
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main'), extra(X, 'more', { p: 0, r: 4, c: 0, w: 4, h: 1 })]
    widgets.views = [view(X, 'main', { widgetName: 'Orders' }), view(X, 'more', { size: '4x1', widgetName: 'Balance', pendingPermissions: true })]
    const { wrapper } = render()
    await nextTick()
    await more(wrapper, `widget ${X}#more`).trigger('click')
    holdCard(wrapper).vm.$emit('info')
    await nextTick()
    const sheet = wrapper.findComponent({ name: 'MiniAppActionsSheet' })
    expect(sheet.props('context')).toEqual(expect.objectContaining({ widget: { name: 'Balance' }, newPermissions: true }))
    sheet.vm.$emit('stopSharing')
    expect(widgets.revokePermissions).toHaveBeenCalledExactlyOnceWith(X, 'more')
    confirm.mockResolvedValueOnce(true)
    sheet.vm.$emit('usePermissions')
    await flushPromises()
    expect(widgets.askablePermissions).toHaveBeenCalledExactlyOnceWith(X, 'more')
    expect(widgets.grantPermissions).toHaveBeenCalledExactlyOnceWith(X, 'more', ['addresses'])
  })
})

const GRID = { left: 12, top: 80, width: 336, height: 630 }

function layOut() {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.dataset.tile !== undefined)
      return new DOMRect(GRID.left + Number.parseFloat(this.style.left), GRID.top + Number.parseFloat(this.style.top), Number.parseFloat(this.style.width), Number.parseFloat(this.style.height))
    if (this.dataset.testid === 'my-apps-grid')
      return new DOMRect(GRID.left, GRID.top, GRID.width, GRID.height)
    if (this.tagName === 'HEADER')
      return new DOMRect(0, 24, 390, 56)
    return this.tagName === 'SECTION' ? new DOMRect(0, 0, 390, 740) : new DOMRect()
  })
}

function pointer(target: Element, type: string, x: number, y: number) {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }))
}

describe('the first-visit tip', () => {
  const TIP = { message: 'Press and hold an app', subtitle: 'Tap Widgets for a live widget, or drag a corner', duration: 7000, position: 'bottom', positionAnchor: 'my-apps-dots', htmlAttributes: { 'data-hold-ui': '' }, action: { label: 'Got it', run: expect.any(Function) } }

  async function visit(options: Parameters<typeof render>[0] = {}) {
    const visit = render(options)
    await flushPromises()
    return visit
  }

  beforeEach(() => {
    preferences.clear()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows the first-visit tip once to someone new with widgets on, and neither the tip nor What\'s new with widgets off', async () => {
    const first = await visit()
    vi.advanceTimersByTime(699)
    expect(setToast).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(setToast).toHaveBeenCalledExactlyOnceWith(TIP)
    await flushPromises()
    expect(preferences.get('myAppsTipSeen')).toBe('true')
    first.wrapper.unmount()

    const again = await visit()
    vi.advanceTimersByTime(5000)
    expect(setToast).toHaveBeenCalledOnce()
    again.wrapper.unmount()

    preferences.clear()
    setToast.mockClear()
    widgets.active = false
    const off = await visit()
    vi.advanceTimersByTime(5000)
    await nextTick()
    expect(setToast).not.toHaveBeenCalled()
    expect(off.wrapper.find('[data-testid="whats-new-sheet"]').exists()).toBe(false)
    expect(preferences.has('myAppsTipSeen')).toBe(false)
  })

  it('shows the tip only on the first page, and only while it is shown', async () => {
    isMyAppsVisible.value = false
    const second = await visit({ index: 1, page: 2 })
    const first = await visit()
    vi.advanceTimersByTime(5000)
    expect(setToast).not.toHaveBeenCalled()
    isMyAppsVisible.value = true
    await nextTick()
    vi.advanceTimersByTime(700)
    expect(setToast).toHaveBeenCalledOnce()
    second.wrapper.unmount()
    first.wrapper.unmount()
  })

  it('does not replace a toast that is up, and tries again on the next visit', async () => {
    currentToast.value = {}
    const first = await visit()
    vi.advanceTimersByTime(5000)
    expect(setToast).not.toHaveBeenCalled()
    expect(preferences.has('myAppsTipSeen')).toBe(false)
    first.wrapper.unmount()

    currentToast.value = null
    await visit()
    vi.advanceTimersByTime(700)
    expect(setToast).toHaveBeenCalledExactlyOnceWith(TIP)
  })

  it('shows the tip once a toast that was up when it was due goes away', async () => {
    currentToast.value = {}
    await visit()
    vi.advanceTimersByTime(5000)
    expect(setToast).not.toHaveBeenCalled()
    currentToast.value = null
    await nextTick()
    vi.advanceTimersByTime(699)
    expect(setToast).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(setToast).toHaveBeenCalledExactlyOnceWith(TIP)
  })

  it('waits again for a toast that comes up before the tip is due', async () => {
    await visit()
    vi.advanceTimersByTime(300)
    currentToast.value = {}
    await nextTick()
    vi.advanceTimersByTime(5000)
    expect(setToast).not.toHaveBeenCalled()
    currentToast.value = null
    await nextTick()
    vi.advanceTimersByTime(700)
    expect(setToast).toHaveBeenCalledExactlyOnceWith(TIP)
  })

  it('waits while a tile is held', async () => {
    const { wrapper } = await visit()
    const icon = wrapper.get('[data-testid="my-apps-app"]')
    icon.element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    vi.advanceTimersByTime(420)
    await nextTick()
    vi.advanceTimersByTime(5000)
    expect(setToast).not.toHaveBeenCalled()
    icon.element.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
    icon.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
    holdCard(wrapper).vm.$emit('open')
    await nextTick()
    vi.advanceTimersByTime(700)
    expect(setToast).toHaveBeenCalledExactlyOnceWith(TIP)
  })

  describe('what\'s new instead, for someone who used My Apps before widgets', () => {
    const REMINDER = { duration: 6000, position: 'bottom', positionAnchor: 'my-apps-dots', htmlAttributes: { 'data-hold-ui': '' }, action: { label: 'Got it', run: expect.any(Function) } }
    const LATER = { message: 'Any time: press and hold an app', subtitle: 'Then tap Widgets, or drag a corner', ...REMINDER }
    const NONE = { message: 'No widgets found yet', subtitle: 'Press and hold an app any time to check', type: 'warning', ...REMINDER }
    const B = 'https://b.example/'
    const C = 'https://c.example/'
    const icons = [swapSpace, app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 }), app(C, 'C', { p: 0, r: 2, c: 2, w: 1, h: 1 })]
    const priced: WidgetFile = { widgets: [{ id: 'price', name: 'Price', sizes: ['2x2'], content: { value: { text: 'price' }, tone: 'neutral', rows: [] }, translations: {} }] }

    const isOpen = (wrapper: ReturnType<typeof render>['wrapper']) => wrapper.find('[data-testid="whats-new-sheet"]').exists()
    const whatsNew = (wrapper: ReturnType<typeof render>['wrapper']) => wrapper.findComponent({ name: 'MyAppsWhatsNewSheet' })
    const tryIt = (wrapper: ReturnType<typeof render>['wrapper']) => wrapper.get('[data-testid="whats-new-try"]').trigger('click')
    const lit = (wrapper: ReturnType<typeof render>['wrapper']) => holdCard(wrapper).findAll('[data-testid="hold-card-action"]').filter(action => action.attributes('data-pulse') !== undefined).map(action => action.text())

    async function openWhatsNew(options: Parameters<typeof render>[0] = {}) {
      preferences.set('myAppsUsedWithoutWidgets', 'true')
      const visited = await visit(options)
      vi.advanceTimersByTime(700)
      await nextTick()
      expect(isOpen(visited.wrapper)).toBe(true)
      return visited
    }

    function lookUpLater() {
      const answers = new Map<string, (found: unknown) => void>()
      widgets.discover.mockImplementation((url: string) => new Promise(resolve => answers.set(url, resolve)))
      return answers
    }

    function withWidget(url: string) {
      widgets.widgetFiles.set(`${url}shop/`, priced)
      return { ok: true, value: { scope: `${url}shop/`, file: priced } }
    }

    it('notes a visit to the first page with widgets off, and shows neither', async () => {
      widgets.active = false
      await visit({ index: 1, page: 2 })
      const first = await visit({ page: 2 })
      await flushPromises()
      expect(preferences.get('myAppsUsedWithoutWidgets')).toBe('false')
      first.pagerPage.value = 1
      await flushPromises()
      expect(preferences.get('myAppsUsedWithoutWidgets')).toBe('true')
      vi.advanceTimersByTime(5000)
      await nextTick()
      expect(isOpen(first.wrapper)).toBe(false)
      expect(setToast).not.toHaveBeenCalled()
    })

    it('opens once widgets are switched on in a page first shown with them off', async () => {
      widgets.active = false
      const { wrapper } = await visit()
      vi.advanceTimersByTime(5000)
      await nextTick()
      expect(isOpen(wrapper)).toBe(false)
      widgets.active = true
      await nextTick()
      vi.advanceTimersByTime(699)
      await nextTick()
      expect(isOpen(wrapper)).toBe(false)
      vi.advanceTimersByTime(1)
      await nextTick()
      expect(isOpen(wrapper)).toBe(true)
      expect(setToast).not.toHaveBeenCalled()
    })

    it('stores at set-up that someone new did not use My Apps before', async () => {
      await visit()
      expect(preferences.get('myAppsUsedWithoutWidgets')).toBe('false')
      vi.advanceTimersByTime(700)
      expect(setToast).toHaveBeenCalledExactlyOnceWith(TIP)
    })

    it('gives the tip, not What\'s new, to someone new whose first visit ended before the tip, once Home has noted that visit', async () => {
      const first = await visit()
      vi.advanceTimersByTime(300)
      first.wrapper.unmount()
      preferences.set('myAppsVisited', 'true')

      const { wrapper } = await visit()
      vi.advanceTimersByTime(700)
      await nextTick()
      expect(setToast).toHaveBeenCalledExactlyOnceWith(TIP)
      expect(isOpen(wrapper)).toBe(false)
      expect(preferences.get('myAppsUsedWithoutWidgets')).toBe('false')
    })

    it('counts someone Home saw on My Apps before this fact existed as used before, and stores it', async () => {
      preferences.set('myAppsVisited', 'true')
      const { wrapper } = await visit()
      expect(preferences.get('myAppsUsedWithoutWidgets')).toBe('true')
      vi.advanceTimersByTime(700)
      await nextTick()
      expect(isOpen(wrapper)).toBe(true)
    })

    it('notes a visit with widgets off for someone stored as new', async () => {
      preferences.set('myAppsUsedWithoutWidgets', 'false')
      widgets.active = false
      await visit()
      expect(preferences.get('myAppsUsedWithoutWidgets')).toBe('true')
    })

    it('counts a failed read as not used before, stores nothing and raises no unhandled rejection', async () => {
      const failed = Promise.reject(new Error('read failed'))
      failed.catch(() => {})
      pendingReads.set('myAppsUsedWithoutWidgets', failed)
      preferences.set('myAppsVisited', 'true')
      const unhandled = vi.fn()
      process.on('unhandledRejection', unhandled)
      try {
        const errorHandler = vi.fn()
        const { wrapper } = await visit({ errorHandler })
        await new Promise(resolve => setImmediate(resolve))
        vi.advanceTimersByTime(700)
        await nextTick()
        expect(setToast).toHaveBeenCalledExactlyOnceWith(TIP)
        expect(isOpen(wrapper)).toBe(false)
        expect(preferences.has('myAppsUsedWithoutWidgets')).toBe(false)
        expect(errorHandler).not.toHaveBeenCalled()
        expect(unhandled).not.toHaveBeenCalled()
      }
      finally {
        process.off('unhandledRejection', unhandled)
      }
    })

    it('keeps the stored fact when only the read of the visit Home noted fails', async () => {
      const failed = Promise.reject(new Error('read failed'))
      failed.catch(() => {})
      pendingReads.set('myAppsVisited', failed)
      preferences.set('myAppsUsedWithoutWidgets', 'true')
      const { wrapper } = await visit()
      vi.advanceTimersByTime(700)
      await nextTick()
      expect(isOpen(wrapper)).toBe(true)
      expect(setToast).not.toHaveBeenCalled()
    })

    it('decides nothing and stores nothing for someone with no stored fact when the read of the visit Home noted fails, and reads both again next time', async () => {
      const failed = Promise.reject(new Error('read failed'))
      failed.catch(() => {})
      pendingReads.set('myAppsVisited', failed)
      preferences.set('myAppsVisited', 'true')
      const first = await visit()
      vi.advanceTimersByTime(5000)
      await nextTick()
      expect(preferences.has('myAppsUsedWithoutWidgets')).toBe(false)
      expect(setToast).not.toHaveBeenCalled()
      expect(isOpen(first.wrapper)).toBe(false)
      first.wrapper.unmount()

      pendingReads.clear()
      const { wrapper } = await visit()
      expect(preferences.get('myAppsUsedWithoutWidgets')).toBe('true')
      vi.advanceTimersByTime(700)
      await nextTick()
      expect(isOpen(wrapper)).toBe(true)
    })

    it('opens in the tip\'s slot, without marking the tip seen or looking anything up', async () => {
      for (const usedBefore of ['myAppsUsedWithoutWidgets', 'myAppsVisited']) {
        preferences.clear()
        preferences.set(usedBefore, 'true')
        const { wrapper } = await visit()
        vi.advanceTimersByTime(699)
        await nextTick()
        expect(isOpen(wrapper)).toBe(false)
        vi.advanceTimersByTime(1)
        await nextTick()
        expect(isOpen(wrapper)).toBe(true)
        await flushPromises()
        expect(preferences.has('myAppsTipSeen')).toBe(false)
        expect(setToast).not.toHaveBeenCalled()
        expect(widgets.discover).not.toHaveBeenCalled()
        wrapper.unmount()
      }
    })

    it('leaves the tip to someone new, also once Home notes this first visit', async () => {
      for (const homeNotesVisit of [false, true]) {
        preferences.clear()
        setToast.mockClear()
        const { wrapper } = render()
        if (homeNotesVisit)
          preferences.set('myAppsVisited', 'true')
        await flushPromises()
        vi.advanceTimersByTime(700)
        expect(setToast).toHaveBeenCalledExactlyOnceWith(TIP)
        vi.advanceTimersByTime(5000)
        await nextTick()
        expect(isOpen(wrapper)).toBe(false)
        wrapper.unmount()
      }
    })

    it('shows neither once the tip was seen', async () => {
      preferences.set('myAppsTipSeen', 'true')
      preferences.set('myAppsUsedWithoutWidgets', 'true')
      const { wrapper } = await visit()
      vi.advanceTimersByTime(5000)
      await nextTick()
      expect(isOpen(wrapper)).toBe(false)
      expect(setToast).not.toHaveBeenCalled()
    })

    it('waits while a tile is held', async () => {
      preferences.set('myAppsUsedWithoutWidgets', 'true')
      const { wrapper } = await visit()
      const icon = wrapper.get('[data-testid="my-apps-app"]')
      icon.element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
      vi.advanceTimersByTime(420)
      await nextTick()
      vi.advanceTimersByTime(5000)
      await nextTick()
      expect(isOpen(wrapper)).toBe(false)
      icon.element.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
      icon.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
      holdCard(wrapper).vm.$emit('open')
      await nextTick()
      vi.advanceTimersByTime(700)
      await nextTick()
      expect(isOpen(wrapper)).toBe(true)
    })

    it('waits while a press has not become a hold yet, and opens once the hold is let go', async () => {
      preferences.set('myAppsUsedWithoutWidgets', 'true')
      const { wrapper } = await visit()
      vi.advanceTimersByTime(400)
      const icon = wrapper.get('[data-testid="my-apps-app"]')
      icon.element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
      await nextTick()
      vi.advanceTimersByTime(300)
      await nextTick()
      expect(isOpen(wrapper)).toBe(false)
      vi.advanceTimersByTime(120)
      await nextTick()
      expect(holdCard(wrapper).exists()).toBe(true)
      icon.element.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
      vi.advanceTimersByTime(5000)
      await nextTick()
      expect(isOpen(wrapper)).toBe(false)
      document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
      await nextTick()
      expect(holdCard(wrapper).exists()).toBe(false)
      vi.advanceTimersByTime(699)
      await nextTick()
      expect(isOpen(wrapper)).toBe(false)
      vi.advanceTimersByTime(1)
      await nextTick()
      expect(isOpen(wrapper)).toBe(true)
    })

    it('waits while the actions sheet is open, and opens once it closes', async () => {
      preferences.set('myAppsUsedWithoutWidgets', 'true')
      const { wrapper } = await visit()
      await more(wrapper, swapSpace.id).trigger('click')
      holdCard(wrapper).vm.$emit('info')
      await nextTick()
      const actions = wrapper.findComponent({ name: 'MiniAppActionsSheet' })
      expect(actions.props('open')).toBe(true)
      vi.advanceTimersByTime(5000)
      await nextTick()
      expect(isOpen(wrapper)).toBe(false)
      actions.vm.$emit('update:open', false)
      await nextTick()
      vi.advanceTimersByTime(699)
      await nextTick()
      expect(isOpen(wrapper)).toBe(false)
      vi.advanceTimersByTime(1)
      await nextTick()
      expect(isOpen(wrapper)).toBe(true)
    })

    it('waits while another page drags a tile', async () => {
      preferences.set('myAppsUsedWithoutWidgets', 'true')
      const grab = shallowReactive<MyAppsGrab>({ owner: 1, drag: { id: 'app https://other.example/', newPage: false } })
      const { wrapper } = await visit({ grab })
      vi.advanceTimersByTime(5000)
      await nextTick()
      expect(isOpen(wrapper)).toBe(false)
      grab.owner = undefined
      grab.drag = undefined
      await nextTick()
      vi.advanceTimersByTime(699)
      await nextTick()
      expect(isOpen(wrapper)).toBe(false)
      vi.advanceTimersByTime(1)
      await nextTick()
      expect(isOpen(wrapper)).toBe(true)
    })

    it('waits while nothing tells yet whether My Apps was used before', async () => {
      for (const slow of ['myAppsUsedWithoutWidgets', 'myAppsVisited']) {
        preferences.clear()
        preferences.set(slow, 'true')
        let read!: () => void
        pendingReads.set(slow, new Promise(resolve => read = resolve))
        const { wrapper } = await visit()
        vi.advanceTimersByTime(5000)
        await nextTick()
        expect(isOpen(wrapper)).toBe(false)
        expect(setToast).not.toHaveBeenCalled()
        read()
        await flushPromises()
        vi.advanceTimersByTime(700)
        await nextTick()
        expect(isOpen(wrapper)).toBe(true)
        wrapper.unmount()
        pendingReads.clear()
      }
    })

    it('does not open over a toast that is up, and opens on the next visit', async () => {
      preferences.set('myAppsUsedWithoutWidgets', 'true')
      currentToast.value = {}
      const first = await visit()
      vi.advanceTimersByTime(5000)
      await nextTick()
      expect(isOpen(first.wrapper)).toBe(false)
      first.wrapper.unmount()

      currentToast.value = null
      const { wrapper } = await visit()
      vi.advanceTimersByTime(700)
      await nextTick()
      expect(isOpen(wrapper)).toBe(true)
    })

    it('opens once a toast that was up when it was due goes away', async () => {
      preferences.set('myAppsUsedWithoutWidgets', 'true')
      currentToast.value = {}
      const { wrapper } = await visit()
      vi.advanceTimersByTime(5000)
      await nextTick()
      expect(isOpen(wrapper)).toBe(false)
      currentToast.value = null
      await nextTick()
      vi.advanceTimersByTime(700)
      await nextTick()
      expect(isOpen(wrapper)).toBe(true)
    })

    it('leaves a reminder on Later and marks the tip seen', async () => {
      const { wrapper } = await openWhatsNew()
      await wrapper.get('[data-testid="whats-new-later"]').trigger('click')
      await flushPromises()
      expect(isOpen(wrapper)).toBe(false)
      expect(preferences.get('myAppsTipSeen')).toBe('true')
      expect(setToast).toHaveBeenCalledExactlyOnceWith(LATER)
      expect(widgets.discover).not.toHaveBeenCalled()
      wrapper.unmount()

      const again = await visit()
      vi.advanceTimersByTime(5000)
      await nextTick()
      expect(isOpen(again.wrapper)).toBe(false)
      expect(setToast).toHaveBeenCalledOnce()
    })

    it('holds the first icon that has a widget on Try it, with Widgets lit in its card while it stays held', async () => {
      tiles.value = [catalog, ...icons]
      const answers = lookUpLater()
      const { wrapper } = await openWhatsNew({ card: false })
      expect(widgets.discover).not.toHaveBeenCalled()
      await tryIt(wrapper)
      await flushPromises()
      expect(preferences.has('myAppsTipSeen')).toBe(false)
      expect(widgets.discover.mock.calls).toEqual([[SWAP_SPACE], [B], [C]])
      expect(whatsNew(wrapper).props()).toMatchObject({ open: true, looking: true })

      answers.get(B)!(withWidget(B))
      await flushPromises()
      expect(holdCard(wrapper).exists()).toBe(false)
      answers.get(SWAP_SPACE)!({ ok: false, error: 'none', kind: 'none' })
      await flushPromises()
      expect(whatsNew(wrapper).props()).toMatchObject({ open: false, looking: false })
      expect(isOpen(wrapper)).toBe(false)
      expect(holdCard(wrapper).props('tile')).toEqual(icons[1])
      expect(lit(wrapper)).toEqual(['Widgets'])
      expect(setToast).not.toHaveBeenCalled()
      expect(preferences.get('myAppsTipSeen')).toBe('true')

      document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
      await nextTick()
      expect(holdCard(wrapper).exists()).toBe(false)
      await more(wrapper, `app ${B}`).trigger('click')
      expect(holdCard(wrapper).props('tile')).toEqual(icons[1])
      expect(lit(wrapper)).toEqual([])
      expect(widgets.discover).toHaveBeenCalledTimes(3)
    })

    describe('once the lit card closes, without the tile being let go', () => {
      async function litCard(options: Parameters<typeof render>[0] = {}) {
        tiles.value = [catalog, ...icons]
        widgets.discover.mockImplementation((url: string) => Promise.resolve(url === B ? withWidget(B) : { ok: false, error: 'none', kind: 'none' }))
        const { wrapper } = await openWhatsNew({ card: false, ...options })
        await tryIt(wrapper)
        await flushPromises()
        expect(holdCard(wrapper).props('tile')).toEqual(icons[1])
        expect(lit(wrapper)).toEqual(['Widgets'])
        return wrapper
      }

      async function pickASize(wrapper: ReturnType<typeof render>['wrapper']) {
        myApps.setTileShape.mockResolvedValueOnce({ done: true, undoToken: 9 })
        holdCard(wrapper).vm.$emit('widgets')
        await flushPromises()
        wrapper.findComponent({ name: 'MyAppsWidgetsSheet' }).vm.$emit('pick', { widget: { scope: `${B}shop/`, widgetId: 'price' }, shape: { w: 2, h: 2 }, name: 'price' })
        await flushPromises()
        expect(myApps.setTileShape).toHaveBeenCalledOnce()
        expect(holdCard(wrapper).exists()).toBe(false)
      }

      async function pressAndHold(wrapper: ReturnType<typeof render>['wrapper']) {
        const element = cell(wrapper, `app ${B}`).element
        element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
        vi.advanceTimersByTime(420)
        element.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
        await nextTick()
      }

      it('stops the pulse after Widgets is tapped and a size picked, when the tile is pressed and held again', async () => {
        const wrapper = await litCard()
        await pickASize(wrapper)
        await pressAndHold(wrapper)
        expect(holdCard(wrapper).props('tile')).toEqual(icons[1])
        expect(lit(wrapper)).toEqual([])
      })

      it('stops the pulse after Widgets is tapped and a size picked, when More lets the tile go and holds it in one go', async () => {
        const wrapper = await litCard()
        await pickASize(wrapper)
        await more(wrapper, `app ${B}`).trigger('click')
        expect(holdCard(wrapper).props('tile')).toEqual(icons[1])
        expect(lit(wrapper)).toEqual([])
      })

      it('stops the pulse once a corner resize starts, when the tile is pressed and held again', async () => {
        const wrapper = await litCard({ frame: false })
        const handle = cell(wrapper, `app ${B}`).get('[data-handle="br"]').element
        pointer(handle, 'pointerdown', 100, 300)
        await nextTick()
        expect(holdCard(wrapper).exists()).toBe(false)
        pointer(handle, 'pointerup', 100, 300)
        await flushPromises()
        expect(myApps.setTileShape).not.toHaveBeenCalled()
        await pressAndHold(wrapper)
        expect(holdCard(wrapper).props('tile')).toEqual(icons[1])
        expect(lit(wrapper)).toEqual([])
      })
    })

    it('says so on Try it when no icon on the page has a widget, and holds nothing', async () => {
      tiles.value = [catalog, ...icons]
      widgets.discover.mockImplementation((url: string) => {
        if (url !== B)
          return Promise.resolve({ ok: false, error: 'none', kind: 'none' })
        widgets.widgetFiles.set(url, { widgets: [] })
        return Promise.resolve({ ok: true, value: { scope: url, file: { widgets: [] } } })
      })
      const { wrapper } = await openWhatsNew()
      await tryIt(wrapper)
      await flushPromises()
      expect(isOpen(wrapper)).toBe(false)
      expect(setToast).toHaveBeenCalledExactlyOnceWith(NONE)
      expect(holdCard(wrapper).exists()).toBe(false)
      expect(preferences.get('myAppsTipSeen')).toBe('true')
    })

    it('stops waiting for lookups that do not answer after 4 s', async () => {
      tiles.value = [catalog, ...icons.slice(0, 2)]
      widgets.discover.mockImplementation(() => new Promise(() => {}))
      const { wrapper } = await openWhatsNew()
      await tryIt(wrapper)
      await flushPromises()
      vi.advanceTimersByTime(3999)
      await flushPromises()
      expect(isOpen(wrapper)).toBe(true)
      expect(setToast).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      await flushPromises()
      expect(isOpen(wrapper)).toBe(false)
      expect(setToast).toHaveBeenCalledExactlyOnceWith(NONE)
      expect(holdCard(wrapper).exists()).toBe(false)
    })

    it('holds an icon that answered with a widget when an earlier one never answers, after 4 s', async () => {
      tiles.value = [catalog, ...icons.slice(0, 2)]
      const answers = lookUpLater()
      const { wrapper } = await openWhatsNew()
      await tryIt(wrapper)
      answers.get(B)!(withWidget(B))
      await flushPromises()
      vi.advanceTimersByTime(3999)
      await flushPromises()
      expect(holdCard(wrapper).exists()).toBe(false)
      vi.advanceTimersByTime(1)
      await flushPromises()
      expect(isOpen(wrapper)).toBe(false)
      expect(holdCard(wrapper).props()).toMatchObject({ tile: icons[1], pulseWidgets: true })
      expect(setToast).not.toHaveBeenCalled()
    })

    it('counts a failed lookup as no widget, with no unhandled rejection', async () => {
      tiles.value = [catalog, ...icons.slice(0, 2)]
      widgets.discover.mockImplementation(() => Promise.reject(new Error('offline')))
      const unhandled = vi.fn()
      process.on('unhandledRejection', unhandled)
      try {
        const errorHandler = vi.fn()
        const { wrapper } = await openWhatsNew({ errorHandler })
        await tryIt(wrapper)
        await flushPromises()
        await new Promise(resolve => setImmediate(resolve))
        expect(isOpen(wrapper)).toBe(false)
        expect(setToast).toHaveBeenCalledExactlyOnceWith(NONE)
        expect(holdCard(wrapper).exists()).toBe(false)
        expect(errorHandler).not.toHaveBeenCalled()
        expect(unhandled).not.toHaveBeenCalled()
      }
      finally {
        process.off('unhandledRejection', unhandled)
      }
    })

    it('looks up the first six icons of the page, in reading order', async () => {
      const cells = [[2, 2], [2, 3], [3, 2], [3, 3], [4, 0], [4, 1], [4, 2], [4, 3]]
      const urls = cells.map(([r, c]) => `https://${r}${c}.example/`)
      tiles.value = [catalog, app(X, 'Alice', { p: 0, r: 2, c: 0, w: 2, h: 2 }, 'main'), ...cells.map(([r, c], i) => app(urls[i]!, `App ${r}${c}`, { p: 0, r: r!, c: c!, w: 1, h: 1 })).reverse(), app('https://next.example/', 'Next', { p: 1, r: 0, c: 0, w: 1, h: 1 })]
      widgets.views = [view(X, 'main')]
      const { wrapper } = await openWhatsNew()
      await tryIt(wrapper)
      expect(widgets.discover.mock.calls).toEqual(urls.slice(0, 6).map(url => [url]))
    })

    it('closes quietly when My Apps is hidden, the pager leaves the page or widgets go off, and comes back while widgets stay on', async () => {
      const { wrapper, pagerPage } = await openWhatsNew()
      const comesBack = async () => {
        vi.advanceTimersByTime(699)
        await nextTick()
        expect(isOpen(wrapper)).toBe(false)
        vi.advanceTimersByTime(1)
        await nextTick()
        expect(isOpen(wrapper)).toBe(true)
      }
      isMyAppsVisible.value = false
      await nextTick()
      expect(isOpen(wrapper)).toBe(false)
      isMyAppsVisible.value = true
      await nextTick()
      await comesBack()

      pagerPage.value = 0
      await nextTick()
      expect(isOpen(wrapper)).toBe(false)
      pagerPage.value = 1
      await nextTick()
      await comesBack()

      documentVisibility.value = 'hidden'
      await nextTick()
      expect(isOpen(wrapper)).toBe(true)
      documentVisibility.value = 'visible'
      await nextTick()
      impact.mockClear()
      vi.advanceTimersByTime(700)
      await nextTick()
      expect(isOpen(wrapper)).toBe(true)
      expect(impact).not.toHaveBeenCalled()

      widgets.active = false
      await nextTick()
      expect(isOpen(wrapper)).toBe(false)
      vi.advanceTimersByTime(5000)
      await flushPromises()
      expect(isOpen(wrapper)).toBe(false)
      expect(setToast).not.toHaveBeenCalled()
      expect(preferences.has('myAppsTipSeen')).toBe(false)
    })

    it('does nothing with an answer that comes after the sheet closed, and opens again as Try it was not answered', async () => {
      tiles.value = [catalog, swapSpace]
      const answers = lookUpLater()
      const { wrapper } = await openWhatsNew()
      await tryIt(wrapper)
      await flushPromises()
      expect(whatsNew(wrapper).props('looking')).toBe(true)
      isMyAppsVisible.value = false
      await nextTick()
      expect(whatsNew(wrapper).props()).toMatchObject({ open: false, looking: false })
      answers.get(SWAP_SPACE)!(withWidget(SWAP_SPACE))
      await flushPromises()
      expect(holdCard(wrapper).exists()).toBe(false)
      expect(setToast).not.toHaveBeenCalled()
      expect(preferences.has('myAppsTipSeen')).toBe(false)
      isMyAppsVisible.value = true
      await nextTick()
      vi.advanceTimersByTime(699)
      await nextTick()
      expect(isOpen(wrapper)).toBe(false)
      vi.advanceTimersByTime(1)
      await nextTick()
      expect(whatsNew(wrapper).props()).toMatchObject({ open: true, looking: false })
      expect(holdCard(wrapper).exists()).toBe(false)
      expect(setToast).not.toHaveBeenCalled()
    })

    it('acts only for the latest Try it when the sheet came back while an earlier lookup still runs', async () => {
      tiles.value = [catalog, ...icons]
      widgets.discover.mockImplementation(() => new Promise(() => {}))
      const { wrapper } = await openWhatsNew()
      await tryIt(wrapper)
      await flushPromises()
      isMyAppsVisible.value = false
      await nextTick()
      isMyAppsVisible.value = true
      await nextTick()
      vi.advanceTimersByTime(700)
      await nextTick()
      expect(isOpen(wrapper)).toBe(true)

      const answers = lookUpLater()
      await tryIt(wrapper)
      await flushPromises()
      impact.mockClear()
      vi.advanceTimersByTime(3300)
      await flushPromises()
      expect(whatsNew(wrapper).props()).toMatchObject({ open: true, looking: true })
      expect(setToast).not.toHaveBeenCalled()
      expect(preferences.has('myAppsTipSeen')).toBe(false)

      answers.get(SWAP_SPACE)!({ ok: false, error: 'none', kind: 'none' })
      answers.get(B)!({ ok: false, error: 'none', kind: 'none' })
      answers.get(C)!(withWidget(C))
      await flushPromises()
      expect(whatsNew(wrapper).props()).toMatchObject({ open: false, looking: false })
      expect(holdCard(wrapper).props('tile')).toEqual(icons[2])
      expect(impact).toHaveBeenCalledOnce()
      expect(setToast).not.toHaveBeenCalled()
      expect(preferences.get('myAppsTipSeen')).toBe('true')
    })

    it('does nothing with an answer that comes after the page went away', async () => {
      tiles.value = [catalog, swapSpace]
      const answers = lookUpLater()
      const { wrapper } = await openWhatsNew()
      await tryIt(wrapper)
      await flushPromises()
      impact.mockClear()
      wrapper.unmount()
      answers.get(SWAP_SPACE)!(withWidget(SWAP_SPACE))
      await flushPromises()
      vi.advanceTimersByTime(5000)
      expect(impact).not.toHaveBeenCalled()
      expect(setToast).not.toHaveBeenCalled()
    })
  })
})

describe('moving tiles in My Apps', () => {
  const B = app('https://b.example/', 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })

  function grabTile(wrapper: ReturnType<typeof render>['wrapper'], id: string, to: { x: number, y: number }) {
    const element = cell(wrapper, id).element
    const box = element.getBoundingClientRect()
    pointer(element, 'pointerdown', box.left + box.width / 2, box.top + box.height / 2)
    vi.advanceTimersByTime(420)
    pointer(element, 'pointermove', to.x, to.y)
    return element
  }

  const overlay = (wrapper: ReturnType<typeof render>['wrapper']) => wrapper.find('[data-testid="my-apps-drag"]')
  const flight = (wrapper: ReturnType<typeof render>['wrapper']) => wrapper.findAllComponents(motion.div).find(it => it.attributes('data-testid') === 'my-apps-drag')?.vm.$attrs.animate
  const spot = (wrapper: ReturnType<typeof render>['wrapper']) => wrapper.find('[data-testid="my-apps-drop-spot"]')
  const removeTarget = (wrapper: ReturnType<typeof render>['wrapper']) => wrapper.find('[data-testid="my-apps-remove-target"]')

  beforeEach(() => {
    vi.useFakeTimers()
    myApps.previewMove.mockReset()
    myApps.moveTile.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('stops the catalog tile while a tile is dragged, on this page or another', async () => {
    tiles.value = [catalog, swapSpace, B]
    myApps.previewMove.mockImplementation((_id, to) => [catalog, { ...swapSpace, ...to }, { ...B, c: 2 }])
    myApps.moveTile.mockReturnValue(true)
    const grab = shallowReactive<MyAppsGrab>({})
    const { wrapper } = render({ grab })
    await nextTick()
    layOut()
    const rotates = () => wrapper.findComponent({ name: 'MyAppsCatalogTile' }).props('rotates')
    expect(rotates()).toBe(true)

    const element = grabTile(wrapper, swapSpace.id, { x: 140, y: 345 })
    await nextTick()
    expect(grab.drag?.id).toBe(swapSpace.id)
    expect(rotates()).toBe(false)
    pointer(element, 'pointerup', 140, 345)
    await nextTick()
    expect(rotates()).toBe(true)

    grab.drag = { id: 'app https://other.example/', newPage: false }
    await nextTick()
    expect(rotates()).toBe(false)
    grab.drag = undefined
    await nextTick()
    expect(rotates()).toBe(true)
  })

  it('drops a tile where the preview showed it', async () => {
    tiles.value = [catalog, swapSpace, B]
    myApps.previewMove.mockImplementation((_id, to) => [catalog, { ...swapSpace, ...to }, { ...B, c: 2 }])
    myApps.moveTile.mockReturnValue(true)
    const grab = shallowReactive<MyAppsGrab>({})
    const { wrapper } = render({ grab })
    await nextTick()
    layOut()

    const element = grabTile(wrapper, swapSpace.id, { x: 140, y: 345 })
    await nextTick()
    expect(myApps.previewMove).toHaveBeenLastCalledWith(swapSpace.id, expect.objectContaining({ p: 0, r: 2, c: 1 }))
    expect(cells(wrapper)[B.id]).toBe('left: 173px; top: 215px; width: 74px; height: 95px;')
    expect(spot(wrapper).attributes('style')).toBe('left: 89px; top: 215px; width: 74px; height: 95px;')
    expect(spot(wrapper).text()).toBe('')
    expect(cell(wrapper, swapSpace.id).classes()).toContain('invisible')
    expect(overlay(wrapper).attributes('style')).toContain('left: 103px; top: 297.5px; width: 74px; height: 95px;')
    expect(overlay(wrapper).text()).toBe('SwapSpace')
    expect(holdCard(wrapper).exists()).toBe(false)
    expect(grab.owner).toBe(0)
    expect(impact).toHaveBeenCalledTimes(2)

    pointer(element, 'pointerup', 140, 345)
    await nextTick()
    expect(myApps.moveTile).toHaveBeenCalledExactlyOnceWith(swapSpace.id, expect.objectContaining({ p: 0, r: 2, c: 1 }))
    expect(overlay(wrapper).exists()).toBe(false)
    expect(spot(wrapper).exists()).toBe(false)
    expect(grab).toEqual({ owner: undefined, drag: undefined })
    expect(setToast).not.toHaveBeenCalled()
  })

  it('starts no drag once My Apps is hidden while the finger still holds a tile', async () => {
    tiles.value = [catalog, swapSpace, B]
    const grab = shallowReactive<MyAppsGrab>({})
    const { wrapper } = render({ grab })
    await nextTick()
    layOut()

    const element = cell(wrapper, swapSpace.id).element
    pointer(element, 'pointerdown', 54, 342.5)
    vi.advanceTimersByTime(420)
    await nextTick()
    expect(grab.owner).toBe(0)
    isMyAppsVisible.value = false
    await nextTick()
    pointer(element, 'pointermove', 140, 345)
    await nextTick()
    expect(overlay(wrapper).exists()).toBe(false)
    expect(removeTarget(wrapper).exists()).toBe(false)
    expect(grab).toEqual({ owner: undefined })
    pointer(element, 'pointerup', 140, 345)
    expect(myApps.moveTile).not.toHaveBeenCalled()
  })

  it('frees the pager when the page is unmounted during a drag', async () => {
    tiles.value = [catalog, swapSpace, B]
    myApps.previewMove.mockImplementation((_id, to) => [catalog, { ...swapSpace, ...to }, B])
    const grab = shallowReactive<MyAppsGrab>({})
    const { wrapper } = render({ grab })
    await nextTick()
    layOut()

    grabTile(wrapper, swapSpace.id, { x: 380, y: 345 })
    await nextTick()
    expect(grab.drag?.id).toBe(swapSpace.id)
    wrapper.unmount()
    expect(grab).toEqual({ owner: undefined, drag: undefined })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('drops on the spot and the Remove state last shown, not where the finger lifts', async () => {
    tiles.value = [catalog, swapSpace, B]
    myApps.previewMove.mockImplementation((_id, to) => [catalog, { ...swapSpace, ...to }, { ...B, c: 2 }])
    const { wrapper } = render()
    await nextTick()
    layOut()

    let element = grabTile(wrapper, swapSpace.id, { x: 140, y: 345 })
    await nextTick()
    pointer(element, 'pointerup', 230, 345)
    await nextTick()
    expect(myApps.moveTile).toHaveBeenCalledExactlyOnceWith(swapSpace.id, expect.objectContaining({ p: 0, r: 2, c: 1 }))

    element = grabTile(wrapper, swapSpace.id, { x: 120, y: 90 })
    await nextTick()
    expect(removeTarget(wrapper).classes()).not.toContain('bg-cherry')
    pointer(element, 'pointerup', 120, 60)
    await nextTick()
    expect(myApps.removeTile).not.toHaveBeenCalled()
    expect(setToast).not.toHaveBeenCalled()
  })

  it('leaves the view where it went when My Apps is hidden during a drag', async () => {
    tiles.value = [catalog, swapSpace, B]
    myApps.previewMove.mockReturnValue(null)
    const grab = shallowReactive<MyAppsGrab>({})
    const { wrapper, pagerPage } = render({ grab })
    await nextTick()
    layOut()

    grabTile(wrapper, swapSpace.id, { x: 140, y: 345 })
    await nextTick()
    pagerPage.value = 0
    isMyAppsVisible.value = false
    await nextTick()
    await nextTick()
    expect(grab.drag).toBeUndefined()
    expect(pagerPage.value).toBe(0)
  })

  it('animates the Remove pill only while animations are on', async () => {
    tiles.value = [catalog, swapSpace, B]
    for (const animations of [false, true]) {
      showAnimations.value = animations
      const { wrapper } = render()
      await nextTick()
      layOut()
      grabTile(wrapper, swapSpace.id, { x: 120, y: 90 })
      await nextTick()
      expect(removeTarget(wrapper).classes().some(name => name.startsWith('transition'))).toBe(animations)
      wrapper.unmount()
    }
  })

  it('flies the copy into its new cell, back to its cell on No room or a cancel, and shrinks it into Remove', async () => {
    showAnimations.value = true
    tiles.value = [catalog, swapSpace, B]
    myApps.previewMove.mockImplementation((_id, to) => [catalog, { ...swapSpace, ...to }, { ...B, c: 2 }])
    myApps.moveTile.mockImplementation((id, to) => {
      tiles.value = tiles.value.map(tile => tile.id === id ? { ...tile, ...to } : tile.id === B.id ? { ...B, c: 2 } : tile)
      return true
    })
    myApps.removeTile.mockImplementation((id) => {
      tiles.value = tiles.value.filter(tile => tile.id !== id)
      return 7
    })
    const grab = shallowReactive<MyAppsGrab>({})
    const { wrapper } = render({ grab })
    await nextTick()
    layOut()

    let element = grabTile(wrapper, swapSpace.id, { x: 140, y: 345 })
    await nextTick()
    pointer(element, 'pointerup', 140, 345)
    await nextTick()
    expect(myApps.moveTile).toHaveBeenCalledOnce()
    expect(cells(wrapper)[swapSpace.id]).toBe('left: 89px; top: 215px; width: 74px; height: 95px;')
    expect(flight(wrapper)).toEqual({ x: -2, y: -2.5, scale: 1, opacity: 1 })
    expect(cell(wrapper, swapSpace.id).classes()).toContain('invisible')
    expect(grab.landing).toBe(swapSpace.id)
    vi.advanceTimersByTime(299)
    await nextTick()
    expect(overlay(wrapper).exists()).toBe(true)
    vi.advanceTimersByTime(1)
    await nextTick()
    expect(overlay(wrapper).exists()).toBe(false)
    expect(cell(wrapper, swapSpace.id).classes()).not.toContain('invisible')
    expect(grab.landing).toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)

    myApps.previewMove.mockReturnValue(null)
    element = grabTile(wrapper, swapSpace.id, { x: 230, y: 345 })
    await nextTick()
    pointer(element, 'pointerup', 230, 345)
    await nextTick()
    expect(flight(wrapper)).toEqual({ x: -92, y: -2.5, scale: 1, opacity: 1 })
    vi.advanceTimersByTime(300)
    await nextTick()
    expect(overlay(wrapper).exists()).toBe(false)

    element = grabTile(wrapper, swapSpace.id, { x: 200, y: 400 })
    await nextTick()
    pointer(element, 'pointercancel', 200, 400)
    await nextTick()
    expect(flight(wrapper)).toEqual({ x: -62, y: -57.5, scale: 1, opacity: 1 })
    vi.advanceTimersByTime(300)
    await nextTick()
    expect(overlay(wrapper).exists()).toBe(false)

    element = grabTile(wrapper, swapSpace.id, { x: 120, y: 60 })
    await nextTick()
    pointer(element, 'pointerup', 120, 60)
    await nextTick()
    expect(myApps.removeTile).toHaveBeenCalledExactlyOnceWith(swapSpace.id)
    expect(flight(wrapper)).toEqual({ x: 0, y: 0, scale: 0.4, opacity: 0 })
    vi.advanceTimersByTime(159)
    await nextTick()
    expect(overlay(wrapper).exists()).toBe(true)
    vi.advanceTimersByTime(1)
    await nextTick()
    expect(overlay(wrapper).exists()).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('flies the copy back when a second finger cancels the drag', async () => {
    showAnimations.value = true
    tiles.value = [catalog, swapSpace, B]
    myApps.previewMove.mockReturnValue(null)
    const { wrapper } = render()
    await nextTick()
    layOut()

    const element = grabTile(wrapper, swapSpace.id, { x: 140, y: 345 })
    await nextTick()
    const second = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 300, clientY: 600 })
    Object.defineProperty(second, 'isPrimary', { value: false })
    element.dispatchEvent(second)
    await nextTick()
    expect(flight(wrapper)).toEqual({ x: -86, y: -2.5, scale: 1, opacity: 1 })
  })

  it('drops the copy at once under reduced motion', async () => {
    showAnimations.value = true
    reducedMotion.value = true
    tiles.value = [catalog, swapSpace, B]
    myApps.previewMove.mockReturnValue(null)
    const { wrapper } = render()
    await nextTick()
    layOut()

    const element = grabTile(wrapper, swapSpace.id, { x: 140, y: 345 })
    await nextTick()
    pointer(element, 'pointerup', 140, 345)
    await nextTick()
    expect(overlay(wrapper).exists()).toBe(false)
    expect(cell(wrapper, swapSpace.id).classes()).not.toContain('invisible')
  })

  it('ends the flight at once on a new press, when My Apps is hidden, or on unmount', async () => {
    showAnimations.value = true
    myApps.previewMove.mockReturnValue(null)
    for (const interrupt of ['press', 'hide', 'unmount']) {
      tiles.value = [catalog, swapSpace, B]
      isMyAppsVisible.value = true
      const grab = shallowReactive<MyAppsGrab>({})
      const { wrapper } = render({ grab })
      await nextTick()
      layOut()
      const element = grabTile(wrapper, swapSpace.id, { x: 140, y: 345 })
      await nextTick()
      pointer(element, 'pointerup', 140, 345)
      await nextTick()
      expect(overlay(wrapper).exists()).toBe(true)

      if (interrupt === 'press')
        pointer(wrapper.get('[data-testid="my-apps-grid"]').element, 'pointerdown', 200, 600)
      else if (interrupt === 'hide')
        isMyAppsVisible.value = false
      else
        wrapper.unmount()
      await nextTick()
      expect(grab.landing).toBeUndefined()
      expect(vi.getTimerCount()).toBe(0)
      if (interrupt !== 'unmount') {
        expect(overlay(wrapper).exists()).toBe(false)
        expect(cell(wrapper, swapSpace.id).classes()).not.toContain('invisible')
        wrapper.unmount()
      }
    }
  })

  it('puts the tile back when released on No room', async () => {
    tiles.value = [catalog, swapSpace, B]
    myApps.previewMove.mockReturnValue(null)
    const { wrapper } = render()
    await nextTick()
    layOut()

    const element = grabTile(wrapper, swapSpace.id, { x: 140, y: 345 })
    await nextTick()
    expect(spot(wrapper).text()).toBe('No room')
    expect(spot(wrapper).attributes('style')).toBe('left: 89px; top: 215px; width: 74px; height: 95px;')
    expect(cells(wrapper)[B.id]).toBe('left: 89px; top: 215px; width: 74px; height: 95px;')

    pointer(element, 'pointerup', 140, 345)
    await nextTick()
    expect(myApps.moveTile).not.toHaveBeenCalled()
    expect(cell(wrapper, swapSpace.id).classes()).not.toContain('invisible')
    expect(cells(wrapper)[swapSpace.id]).toBe('left: 5px; top: 215px; width: 74px; height: 95px;')
    expect(overlay(wrapper).exists()).toBe(false)
  })

  it('turns the page after holding at the edge for 550 ms', async () => {
    setWindow(390, 800)
    tiles.value = [catalog, swapSpace, app('https://c.example/', 'C', { p: 1, r: 0, c: 0, w: 1, h: 1 }), app('https://d.example/', 'D', { p: 2, r: 0, c: 0, w: 1, h: 1 }), app('https://e.example/', 'E', { p: 3, r: 0, c: 0, w: 1, h: 1 })]
    myApps.previewMove.mockReturnValue(null)
    const { wrapper, pagerPage } = render()
    await nextTick()
    layOut()

    const element = grabTile(wrapper, swapSpace.id, { x: 380, y: 340 })
    vi.advanceTimersByTime(549)
    expect(pagerPage.value).toBe(1)
    vi.advanceTimersByTime(1)
    expect(pagerPage.value).toBe(2)
    await nextTick()
    expect(myApps.previewMove).toHaveBeenLastCalledWith(swapSpace.id, expect.objectContaining({ p: 1 }))
    vi.advanceTimersByTime(899)
    expect(pagerPage.value).toBe(2)
    vi.advanceTimersByTime(1)
    expect(pagerPage.value).toBe(3)

    pointer(element, 'pointermove', 200, 340)
    vi.advanceTimersByTime(3000)
    expect(pagerPage.value).toBe(3)
    pointer(element, 'pointermove', 10, 340)
    vi.advanceTimersByTime(550 + 900 + 900)
    expect(pagerPage.value).toBe(1)

    pointer(element, 'pointerup', 10, 340)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('opens a new page past the last only when the last page keeps other tiles', async () => {
    setWindow(390, 800)
    const C = app('https://c.example/', 'C', { p: 1, r: 0, c: 0, w: 1, h: 1 })
    tiles.value = [catalog, swapSpace, C]
    myApps.previewMove.mockImplementation((_id, to) => [catalog, C, { ...swapSpace, ...to }])
    myApps.moveTile.mockImplementation((id, to) => {
      tiles.value = tiles.value.map(tile => tile.id === id ? { ...tile, ...to } : tile)
      return true
    })
    const grab = shallowReactive<MyAppsGrab>({})
    const { wrapper, pagerPage } = render({ grab })
    await nextTick()
    layOut()

    let element = grabTile(wrapper, swapSpace.id, { x: 380, y: 340 })
    vi.advanceTimersByTime(550)
    expect(pagerPage.value).toBe(2)
    expect(grab.drag?.newPage).toBe(false)
    vi.advanceTimersByTime(900)
    expect(pagerPage.value).toBe(3)
    expect(grab.drag?.newPage).toBe(true)
    await nextTick()
    expect(grab.drag?.drop?.to).toEqual(expect.objectContaining({ p: 2 }))
    pointer(element, 'pointercancel', 380, 340)
    await nextTick()
    expect(grab.drag).toBeUndefined()
    expect(pagerPage.value).toBe(1)

    element = grabTile(wrapper, swapSpace.id, { x: 380, y: 340 })
    vi.advanceTimersByTime(550 + 900)
    await nextTick()
    pointer(element, 'pointerup', 380, 340)
    await nextTick()
    expect(myApps.moveTile).toHaveBeenCalledExactlyOnceWith(swapSpace.id, expect.objectContaining({ p: 2 }))
    expect(grab.drag).toBeUndefined()
    expect(pagerPage.value).toBe(3)

    tiles.value = [catalog, swapSpace, C]
    const last = render({ index: 1, page: 2, grab })
    await nextTick()
    layOut()
    element = grabTile(last.wrapper, C.id, { x: 380, y: 100 })
    vi.advanceTimersByTime(550 + 900)
    expect(last.pagerPage.value).toBe(2)
    expect(grab.drag?.newPage).toBe(false)
    pointer(element, 'pointerup', 380, 100)
  })

  it('removes a tile dropped on Remove', async () => {
    tiles.value = [catalog, swapSpace, B]
    myApps.removeTile.mockReturnValueOnce(7)
    const { wrapper } = render()
    await nextTick()
    layOut()

    const element = grabTile(wrapper, swapSpace.id, { x: 120, y: 90 })
    await nextTick()
    expect(removeTarget(wrapper).text()).toBe('Remove')
    expect(removeTarget(wrapper).classes()).not.toContain('bg-cherry')
    expect(spot(wrapper).exists()).toBe(true)
    pointer(element, 'pointermove', 120, 75)
    await nextTick()
    expect(removeTarget(wrapper).classes()).toContain('bg-cherry')
    expect(spot(wrapper).exists()).toBe(false)

    pointer(element, 'pointerup', 120, 75)
    await nextTick()
    expect(myApps.removeTile).toHaveBeenCalledExactlyOnceWith(swapSpace.id)
    expect(myApps.moveTile).not.toHaveBeenCalled()
    expect(removeTarget(wrapper).exists()).toBe(false)
    expect(setToast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: 'SwapSpace removed', subtitle: 'You can add it again from the catalog', positionAnchor: 'my-apps-dots' }))
    const [{ action, onDidDismiss }] = setToast.mock.calls[0]! as [Required<Toast>]
    action.run()
    expect(myApps.undo).toHaveBeenCalledExactlyOnceWith(7)
    onDidDismiss()
    expect(myApps.flushHeld).toHaveBeenCalledExactlyOnceWith(7)
  })

  it('keeps the catalog when dropped on Remove', async () => {
    tiles.value = [catalog, swapSpace]
    const { wrapper } = render()
    await nextTick()
    layOut()

    const element = grabTile(wrapper, 'catalog', { x: 180, y: 60 })
    await nextTick()
    expect(removeTarget(wrapper).text()).toBe('The catalog stays')
    expect(removeTarget(wrapper).classes()).not.toContain('bg-cherry')
    expect(spot(wrapper).exists()).toBe(false)

    pointer(element, 'pointerup', 180, 60)
    await nextTick()
    expect(myApps.removeTile).not.toHaveBeenCalled()
    expect(myApps.moveTile).not.toHaveBeenCalled()
    expect(cells(wrapper).catalog).toBe('left: 5px; top: 5px; width: 326px; height: 200px;')
    expect(cell(wrapper, 'catalog').classes()).not.toContain('invisible')
  })

  it('ends a drag whose widget the Mini App removed', async () => {
    const alice = app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')
    const more = extra(X, 'more', { p: 0, r: 4, c: 0, w: 4, h: 1 })
    tiles.value = [catalog, swapSpace, alice, more]
    widgets.views = [view(X, 'main'), view(X, 'more', { size: '4x1' })]
    myApps.previewMove.mockImplementation(() => [...tiles.value])
    const grab = shallowReactive<MyAppsGrab>({})
    const { wrapper } = render({ grab })
    await nextTick()
    layOut()

    let element = grabTile(wrapper, more.id, { x: 180, y: 450 })
    await nextTick()
    expect(grab.drag?.id).toBe(more.id)
    tiles.value = [catalog, swapSpace, alice]
    widgets.views = [view(X, 'main')]
    await nextTick()
    await nextTick()
    expect(grab).toEqual({ owner: undefined, drag: undefined })
    expect(overlay(wrapper).exists()).toBe(false)
    expect(wrapper.find(`[data-tile="${more.id}"]`).exists()).toBe(false)
    pointer(element, 'pointerup', 180, 450)
    expect(myApps.moveTile).not.toHaveBeenCalled()
    expect(myApps.removeTile).not.toHaveBeenCalled()

    element = grabTile(wrapper, alice.id, { x: 200, y: 450 })
    await nextTick()
    expect(grab.drag?.id).toBe(alice.id)
    widgets.views = []
    await nextTick()
    await nextTick()
    expect(grab.drag).toBeUndefined()
    expect(overlay(wrapper).exists()).toBe(false)
    expect(cells(wrapper)[alice.id]).toBe('left: 89px; top: 215px; width: 74px; height: 95px;')
    expect(cell(wrapper, alice.id).classes()).not.toContain('invisible')
    pointer(element, 'pointerup', 200, 450)
    expect(myApps.moveTile).not.toHaveBeenCalled()
  })
})

describe('resizing tiles in My Apps', () => {
  const B = 'https://b.example/'
  const price = { id: 'price', sizes: ['2x2', '4x1'] } as WidgetFile['widgets'][number]

  type Wrapper = ReturnType<typeof render>['wrapper']

  function stretch(wrapper: Wrapper, id: string, handle: string, from: { x: number, y: number }, to: { x: number, y: number }) {
    const element = cell(wrapper, id).get(`[data-handle="${handle}"]`).element
    pointer(element, 'pointerdown', from.x, from.y)
    pointer(element, 'pointermove', to.x, to.y)
    return element
  }

  const resizing = (wrapper: Wrapper) => wrapper.findAllComponents({ name: 'MyAppsHoldFrame' }).find(frame => frame.props('label') !== undefined)
  const preview = (wrapper: Wrapper) => wrapper.find('[data-testid="my-apps-resize-preview"]')
  const frames = (wrapper: Wrapper) => wrapper.findAllComponents({ name: 'MyAppsHoldFrame' })

  function commitTo(items: GridItem[], change: (tile: Tile) => Tile = tile => tile) {
    tiles.value = tiles.value.map((tile) => {
      const item = items.find(it => it.id === tile.id)
      return item ? change({ ...tile, r: item.r, c: item.c, w: item.w, h: item.h }) : tile
    })
  }

  function offerDefaultWidget(file: WidgetFile) {
    widgets.discover.mockImplementation((url: string) => {
      widgets.widgetFiles.set(url, file)
      return Promise.resolve({ ok: true, value: { scope: url, file } })
    })
    myApps.setTileShape.mockImplementation(async (id, { widget, shape }) => {
      commitTo(sizeOut(tiles.value, id, shape, 6, widgets.active)!, tile => tile.id === id && tile.kind === 'app' ? { ...tile, widget } : tile)
      widgets.views = [view(widget!.scope, widget!.widgetId, { sizes: price.sizes })]
      return { done: true, undoToken: 9 }
    })
  }

  async function holdOnScreen(id: string, width = 336) {
    const { wrapper } = render({ frame: false, width })
    await nextTick()
    layOut()
    await more(wrapper, id).trigger('click')
    await flushPromises()
    impact.mockClear()
    return wrapper
  }

  beforeEach(() => {
    myApps.resizeTile.mockReset()
    myApps.setTileShape.mockReset()
  })

  it('snaps only to shapes the widget offers', async () => {
    const alice = app(X, 'Alice', { p: 0, r: 2, c: 0, w: 2, h: 2 }, 'main')
    const b = app(B, 'B', { p: 0, r: 2, c: 2, w: 1, h: 1 })
    tiles.value = [catalog, alice, b]
    widgets.views = [view(X, 'main', { sizes: ['2x2', '4x2'] })]
    myApps.resizeTile.mockImplementation((_id, result) => {
      commitTo(result.items)
      return undefined
    })
    const wrapper = await holdOnScreen(alice.id)
    expect(wrapper.find('[data-tile="add"]').exists()).toBe(true)

    const element = stretch(wrapper, alice.id, 'br', { x: 180, y: 500 }, { x: 264, y: 500 })
    await nextTick()
    expect(holdCard(wrapper).exists()).toBe(false)
    expect(resizing(wrapper)?.props('label')).toBe('2 × 2')
    expect(preview(wrapper).findComponent({ name: 'MiniAppWidget' }).props('shape')).toBe('2x2')
    expect(wrapper.get('header').classes()).toContain('opacity-[0.12]')
    expect(wrapper.find('[data-tile="add"]').exists()).toBe(false)
    expect(impact).not.toHaveBeenCalled()

    pointer(element, 'pointermove', 340, 500)
    await nextTick()
    expect(resizing(wrapper)?.props('label')).toBe('4 × 2')
    expect(preview(wrapper).findComponent({ name: 'MiniAppWidget' }).props('shape')).toBe('4x2')
    expect(cells(wrapper)).toMatchObject({
      [alice.id]: 'left: 5px; top: 215px; width: 326px; height: 200px;',
      [b.id]: 'left: 5px; top: 425px; width: 74px; height: 95px;',
    })
    expect(impact).toHaveBeenCalledExactlyOnceWith({ style: 'LIGHT' })
    expect(cell(wrapper, alice.id).get('[data-handle="br"]').element).toBe(element)
    expect(element.closest('.invisible')).not.toBeNull()
    expect(preview(wrapper).element.closest('.invisible')).toBeNull()

    pointer(element, 'pointerup', 340, 500)
    await nextTick()
    await nextTick()
    expect(myApps.resizeTile).toHaveBeenCalledExactlyOnceWith(alice.id, expect.objectContaining({ item: expect.objectContaining({ r: 2, c: 0, w: 4, h: 2 }), pageFull: false }))
    expect(resizing(wrapper)).toBeUndefined()
    expect(preview(wrapper).exists()).toBe(false)
    expect(cells(wrapper)[alice.id]).toBe('left: 5px; top: 215px; width: 326px; height: 200px;')
    expect(wrapper.findComponent({ name: 'MiniAppWidget' }).props()).toMatchObject({ shape: '4x2', lifted: false })
    expect(frames(wrapper).map(frame => [frame.element.closest('[data-tile]'), frame.props('icon'), frame.classes('invisible')])).toEqual([[cell(wrapper, alice.id).element, false, false]])
    expect(holdCard(wrapper).exists()).toBe(false)
    expect(more(wrapper, alice.id).attributes('aria-expanded')).toBe('false')
    expect(wrapper.get('header').classes()).not.toContain('opacity-[0.12]')
    expect(setToast).not.toHaveBeenCalled()

    await more(wrapper, alice.id).trigger('click')
    expect(holdCard(wrapper).props()).toMatchObject({ anchor: { left: 12, top: 290, right: 348, bottom: 500 } })
    expect(more(wrapper, alice.id).attributes('aria-expanded')).toBe('true')
    await more(wrapper, alice.id).trigger('click')
    expect(holdCard(wrapper).exists()).toBe(true)
  })

  it('brings the card back when the tile is pressed and held again after a resize, and leaves an open card as it is', async () => {
    const alice = app(X, 'Alice', { p: 0, r: 2, c: 0, w: 2, h: 2 }, 'main')
    tiles.value = [catalog, alice]
    widgets.views = [view(X, 'main', { sizes: ['2x2', '4x2'] })]
    myApps.resizeTile.mockImplementation((_id, result) => {
      commitTo(result.items)
      return undefined
    })
    const wrapper = await holdOnScreen(alice.id)
    const element = stretch(wrapper, alice.id, 'br', { x: 180, y: 500 }, { x: 340, y: 500 })
    await nextTick()
    pointer(element, 'pointerup', 340, 500)
    await nextTick()
    await nextTick()
    expect(cells(wrapper)[alice.id]).toBe('left: 5px; top: 215px; width: 326px; height: 200px;')
    expect(holdCard(wrapper).exists()).toBe(false)
    impact.mockClear()

    const widget = wrapper.findComponent({ name: 'MiniAppWidget' }).element
    vi.useFakeTimers()
    try {
      for (let hold = 0; hold < 2; hold++) {
        pointer(widget, 'pointerdown', 200, 400)
        vi.advanceTimersByTime(420)
        pointer(widget, 'pointerup', 200, 400)
        await nextTick()
        expect(holdCard(wrapper).props()).toMatchObject({ anchor: { left: 12, top: 290, right: 348, bottom: 500 } })
        expect(more(wrapper, alice.id).attributes('aria-expanded')).toBe('true')
      }
      expect(impact).toHaveBeenCalledTimes(2)
    }
    finally {
      vi.useRealTimers()
    }
  })

  it.each([
    { width: 336, id: X, at: { c: 0, w: 2 }, sizes: ['2x2'], handle: 'l' },
    { width: 336, id: X, at: { c: 2, w: 2 }, sizes: ['2x2'], handle: 'r' },
    { width: 336, id: X, at: { c: 0, w: 4 }, sizes: ['3x2', '4x2'], handle: 'r' },
    { width: 336, id: 'catalog', at: { c: 0, w: 2 }, sizes: [], handle: 'l' },
    { width: 388, id: X, at: { c: 0, w: 2 }, sizes: ['2x2'], handle: 'l' },
    { width: 388, id: X, at: { c: 2, w: 2 }, sizes: ['2x2'], handle: 'r' },
    { width: 388, id: X, at: { c: 0, w: 4 }, sizes: ['3x2', '4x2'], handle: 'l' },
    { width: 388, id: 'catalog', at: { c: 0, w: 2 }, sizes: [], handle: 'r' },
  ])('keeps the shape of $id for a press 44 px inside its $handle edge that does not move, on a $width px grid', async ({ width, id, at, sizes, handle }) => {
    const tile = id === 'catalog' ? { ...catalog, ...at, h: 2 } : app(id, 'Alice', { p: 0, r: 2, ...at, h: 2 }, 'main')
    tiles.value = id === 'catalog' ? [tile] : [catalog, tile]
    widgets.views = [view(X, 'main', { sizes: sizes as WidgetView['sizes'] })]
    const wrapper = await holdOnScreen(tile.id, width)
    const before = cells(wrapper)[tile.id]

    const line = 12 + (handle === 'l' ? at.c : at.c + at.w) * width / 4
    const x = handle === 'l' ? line + 44 : line - 44
    const element = stretch(wrapper, tile.id, handle, { x, y: 400 }, { x, y: 400 })
    await nextTick()
    expect(resizing(wrapper)?.props('label')).toBe(`${at.w} × 2`)
    expect(cells(wrapper)[tile.id]).toBe(before)
    pointer(element, 'pointerup', x, 400)
    await flushPromises()
    expect(myApps.resizeTile).not.toHaveBeenCalled()
    expect(myApps.setTileShape).not.toHaveBeenCalled()
    expect(setToast).not.toHaveBeenCalled()
    expect(cells(wrapper)[tile.id]).toBe(before)
  })

  it.each([
    { width: 336, handle: 'r' },
    { width: 336, handle: 'l' },
    { width: 388, handle: 'r' },
    { width: 388, handle: 'l' },
  ])('moves the $handle edge by the finger\'s movement from a press 44 px inside it, a column at a time, on a $width px grid', async ({ width, handle }) => {
    const column = width / 4
    const alice = app(X, 'Alice', { p: 0, r: 2, c: 0, w: 4, h: 2 }, 'main')
    tiles.value = [catalog, alice]
    widgets.views = [view(X, 'main', { sizes: ['3x2', '4x2'] })]
    const wrapper = await holdOnScreen(alice.id, width)

    const inward = handle === 'l' ? 1 : -1
    const x = handle === 'l' ? 12 + 44 : 12 + width - 44
    const element = stretch(wrapper, alice.id, handle, { x, y: 400 }, { x: x + inward * 0.4 * column, y: 400 })
    await nextTick()
    expect(resizing(wrapper)?.props('label')).toBe('4 × 2')
    pointer(element, 'pointermove', x + inward * column, 400)
    await nextTick()
    expect(resizing(wrapper)?.props('label')).toBe('3 × 2')
    pointer(element, 'pointerup', x + inward * column, 400)
    await nextTick()
    expect(myApps.resizeTile).toHaveBeenCalledExactlyOnceWith(alice.id, expect.objectContaining({ item: expect.objectContaining({ r: 2, c: handle === 'l' ? 1 : 0, w: 3, h: 2 }) }))
  })

  it('closes up the icons in their order in the preview of a widget dragged smaller', async () => {
    const alice = app(X, 'Alice', { p: 0, r: 2, c: 0, w: 2, h: 2 }, 'main')
    const icon = (name: string, r: number, c: number) => app(`https://${name}.example/`, name, { p: 0, r, c, w: 1, h: 1 })
    const [a, b, c, d, e, f] = [icon('a', 2, 2), icon('b', 2, 3), icon('c', 3, 2), icon('d', 3, 3), icon('e', 4, 0), icon('f', 4, 1)]
    tiles.value = [catalog, alice, a, b, c, d, e, f]
    widgets.views = [view(X, 'main', { sizes: ['2x2', '2x1'] })]
    const wrapper = await holdOnScreen(alice.id)

    const element = stretch(wrapper, alice.id, 'b', { x: 96, y: 500 }, { x: 96, y: 395 })
    await nextTick()
    expect(resizing(wrapper)?.props('label')).toBe('2 × 1')
    expect(cells(wrapper)).toMatchObject({
      [alice.id]: 'left: 5px; top: 215px; width: 158px; height: 95px;',
      [a.id]: 'left: 173px; top: 215px; width: 74px; height: 95px;',
      [b.id]: 'left: 257px; top: 215px; width: 74px; height: 95px;',
      [c.id]: 'left: 5px; top: 320px; width: 74px; height: 95px;',
      [d.id]: 'left: 89px; top: 320px; width: 74px; height: 95px;',
      [e.id]: 'left: 173px; top: 320px; width: 74px; height: 95px;',
      [f.id]: 'left: 257px; top: 320px; width: 74px; height: 95px;',
    })
    pointer(element, 'pointerup', 96, 395)
    await nextTick()
    expect(myApps.resizeTile).toHaveBeenCalledExactlyOnceWith(alice.id, expect.objectContaining({ item: expect.objectContaining({ r: 2, c: 0, w: 2, h: 1 }) }))
  })

  it('shows Page full when the page, not the shape list, is the limit', async () => {
    const alice = app(X, 'Alice', { p: 0, r: 2, c: 0, w: 2, h: 2 }, 'main')
    const icon = (r: number, c: number) => app(`https://${r}${c}.example/`, `${r}${c}`, { p: 0, r, c, w: 1, h: 1 })
    const beside = [icon(2, 2), icon(2, 3), icon(3, 2), icon(3, 3)]
    tiles.value = [catalog, alice, ...beside]
    widgets.views = [view(X, 'main', { sizes: ['2x2', '4x2'] })]
    const wrapper = await holdOnScreen(alice.id)

    let element = stretch(wrapper, alice.id, 'br', { x: 180, y: 500 }, { x: 264, y: 500 })
    await nextTick()
    expect(resizing(wrapper)?.props('label')).toBe('2 × 2')
    pointer(element, 'pointerup', 264, 500)
    await nextTick()

    tiles.value = [catalog, alice, ...beside, ...[0, 1, 2, 3].flatMap(c => [icon(4, c), icon(5, c)])]
    await nextTick()
    element = stretch(wrapper, alice.id, 'br', { x: 180, y: 500 }, { x: 340, y: 500 })
    await nextTick()
    expect(resizing(wrapper)?.props('label')).toBe('2 × 2 · Page full')
    pointer(element, 'pointerup', 340, 500)
    await nextTick()
    expect(myApps.resizeTile).not.toHaveBeenCalled()
  })

  it('turns an icon into its default widget by a corner', async () => {
    const b = app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })
    const c = app('https://c.example/', 'C', { p: 0, r: 2, c: 2, w: 1, h: 1 })
    tiles.value = [catalog, swapSpace, b, c]
    offerDefaultWidget({ widgets: [price, { id: 'other', sizes: ['2x1'] } as WidgetFile['widgets'][number]] })
    const wrapper = await holdOnScreen(b.id)

    const element = stretch(wrapper, b.id, 'br', { x: 170, y: 380 }, { x: 264, y: 500 })
    await nextTick()
    expect(resizing(wrapper)?.props('label')).toBe('2 × 2')
    expect(widgets.previewView).toHaveBeenLastCalledWith(B, price)
    expect(preview(wrapper).findComponent({ name: 'MiniAppWidget' }).props()).toMatchObject({ shape: '2x2', view: expect.objectContaining({ widgetId: 'price' }) })
    expect(cells(wrapper)[c.id]).toBe('left: 257px; top: 215px; width: 74px; height: 95px;')
    expect(impact).toHaveBeenCalledOnce()

    pointer(element, 'pointerup', 264, 500)
    await flushPromises()
    expect(widgets.addRefusal).toHaveBeenCalledWith(B)
    expect(myApps.setTileShape).toHaveBeenCalledExactlyOnceWith(b.id, { widget: { scope: B, widgetId: 'price' }, shape: { w: 2, h: 2 } })
    expect(myApps.resizeTile).not.toHaveBeenCalled()
    expect(cells(wrapper)[b.id]).toBe('left: 89px; top: 215px; width: 158px; height: 200px;')
    expect(holdCard(wrapper).exists()).toBe(false)
    expect(frames(wrapper).map(frame => [frame.element.closest('[data-tile]'), frame.props('icon'), frame.props('handles')])).toEqual([[cell(wrapper, b.id).element, false, true]])
    expect(setToast).not.toHaveBeenCalled()
  })

  it('puts a widget grown from an icon\'s top-left corner where the frame showed it', async () => {
    const d = app(B, 'B', { p: 0, r: 4, c: 1, w: 1, h: 1 })
    tiles.value = [catalog, swapSpace, d]
    offerDefaultWidget({ widgets: [price] })
    myApps.resizeTile.mockImplementation((_id, result) => {
      commitTo(result.items)
      return undefined
    })
    const wrapper = await holdOnScreen(d.id)

    const element = stretch(wrapper, d.id, 'tl', { x: 103, y: 507 }, { x: 22, y: 405 })
    await nextTick()
    expect(resizing(wrapper)?.props('label')).toBe('2 × 2')
    expect(cells(wrapper)[d.id]).toBe('left: 5px; top: 320px; width: 158px; height: 200px;')
    pointer(element, 'pointerup', 22, 405)
    await flushPromises()
    expect(myApps.setTileShape).toHaveBeenCalledExactlyOnceWith(d.id, { widget: { scope: B, widgetId: 'price' }, shape: { w: 2, h: 2 } })
    expect(myApps.resizeTile).toHaveBeenCalledExactlyOnceWith(d.id, expect.objectContaining({ item: expect.objectContaining({ r: 3, c: 0, w: 2, h: 2 }) }))
    expect(cells(wrapper)[d.id]).toBe('left: 5px; top: 320px; width: 158px; height: 200px;')
    expect(frames(wrapper).map(frame => frame.element.closest('[data-tile]'))).toEqual([cell(wrapper, d.id).element])
  })

  it('keeps an icon that has no room for its widget where the frame shows it, and adds no widget', async () => {
    const b = app(B, 'B', { p: 0, r: 1, c: 0, w: 1, h: 1 })
    const c = app('https://c.example/', 'C', { p: 0, r: 4, c: 2, w: 1, h: 1 })
    tiles.value = [{ ...catalog, r: 2 }, b, c, extra('https://d.example/', 'rates', { p: 0, r: 4, c: 0, w: 2, h: 1 })]
    offerDefaultWidget({ widgets: [{ id: 'tall', sizes: ['2x3'] } as WidgetFile['widgets'][number]] })
    const wrapper = await holdOnScreen(b.id)

    const element = stretch(wrapper, b.id, 'tl', { x: 17, y: 190 }, { x: 306, y: 640 })
    await nextTick()
    expect(resizing(wrapper)?.props('label')).toBe('Icon')
    expect(preview(wrapper).findComponent({ name: 'MyAppsAppTile' }).props('name')).toBe('B')
    expect(cells(wrapper)[b.id]).toBe('left: 5px; top: 110px; width: 74px; height: 95px;')
    pointer(element, 'pointerup', 306, 640)
    await flushPromises()
    expect(widgets.addRefusal).not.toHaveBeenCalled()
    expect(myApps.setTileShape).not.toHaveBeenCalled()
    expect(myApps.resizeTile).not.toHaveBeenCalled()
    expect(cells(wrapper)[b.id]).toBe('left: 5px; top: 110px; width: 74px; height: 95px;')
  })

  it('tells each hold frame how far its tile is from the sides of the page, also after a resize', async () => {
    const alice = app(X, 'Alice', { p: 0, r: 2, c: 2, w: 2, h: 2 }, 'main')
    tiles.value = [catalog, swapSpace, alice]
    widgets.views = [view(X, 'main', { sizes: ['2x2', '4x2'] })]
    myApps.resizeTile.mockImplementation((_id, result) => {
      commitTo(result.items)
      return undefined
    })
    const wrapper = await holdOnScreen(alice.id)
    expect(frames(wrapper).map(frame => frame.props('screenGap'))).toEqual([{ left: 185, right: 47 }])

    const element = stretch(wrapper, alice.id, 'l', { x: 180, y: 400 }, { x: 12, y: 400 })
    pointer(element, 'pointerup', 12, 400)
    await nextTick()
    await nextTick()
    expect(cells(wrapper)[alice.id]).toBe('left: 5px; top: 215px; width: 326px; height: 200px;')
    expect(frames(wrapper).map(frame => frame.props('screenGap'))).toEqual([{ left: 17, right: 47 }])

    await more(wrapper, swapSpace.id).trigger('click')
    expect(frames(wrapper).map(frame => frame.props('screenGap'))).toEqual([{ left: 17, right: 299 }])
  })

  it('grows an icon back into its own widget at the limit while that widget waits behind Undo', async () => {
    const b = app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })
    tiles.value = [catalog, swapSpace, b]
    offerDefaultWidget({ widgets: [price] })
    widgets.addRefusal.mockReturnValue('my_apps_full')
    widgets.isOnHome.mockImplementation((scope, widgetId) => scope === B && widgetId === 'price')
    const wrapper = await holdOnScreen(b.id)

    const element = stretch(wrapper, b.id, 'br', { x: 170, y: 380 }, { x: 264, y: 500 })
    pointer(element, 'pointerup', 264, 500)
    await flushPromises()
    expect(setToast).not.toHaveBeenCalled()
    expect(myApps.setTileShape).toHaveBeenCalledExactlyOnceWith(b.id, { widget: { scope: B, widgetId: 'price' }, shape: { w: 2, h: 2 } })
  })

  it('keeps the icon and says why when My Apps takes no more widgets, and keeps it quietly when the user declines', async () => {
    const b = app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })
    tiles.value = [catalog, swapSpace, b]
    offerDefaultWidget({ widgets: [price] })
    widgets.addRefusal.mockReturnValueOnce('my_apps_full')
    const wrapper = await holdOnScreen(b.id)

    let element = stretch(wrapper, b.id, 'br', { x: 170, y: 380 }, { x: 264, y: 500 })
    pointer(element, 'pointerup', 264, 500)
    await flushPromises()
    expect(setToast).toHaveBeenCalledExactlyOnceWith({ message: 'My Apps holds at most 10 widgets', type: 'warning', position: 'bottom', positionAnchor: 'my-apps-dots', htmlAttributes: { 'data-hold-ui': '' } })
    expect(myApps.setTileShape).not.toHaveBeenCalled()
    expect(cells(wrapper)[b.id]).toBe('left: 89px; top: 215px; width: 74px; height: 95px;')

    setToast.mockClear()
    myApps.setTileShape.mockReset()
    myApps.setTileShape.mockResolvedValue({ done: false })
    element = stretch(wrapper, b.id, 'br', { x: 170, y: 380 }, { x: 264, y: 500 })
    pointer(element, 'pointerup', 264, 500)
    await flushPromises()
    expect(myApps.setTileShape).toHaveBeenCalledOnce()
    expect(myApps.resizeTile).not.toHaveBeenCalled()
    expect(setToast).not.toHaveBeenCalled()
    expect(cells(wrapper)[b.id]).toBe('left: 89px; top: 215px; width: 74px; height: 95px;')
    expect(frames(wrapper).map(frame => frame.element.closest('[data-tile]'))).toEqual([cell(wrapper, b.id).element])
  })

  it('turns a widget back into an icon below two columns, with Undo', async () => {
    const alice = app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')
    tiles.value = [catalog, swapSpace, alice]
    widgets.views = [view(X, 'main', { sizes: ['2x2'] })]
    widgets.widgetFiles.set(X, { widgets: [{ id: 'main', sizes: ['2x2'] } as WidgetFile['widgets'][number]] })
    myApps.resizeTile.mockImplementation((id, result) => {
      commitTo(result.items, tile => tile.id === id && tile.kind === 'app' ? { kind: 'app', id: tile.id, appUrl: tile.appUrl, name: tile.name, p: tile.p, r: tile.r, c: tile.c, w: 1, h: 1 } : tile)
      widgets.views = []
      return 5
    })
    const wrapper = await holdOnScreen(alice.id)

    const element = stretch(wrapper, alice.id, 'br', { x: 264, y: 500 }, { x: 130, y: 500 })
    await nextTick()
    expect(resizing(wrapper)?.props('label')).toBe('Icon')
    expect(preview(wrapper).findComponent({ name: 'MyAppsAppTile' }).props('name')).toBe('Alice')
    expect(cells(wrapper)[alice.id]).toBe('left: 89px; top: 215px; width: 74px; height: 95px;')

    pointer(element, 'pointerup', 130, 500)
    await nextTick()
    expect(myApps.resizeTile).toHaveBeenCalledExactlyOnceWith(alice.id, expect.objectContaining({ item: expect.objectContaining({ r: 2, c: 1, w: 1, h: 1 }) }))
    expect(setToast).toHaveBeenCalledExactlyOnceWith({
      message: 'Alice is an icon again',
      subtitle: 'Hold it to pick a widget any time',
      duration: 4000,
      position: 'bottom',
      positionAnchor: 'my-apps-dots',
      htmlAttributes: { 'data-hold-ui': '' },
      action: { label: 'Undo', run: expect.any(Function) },
      onDidDismiss: expect.any(Function),
    })
    const [toast] = setToast.mock.calls[0]! as [Required<Toast>]
    const shown = document.body.appendChild(document.createElement('ion-toast'))
    for (const [name, value] of Object.entries(toast.htmlAttributes))
      shown.setAttribute(name, value)
    shown.addEventListener('click', () => toast.action.run())
    pointer(shown, 'pointerdown', 180, 690)
    pointer(shown, 'pointerup', 180, 690)
    shown.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
    shown.remove()
    expect(myApps.undo).toHaveBeenCalledExactlyOnceWith(5)
    toast.onDidDismiss()
    expect(myApps.flushHeld).toHaveBeenCalledExactlyOnceWith(5)
    await nextTick()
    await nextTick()
    expect(frames(wrapper).map(frame => [frame.element.closest('[data-tile]'), frame.props('icon'), frame.props('handles')])).toEqual([[cell(wrapper, alice.id).element, true, true]])
    expect(holdCard(wrapper).exists()).toBe(false)
    expect(widgets.discover).not.toHaveBeenCalled()
  })

  it('gives the catalog its shapes, including 1x1', async () => {
    tiles.value = [catalog, swapSpace]
    const wrapper = await holdOnScreen('catalog')

    const element = stretch(wrapper, 'catalog', 'br', { x: 348, y: 290 }, { x: 264, y: 290 })
    await nextTick()
    expect(resizing(wrapper)?.props('label')).toBe('4 × 2')
    const steps: Array<[number, number, string, string]> = [
      [180, 290, '2 × 2', 'left: 5px; top: 5px; width: 158px; height: 200px;'],
      [180, 395, '2 × 3', 'left: 5px; top: 5px; width: 158px; height: 305px;'],
      [40, 185, 'Icon', 'left: 5px; top: 5px; width: 74px; height: 95px;'],
    ]
    for (const [x, y, label, box] of steps) {
      pointer(element, 'pointermove', x, y)
      await nextTick()
      expect(resizing(wrapper)?.props('label')).toBe(label)
      expect(cells(wrapper).catalog).toBe(box)
    }
    expect(preview(wrapper).findComponent({ name: 'MyAppsCatalogTile' }).props()).toMatchObject({ w: 1, h: 1 })
    pointer(element, 'pointerup', 40, 185)
    await nextTick()
    expect(myApps.resizeTile).toHaveBeenCalledExactlyOnceWith('catalog', expect.objectContaining({ item: expect.objectContaining({ r: 0, c: 0, w: 1, h: 1 }) }))
  })

  it('gives an app no handles while widgets are off, or while its default widget has a tile of its own', async () => {
    const b = app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })
    tiles.value = [catalog, swapSpace, b, extra(B, 'price', { p: 0, r: 4, c: 0, w: 2, h: 2 })]
    widgets.views = [view(B, 'price')]
    offerDefaultWidget({ widgets: [price] })
    const wrapper = await holdOnScreen(b.id)
    expect(cell(wrapper, b.id).find('[data-handle]').exists()).toBe(false)

    tiles.value = [catalog, swapSpace, b]
    widgets.views = []
    await nextTick()
    expect(cell(wrapper, b.id).find('[data-handle]').exists()).toBe(true)
    widgets.active = false
    await nextTick()
    expect(cell(wrapper, b.id).find('[data-handle]').exists()).toBe(false)
  })

  it('ends a resize whose widget the Mini App removed', async () => {
    const alice = app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')
    const chart = extra(X, 'chart', { p: 0, r: 4, c: 0, w: 4, h: 1 })
    tiles.value = [catalog, swapSpace, alice, chart]
    widgets.views = [view(X, 'main', { sizes: ['2x2', '3x2'] }), view(X, 'chart', { size: '4x1', sizes: ['4x1', '4x2'] })]
    const grab = shallowReactive<MyAppsGrab>({})
    const { wrapper } = render({ frame: false, grab })
    await nextTick()
    layOut()
    await more(wrapper, chart.id).trigger('click')

    let element = stretch(wrapper, chart.id, 'b', { x: 180, y: 605 }, { x: 180, y: 710 })
    await nextTick()
    expect(resizing(wrapper)?.props('label')).toBe('4 × 2')
    expect(grab.owner).toBe(0)
    tiles.value = [catalog, swapSpace, alice]
    widgets.views = [view(X, 'main', { sizes: ['2x2', '3x2'] })]
    await nextTick()
    await nextTick()
    expect(resizing(wrapper)).toBeUndefined()
    expect(preview(wrapper).exists()).toBe(false)
    expect(grab.owner).toBeUndefined()
    pointer(element, 'pointerup', 180, 710)
    expect(myApps.resizeTile).not.toHaveBeenCalled()

    await more(wrapper, alice.id).trigger('click')
    element = stretch(wrapper, alice.id, 'br', { x: 264, y: 500 }, { x: 348, y: 500 })
    await nextTick()
    expect(resizing(wrapper)?.props('label')).toBe('3 × 2')
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 0, r: 2, c: 1, w: 1, h: 1 })]
    widgets.views = []
    await nextTick()
    await nextTick()
    expect(resizing(wrapper)).toBeUndefined()
    expect(preview(wrapper).exists()).toBe(false)
    expect(cells(wrapper)[alice.id]).toBe('left: 89px; top: 215px; width: 74px; height: 95px;')
    pointer(element, 'pointerup', 348, 500)
    expect(myApps.resizeTile).not.toHaveBeenCalled()
  })
})

describe('the Widgets sheet', () => {
  const B = 'https://b.example/'

  type Wrapper = ReturnType<typeof render>['wrapper']

  function definition(id: string, sizes: WidgetDefinition['sizes'], extra: Partial<WidgetDefinition> = {}): WidgetDefinition {
    return { id, name: `${id} widget`, sizes, content: { value: { text: id }, tone: 'neutral', rows: [] }, translations: {}, ...extra }
  }

  function offer(scope: string, file: WidgetFile) {
    widgets.widgetFiles.set(scope, file)
    widgets.discover.mockImplementation((url: string) => Promise.resolve(url === scope ? { ok: true, value: { scope, file } } : { ok: false }))
  }

  function commitTo(items: GridItem[], change: (tile: Tile) => Tile = tile => tile) {
    tiles.value = tiles.value.map((tile) => {
      const item = items.find(it => it.id === tile.id)
      return item ? change({ ...tile, r: item.r, c: item.c, w: item.w, h: item.h }) : tile
    })
  }

  async function openSheet(id: string, options: Parameters<typeof render>[0] = {}) {
    const { wrapper } = render(options)
    await nextTick()
    await more(wrapper, id).trigger('click')
    await flushPromises()
    holdCard(wrapper).vm.$emit('widgets')
    await flushPromises()
    return wrapper
  }

  const sheet = (wrapper: Wrapper) => wrapper.find('[data-testid="my-apps-widgets-sheet"]')
  const entries = (wrapper: Wrapper) => wrapper.findAll('[data-testid="widgets-sheet-entry"]').map(entry => entry.attributes('aria-label'))
  const entry = (wrapper: Wrapper, label: string) => wrapper.findAll('[data-testid="widgets-sheet-entry"]').find(it => it.attributes('aria-label') === label)!
  const card = (wrapper: Wrapper, label: string) => entry(wrapper, label).element.closest('li')!
  const inSheet = (wrapper: Wrapper, name: string) => wrapper.findAllComponents({ name }).filter(found => sheet(wrapper).element.contains(found.element))
  const metas = (wrapper: Wrapper) => wrapper.findAll('[data-testid="widgets-sheet-meta"]').map(meta => meta.text())
  const sections = (wrapper: Wrapper) => sheet(wrapper).findAll('section').map(section => ({
    header: section.find('header').exists() ? section.get('header').findAll('h3, p, span, button').map(part => part.text()) : undefined,
    entries: section.findAll('[data-testid="widgets-sheet-entry"]').map(entry => entry.attributes('aria-label')),
  }))
  const headers = (wrapper: Wrapper) => sections(wrapper).map(section => section.header)
  const refusalLines = (wrapper: Wrapper) => wrapper.findAll('[data-testid="widgets-sheet-refusal"]').map(line => line.text())

  beforeEach(() => {
    myApps.setTileShape.mockReset()
    myApps.addWidgetTile.mockReset()
  })

  it('lists each widget once with its description, then its shapes, with Icon last for the app tile', async () => {
    const b = app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })
    tiles.value = [catalog, swapSpace, b]
    const price = definition('price', ['4x1', '2x2'], { description: 'The NIM rate' })
    const chart = definition('chart', ['2x1'])
    offer(B, { widgets: [price, chart] })
    widgets.addRefusal.mockReturnValue('my_apps_full')
    const wrapper = await openSheet(b.id)

    expect(holdCard(wrapper).exists()).toBe(false)
    expect(wrapper.get('[data-testid="widgets-sheet-title"]').text()).toBe('B widgets')
    expect(wrapper.get('[data-testid="widgets-sheet-subtitle"]').text()).toBe('Live now · tap one to add it to your page')
    expect(sections(wrapper)).toEqual([
      { header: ['price widget', 'The NIM rate'], entries: ['price widget, 2 by 2', 'price widget, 4 by 1'] },
      { header: ['chart widget'], entries: ['chart widget, 2 by 1'] },
      { header: undefined, entries: ['Icon, 1 by 1, on your page'] },
    ])
    expect(metas(wrapper)).toEqual(['2 × 2', '4 × 1', '2 × 1', '1 × 1 · Just the app'])
    expect(card(wrapper, 'price widget, 2 by 2').textContent!.trim()).toBe('2 × 2')
    expect(card(wrapper, 'Icon, 1 by 1, on your page').textContent).toContain('Icon')
    expect(refusalLines(wrapper)).toEqual(['My Apps holds at most 10 widgets'])
    expect(widgets.previewView).toHaveBeenCalledWith(B, price)
    expect(widgets.previewView).toHaveBeenCalledWith(B, chart)
    const previews = inSheet(wrapper, 'MiniAppWidget')
    expect(previews.map(preview => [preview.props('view').widgetId, preview.props('shape'), preview.props('preview'), preview.props('rowHeight')])).toEqual([
      ['price', '2x2', true, 105],
      ['price', '4x1', true, 105],
      ['chart', '2x1', true, 105],
    ])
    expect((previews[1]!.element.parentElement as HTMLElement).style.cssText).toBe('width: 326px; height: 95px; transform: scale(0.9);')
    expect((previews[1]!.element.parentElement!.parentElement as HTMLElement).style.borderRadius).toBe('18px')
    expect(inSheet(wrapper, 'MyAppsAppTile')[0]!.props()).toMatchObject({ name: 'B', icon: `${B}logo.png` })
    expect((inSheet(wrapper, 'MyAppsAppTile')[0]!.element.parentElement!.parentElement as HTMLElement).style.borderRadius).toBe('16px')
    expect(widgets.observe).toHaveBeenCalledOnce()
    expect(flags.refreshBlockedWidgetOrigins).toHaveBeenCalledOnce()
    expect(widgets.loadPreviewImages).toHaveBeenCalledExactlyOnceWith([B])
  })

  it('offers Add on an icon for each widget not in My Apps, and adds it as its own card with the scope only the sheet found', async () => {
    const b = app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })
    tiles.value = [catalog, swapSpace, b, extra(B, 'chart', { p: 0, r: 4, c: 0, w: 2, h: 1 })]
    widgets.views = [view(B, 'chart', { size: '2x1', sizes: ['2x1'] })]
    const price = definition('price', ['2x2', '4x1'])
    const rates = definition('rates', ['4x1'])
    offer(B, { widgets: [price, definition('chart', ['2x1']), rates] })
    widgets.discover.mockImplementationOnce(() => Promise.resolve({ ok: false }))
    myApps.addWidgetTile.mockResolvedValue({ added: false })
    const wrapper = await openSheet(b.id)

    expect(widgets.discover).toHaveBeenCalledTimes(2)
    expect(headers(wrapper)).toEqual([['price widget', 'Add'], ['chart widget', 'On your page'], ['rates widget', 'Add'], undefined])
    await sheet(wrapper).get('header button[aria-label="Add rates widget to My Apps"]').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent({ name: 'MyAppsWidgetsSheet' }).emitted('add')).toEqual([[{ scope: B, definition: rates }]])
    expect(myApps.addWidgetTile).toHaveBeenCalledExactlyOnceWith(B, B, rates, undefined)
    expect(myApps.setTileShape).not.toHaveBeenCalled()
  })

  it.each([
    ['an app card', 'app'],
    ['an extra card', 'extra'],
  ])('adds another widget as its own card in the tapped shape from %s, with room whatever this page has', async (_card, held) => {
    const alice = app(X, 'Alice', { p: 0, r: 2, c: 0, w: 2, h: 2 }, 'main')
    const orders = extra(X, 'orders', { p: 0, r: 2, c: 2, w: 2, h: 1 })
    const icons = [[3, 2], [3, 3]].map(([r, c], i) => app(`https://${i}.example/`, `${i}`, { p: 0, r: r!, c: c!, w: 1, h: 1 }))
    tiles.value = [catalog, alice, orders, ...icons, extra('https://w.example/', 'wide', { p: 0, r: 4, c: 0, w: 4, h: 2 })]
    widgets.views = [view(X, 'main', { sizes: ['2x2'] }), view(X, 'orders', { size: '2x1', sizes: ['2x1'] })]
    const more = definition('more', ['2x1', '4x2'])
    offer(X, { widgets: [definition('main', ['2x2']), definition('orders', ['2x1']), more] })
    myApps.addWidgetTile.mockResolvedValue({ added: false })
    const wrapper = await openSheet(held === 'app' ? alice.id : orders.id)

    expect(wrapper.get('[data-testid="widgets-sheet-subtitle"]').text()).toBe('Live now · tap to resize or add another')
    expect(entries(wrapper)).toEqual(expect.arrayContaining(['Add more widget, 2 by 1', 'Add more widget, 4 by 2']))
    expect(card(wrapper, 'Add more widget, 4 by 2').textContent!.trim()).toBe('4 × 2')
    expect(card(wrapper, 'Add more widget, 4 by 2').querySelector('.opacity-40')).toBeNull()
    await entry(wrapper, 'Add more widget, 4 by 2').trigger('click')
    await flushPromises()
    const shown = wrapper.findComponent({ name: 'MyAppsWidgetsSheet' })
    expect(shown.emitted('add')).toEqual([[{ scope: X, definition: more, shape: { w: 4, h: 2 } }]])
    expect(shown.emitted('pick')).toBeUndefined()
    expect(myApps.addWidgetTile).toHaveBeenCalledExactlyOnceWith(X, X, more, { w: 4, h: 2 })
    expect(myApps.setTileShape).not.toHaveBeenCalled()
    expect(setToast).not.toHaveBeenCalled()
  })

  it('offers Add for a widget that is stored but on no tile, and Add and the tap send the same add', async () => {
    const alice = app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')
    tiles.value = [catalog, swapSpace, alice]
    widgets.views = [view(X, 'main', { sizes: ['2x2'] })]
    const more = definition('more', ['4x1'])
    offer(X, { widgets: [definition('main', ['2x2']), more] })
    widgets.isOnHome.mockImplementation((scope, widgetId) => scope === X && widgetId === 'more')
    myApps.addWidgetTile.mockResolvedValue({ added: false })
    const wrapper = await openSheet(alice.id)

    expect(headers(wrapper)).toEqual([['main widget'], ['more widget', 'Add'], undefined])
    await sheet(wrapper).get('header button[aria-label="Add more widget to My Apps"]').trigger('click')
    await flushPromises()
    await entry(wrapper, 'Add more widget, 4 by 1').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent({ name: 'MyAppsWidgetsSheet' }).emitted('add')).toEqual([
      [{ scope: X, definition: more }],
      [{ scope: X, definition: more, shape: { w: 4, h: 1 } }],
    ])
  })

  it('does not add from the sheet while it closes after an add', async () => {
    const alice = app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')
    tiles.value = [catalog, swapSpace, alice]
    widgets.views = [view(X, 'main', { sizes: ['2x2'] })]
    const more = definition('more', ['2x1', '4x1'])
    offer(X, { widgets: [definition('main', ['2x2']), more] })
    myApps.addWidgetTile.mockImplementation(async () => {
      tiles.value = [...tiles.value, extra(X, 'more', { p: 0, r: 4, c: 0, w: 4, h: 1 })]
      widgets.views = [...widgets.views, view(X, 'more', { size: '4x1', sizes: ['2x1', '4x1'] })]
      return { added: true }
    })
    const wrapper = await openSheet(alice.id)

    await entry(wrapper, 'Add more widget, 4 by 1').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent({ name: 'MyAppsHoldFrame' }).exists()).toBe(false)
    wrapper.findComponent({ name: 'MyAppsWidgetsSheet' }).vm.$emit('add', { scope: X, definition: more, shape: { w: 2, h: 1 } })
    await flushPromises()
    expect(myApps.addWidgetTile).toHaveBeenCalledExactlyOnceWith(X, X, more, { w: 4, h: 1 })
  })

  it('marks the current shape On your page', async () => {
    const alice = app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')
    const second = extra(X, 'more', { p: 0, r: 4, c: 0, w: 4, h: 1 })
    tiles.value = [catalog, swapSpace, alice, second]
    widgets.views = [view(X, 'main', { sizes: ['2x2', '4x2'] }), view(X, 'more', { size: '4x1', sizes: ['4x1'] })]
    offer(X, { widgets: [definition('main', ['2x2', '4x2']), definition('more', ['4x1'])] })
    const wrapper = await openSheet(alice.id)

    expect(holdCard(wrapper).exists()).toBe(false)
    expect(wrapper.get('[data-testid="widgets-sheet-subtitle"]').text()).toBe('Live now · tap one to change the size')
    expect(entries(wrapper)).toEqual(['main widget, 2 by 2, on your page', 'main widget, 4 by 2', 'more widget, 4 by 1, on your page', 'Icon, 1 by 1'])
    expect(headers(wrapper)).toEqual([['main widget'], ['more widget', 'On your page'], undefined])
    expect(card(wrapper, 'main widget, 2 by 2, on your page').textContent).toContain('On your page')
    expect(card(wrapper, 'main widget, 2 by 2, on your page').querySelector('.ring-sky')).not.toBeNull()
    expect(card(wrapper, 'main widget, 4 by 2').textContent).not.toContain('On your page')
    expect(card(wrapper, 'main widget, 4 by 2').querySelector('.ring-sky')).toBeNull()
    expect(card(wrapper, 'more widget, 4 by 1, on your page').textContent).not.toContain('On your page')

    const elsewhere = entry(wrapper, 'more widget, 4 by 1, on your page')
    expect(elsewhere.attributes('aria-disabled')).toBe('true')
    await elsewhere.trigger('click')
    await flushPromises()
    expect(sheet(wrapper).exists()).toBe(true)

    await entry(wrapper, 'main widget, 2 by 2, on your page').trigger('click')
    await flushPromises()
    expect(sheet(wrapper).exists()).toBe(false)
    expect(myApps.setTileShape).not.toHaveBeenCalled()
    expect(wrapper.findComponent({ name: 'MyAppsHoldFrame' }).exists()).toBe(false)
  })

  it('dims shapes with no room and explains why above the sheet', async () => {
    const alice = app(X, 'Alice', { p: 0, r: 2, c: 0, w: 2, h: 2 }, 'main')
    const icons = [[2, 2], [2, 3], [3, 2], [3, 3]].map(([r, c], i) => app(`https://${i}.example/`, `${i}`, { p: 0, r: r!, c: c!, w: 1, h: 1 }))
    tiles.value = [catalog, alice, ...icons, extra('https://w.example/', 'wide', { p: 0, r: 4, c: 0, w: 4, h: 2 })]
    widgets.views = [view(X, 'main', { sizes: ['2x2', '4x2'] })]
    offer(X, { widgets: [definition('main', ['2x2', '4x2'], { description: 'Your orders' })] })
    const wrapper = await openSheet(alice.id)

    expect(entries(wrapper)).toEqual(['main widget, 2 by 2, on your page', 'main widget, 4 by 2, no room on this page', 'Icon, 1 by 1'])
    expect(metas(wrapper)).toEqual(['2 × 2', '4 × 2 · No room on this page', '1 × 1 · Just the app'])
    expect(headers(wrapper)).toEqual([['main widget', 'Your orders'], undefined])
    expect(card(wrapper, 'main widget, 4 by 2, no room on this page').querySelector('.opacity-40')).not.toBeNull()
    const dimmed = entry(wrapper, 'main widget, 4 by 2, no room on this page')
    expect(dimmed.attributes('aria-disabled')).toBeUndefined()
    await dimmed.trigger('click')
    await flushPromises()
    expect(setToast).toHaveBeenCalledExactlyOnceWith({
      message: 'No room for 4 × 2 on this page',
      subtitle: 'Move or remove an app, or pick a smaller size',
      type: 'warning',
      position: 'bottom',
      positionAnchor: 'my-apps-widgets-sheet-top',
      htmlAttributes: { 'data-hold-ui': '' },
    })
    expect(sheet(wrapper).find('#my-apps-widgets-sheet-top').exists()).toBe(true)
    expect(myApps.setTileShape).not.toHaveBeenCalled()
    expect(sheet(wrapper).exists()).toBe(true)
    expect(wrapper.find('[data-testid="portal"][data-to="ion-app"] [data-testid="my-apps-widgets-sheet"]').exists()).toBe(true)
    expect(sheet(wrapper).attributes('style')).toContain('z-index: 50001')
    expect(wrapper.get('[data-testid="widgets-sheet-overlay"]').attributes('style')).toContain('z-index: 50000')

    expect(clearToast).not.toHaveBeenCalledWith('No room for 4 × 2 on this page')
    await wrapper.get('[data-testid="widgets-sheet-close"]').trigger('click')
    await flushPromises()
    expect(clearToast).toHaveBeenCalledWith('No room for 4 × 2 on this page')
  })

  it('offers a size that has room once the icons close up, and picks it', async () => {
    const icon = (r: number, c: number) => app(`https://${r}${c}.example/`, `${r}${c}`, { p: 0, r, c, w: 1, h: 1 })
    tiles.value = [catalog, app(X, 'Alice', { p: 0, r: 2, c: 0, w: 4, h: 2 }, 'main'), icon(4, 0), icon(5, 3)]
    myApps.setTileShape.mockResolvedValue({ done: false })
    const wrapper = await openSheet('catalog')

    expect(entries(wrapper)).toContain('Catalog, 4 by 3')
    await entry(wrapper, 'Catalog, 4 by 3').trigger('click')
    await flushPromises()
    expect(myApps.setTileShape).toHaveBeenCalledExactlyOnceWith('catalog', { shape: { w: 4, h: 3 } })
    expect(setToast).not.toHaveBeenCalled()
  })

  it('changes the tile to a picked shape and offers Undo', async () => {
    const b = app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })
    const c = app('https://c.example/', 'C', { p: 0, r: 2, c: 2, w: 1, h: 1 })
    tiles.value = [catalog, swapSpace, b, c]
    const price = definition('price', ['2x2', '4x1'])
    offer(B, { widgets: [price] })
    myApps.setTileShape.mockImplementation(async (id, { widget, shape }) => {
      commitTo(sizeOut(tiles.value, id, shape, 6, widgets.active)!, tile => tile.id === id && tile.kind === 'app' ? { ...tile, widget } : tile)
      widgets.views = [view(B, 'price', { sizes: price.sizes })]
      return { done: true, undoToken: 9 }
    })
    const wrapper = await openSheet(b.id)

    await entry(wrapper, 'price widget, 2 by 2').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent({ name: 'MyAppsWidgetsSheet' }).emitted('pick')).toEqual([[{ widget: { scope: B, widgetId: 'price' }, shape: { w: 2, h: 2 }, name: 'price widget' }]])
    expect(wrapper.findComponent({ name: 'MyAppsWidgetsSheet' }).emitted('add')).toBeUndefined()
    expect(myApps.setTileShape).toHaveBeenCalledExactlyOnceWith(b.id, { widget: { scope: B, widgetId: 'price' }, shape: { w: 2, h: 2 } })
    expect(sheet(wrapper).exists()).toBe(false)
    expect(cells(wrapper)[b.id]).toBe('left: 89px; top: 215px; width: 158px; height: 200px;')
    expect(cells(wrapper)[c.id]).toBe('left: 257px; top: 215px; width: 74px; height: 95px;')
    expect(holdCard(wrapper).exists()).toBe(false)
    expect(wrapper.findAllComponents({ name: 'MyAppsHoldFrame' }).map(frame => frame.element.closest('[data-tile]'))).toEqual([cell(wrapper, b.id).element])
    expect(setToast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      message: 'B is now a widget',
      subtitle: 'Drag a corner to resize it',
      duration: 4000,
      position: 'bottom',
      positionAnchor: 'my-apps-dots',
    }))
    const toast = setToast.mock.calls[0]![0]
    toast.action.run()
    expect(myApps.undo).toHaveBeenCalledExactlyOnceWith(9)
    toast.onDidDismiss()
    expect(myApps.flushHeld).toHaveBeenCalledExactlyOnceWith(9)
  })

  it('adds a second widget of the app from the Add in its header', async () => {
    const alice = app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')
    tiles.value = [catalog, swapSpace, alice]
    widgets.views = [view(X, 'main', { sizes: ['2x2'] })]
    const second = definition('more', ['4x1'], { description: 'Orders and more' })
    offer(X, { widgets: [definition('main', ['2x2']), second] })
    const orders = extra(X, 'more', { p: 0, r: 4, c: 0, w: 4, h: 1 })
    let added = () => {}
    myApps.addWidgetTile.mockImplementation(() => new Promise((resolve) => {
      added = () => {
        tiles.value = [...tiles.value, orders]
        widgets.views = [...widgets.views, view(X, 'more', { size: '4x1', sizes: ['4x1'] })]
        resolve({ added: true })
      }
    }))
    const wrapper = await openSheet(alice.id)

    expect(headers(wrapper)).toEqual([['main widget'], ['more widget', 'Orders and more', 'Add'], undefined])
    const add = sheet(wrapper).get('header button[aria-label="Add more widget to My Apps"]')
    await add.trigger('click')
    await add.trigger('click')
    expect(myApps.addWidgetTile).toHaveBeenCalledExactlyOnceWith(X, X, second, undefined)
    added()
    await flushPromises()
    await new Promise(resolve => setTimeout(resolve))
    expect(sheet(wrapper).exists()).toBe(false)
    expect(wrapper.findComponent({ name: 'MyAppsHoldFrame' }).exists()).toBe(false)
    expect(document.activeElement).toBe(more(wrapper, orders.id).element)
    expect(setToast).not.toHaveBeenCalled()

    await more(wrapper, alice.id).trigger('click')
    await flushPromises()
    holdCard(wrapper).vm.$emit('widgets')
    await flushPromises()
    await wrapper.get('[data-testid="widgets-sheet-close"]').trigger('click')
    await flushPromises()
    await new Promise(resolve => setTimeout(resolve))
    expect(document.activeElement).toBe(more(wrapper, alice.id).element)
  })

  it('puts focus on the new card\'s More button when the card lands on another page', async () => {
    const alice = app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')
    tiles.value = [catalog, swapSpace, alice]
    widgets.views = [view(X, 'main', { sizes: ['2x2'] })]
    const second = definition('more', ['4x1'])
    offer(X, { widgets: [definition('main', ['2x2']), second] })
    const orders = extra(X, 'more', { p: 1, r: 0, c: 0, w: 4, h: 1 })
    myApps.addWidgetTile.mockImplementation(async () => {
      tiles.value = [...tiles.value, orders]
      widgets.views = [...widgets.views, view(X, 'more', { size: '4x1', sizes: ['4x1'] })]
      return { added: true }
    })
    const next = render({ index: 1 })
    const wrapper = await openSheet(alice.id)

    await sheet(wrapper).get('header button[aria-label="Add more widget to My Apps"]').trigger('click')
    await flushPromises()
    await new Promise(resolve => setTimeout(resolve))
    expect(cells(wrapper)[orders.id]).toBeUndefined()
    expect(document.activeElement).toBe(more(next.wrapper, orders.id).element)
  })

  it('puts focus on the new card\'s More button when the pager turns away and closes the sheet before the add returns', async () => {
    const alice = app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')
    tiles.value = [catalog, swapSpace, alice]
    widgets.views = [view(X, 'main', { sizes: ['2x2'] })]
    offer(X, { widgets: [definition('main', ['2x2']), definition('more', ['4x1'])] })
    const orders = extra(X, 'more', { p: 1, r: 0, c: 0, w: 4, h: 1 })
    const next = render({ index: 1, page: 2 })
    const { wrapper, pagerPage } = render()
    const closed = vi.fn()
    myApps.addWidgetTile.mockImplementation(async () => {
      tiles.value = [...tiles.value, orders]
      widgets.views = [...widgets.views, view(X, 'more', { size: '4x1', sizes: ['4x1'] })]
      pagerPage.value = 2
      await nextTick()
      closed(sheet(wrapper).exists())
      return { added: true }
    })
    await nextTick()
    await more(wrapper, alice.id).trigger('click')
    await flushPromises()
    holdCard(wrapper).vm.$emit('widgets')
    await flushPromises()

    await sheet(wrapper).get('header button[aria-label="Add more widget to My Apps"]').trigger('click')
    await flushPromises()
    await new Promise(resolve => setTimeout(resolve))
    expect(closed).toHaveBeenCalledExactlyOnceWith(false)
    expect(document.activeElement).toBe(more(next.wrapper, orders.id).element)
  })

  it.each([
    ['the Add in its header', (wrapper: Wrapper) => sheet(wrapper).get('header button[aria-label="Add more widget to My Apps"]'), undefined],
    ['a tap on its preview', (wrapper: Wrapper) => entry(wrapper, 'Add more widget, 4 by 1'), { w: 4, h: 1 }],
  ])('stays open when the user declines a widget added from %s, and warns when My Apps refuses it', async (_trigger, trigger, shape) => {
    const alice = app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')
    tiles.value = [catalog, swapSpace, alice]
    widgets.views = [view(X, 'main', { sizes: ['2x2'] })]
    const more = definition('more', ['4x1'])
    offer(X, { widgets: [definition('main', ['2x2']), more] })
    myApps.addWidgetTile.mockResolvedValueOnce({ added: false })
    const wrapper = await openSheet(alice.id)

    await trigger(wrapper).trigger('click')
    await flushPromises()
    expect(myApps.addWidgetTile).toHaveBeenCalledExactlyOnceWith(X, X, more, shape)
    expect(sheet(wrapper).exists()).toBe(true)
    expect(wrapper.findComponent({ name: 'MyAppsHoldFrame' }).exists()).toBe(true)
    expect(headers(wrapper)).toEqual([['main widget'], ['more widget', 'Add'], undefined])
    expect(setToast).not.toHaveBeenCalled()

    myApps.addWidgetTile.mockResolvedValueOnce({ added: false, refusal: 'my_apps_full' })
    await trigger(wrapper).trigger('click')
    await flushPromises()
    expect(myApps.addWidgetTile).toHaveBeenCalledTimes(2)
    expect(sheet(wrapper).exists()).toBe(true)
    expect(setToast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: 'My Apps holds at most 10 widgets', type: 'warning', positionAnchor: 'my-apps-widgets-sheet-top' }))
    expect(myApps.setTileShape).not.toHaveBeenCalled()
  })

  it('shows the limit once under the widgets instead of Add at 10 widgets', async () => {
    const alice = app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')
    tiles.value = [catalog, swapSpace, alice]
    widgets.views = [view(X, 'main', { sizes: ['2x2'] })]
    offer(X, { widgets: [definition('main', ['2x2']), definition('more', ['4x1']), definition('rates', ['4x1'])] })
    widgets.addRefusal.mockReturnValue('my_apps_full')
    myApps.addWidgetTile.mockResolvedValue({ added: false, refusal: 'my_apps_full' })
    const wrapper = await openSheet(alice.id)

    expect(headers(wrapper)).toEqual([['main widget'], ['more widget'], ['rates widget'], undefined])
    expect(refusalLines(wrapper)).toEqual(['My Apps holds at most 10 widgets'])
    await entry(wrapper, 'Add more widget, 4 by 1').trigger('click')
    await flushPromises()
    expect(myApps.addWidgetTile).toHaveBeenCalledExactlyOnceWith(X, X, expect.objectContaining({ id: 'more' }), { w: 4, h: 1 })
    expect(myApps.setTileShape).not.toHaveBeenCalled()
    expect(setToast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: 'My Apps holds at most 10 widgets', type: 'warning', positionAnchor: 'my-apps-widgets-sheet-top' }))
    expect(sheet(wrapper).exists()).toBe(true)

    wrapper.unmount()
    tiles.value = [catalog, swapSpace, alice, extra(X, 'more', { p: 0, r: 4, c: 0, w: 4, h: 1 }), extra(X, 'rates', { p: 0, r: 5, c: 0, w: 4, h: 1 })]
    const allOnPage = await openSheet(alice.id)
    expect(headers(allOnPage)).toEqual([['main widget'], ['more widget', 'On your page'], ['rates widget', 'On your page'], undefined])
    expect(refusalLines(allOnPage)).toEqual([])
  })

  it('lists the catalog shapes for the catalog', async () => {
    widgets.active = false
    myApps.setTileShape.mockImplementation(async (id, { shape }) => {
      commitTo(sizeOut(tiles.value, id, shape, 6, widgets.active)!)
      return { done: true, undoToken: 4 }
    })
    const wrapper = await openSheet('catalog')

    expect(wrapper.get('[data-testid="widgets-sheet-title"]').text()).toBe('Catalog widgets')
    expect(wrapper.get('[data-testid="widgets-sheet-subtitle"]').text()).toBe('Pick how the catalog shows on your page')
    expect(entries(wrapper)).toEqual([
      'Icon, 1 by 1',
      'Catalog, 2 by 1',
      'Featured, 2 by 2',
      'Catalog, 2 by 3',
      'Catalog, 2 by 4',
      'Banner, 4 by 1',
      'Featured, wide, 4 by 2, on your page',
      'Catalog, 4 by 3',
      'Catalog, 4 by 4',
    ])
    expect(metas(wrapper).slice(0, 3)).toEqual(['1 × 1 · Just the catalog', '2 × 1', '2 × 2 · A Mini App to add'])
    expect(metas(wrapper)[6]).toBe('4 × 2 · Featured Mini App with ♡ Add')
    expect(inSheet(wrapper, 'MyAppsCatalogTile').map(tile => `${tile.props('w')}x${tile.props('h')}`)).toEqual(['1x1', '2x1', '2x2', '2x3', '2x4', '4x1', '4x2', '4x3', '4x4'])
    expect(widgets.discover).not.toHaveBeenCalled()
    expect(widgets.observe).not.toHaveBeenCalled()
    expect(widgets.loadPreviewImages).not.toHaveBeenCalled()
    expect(flags.refreshBlockedWidgetOrigins).not.toHaveBeenCalled()

    await entry(wrapper, 'Featured, 2 by 2').trigger('click')
    await flushPromises()
    expect(myApps.setTileShape).toHaveBeenCalledExactlyOnceWith('catalog', { shape: { w: 2, h: 2 } })
    expect(cells(wrapper).catalog).toBe('left: 5px; top: 5px; width: 158px; height: 200px;')
    expect(setToast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: 'The catalog is now 2 × 2', subtitle: 'Hold it to pick another size' }))
  })

  it('words the Undo toast for a new size of a widget and for Icon', async () => {
    const alice = app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')
    tiles.value = [catalog, swapSpace, alice]
    widgets.views = [view(X, 'main', { sizes: ['2x2', '4x2'] })]
    offer(X, { widgets: [definition('main', ['2x2', '4x2'])] })
    myApps.setTileShape.mockImplementation(async (id, { widget, shape }) => {
      commitTo(sizeOut(tiles.value, id, shape, 6, widgets.active)!, tile => tile.kind === 'app' && !widget ? { ...tile, widget: undefined } : tile)
      widgets.views = widget ? [view(X, 'main', { size: '4x2', sizes: ['2x2', '4x2'] })] : []
      return { done: true, undoToken: 5 }
    })
    let wrapper = await openSheet(alice.id)
    await entry(wrapper, 'main widget, 4 by 2').trigger('click')
    await flushPromises()
    expect(setToast).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'Alice is now 4 × 2', subtitle: 'Drag a corner to fine-tune it' }))

    wrapper.unmount()
    wrapper = await openSheet(alice.id)
    await entry(wrapper, 'Icon, 1 by 1').trigger('click')
    await flushPromises()
    expect(myApps.setTileShape).toHaveBeenLastCalledWith(alice.id, { shape: { w: 1, h: 1 } })
    expect(setToast).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'Alice is an icon again', subtitle: 'Hold it to pick a widget any time' }))
    expect(wrapper.findAllComponents({ name: 'MyAppsHoldFrame' }).map(frame => frame.element.closest('[data-tile]'))).toEqual([cell(wrapper, alice.id).element])
  })

  it('grows the picked tile in place before the toast, and at once under reduced motion', async () => {
    const b = app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })
    tiles.value = [catalog, swapSpace, b]
    offer(B, { widgets: [definition('price', ['2x2'])] })
    myApps.setTileShape.mockImplementation(async (id, { widget, shape }) => {
      commitTo(sizeOut(tiles.value, id, shape, 6, widgets.active)!, tile => tile.id === id && tile.kind === 'app' ? { ...tile, widget } : tile)
      widgets.views = [view(B, 'price')]
      myApps.undoToken = 9
      return { done: true, undoToken: 9 }
    })
    showAnimations.value = true
    const wrapper = await openSheet(b.id)
    vi.useFakeTimers()
    try {
      await entry(wrapper, 'price widget, 2 by 2').trigger('click')
      await flushPromises()
      expect(cell(wrapper, b.id).classes()).toEqual(expect.arrayContaining(['duration-[600ms]', 'delay-[340ms]']))
      expect(cell(wrapper, swapSpace.id).classes()).toEqual(expect.arrayContaining(['duration-[600ms]', 'delay-[340ms]']))
      vi.advanceTimersByTime(1059)
      expect(setToast).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(setToast).toHaveBeenCalledOnce()
      await nextTick()
      expect(cell(wrapper, b.id).classes()).toContain('duration-[320ms]')
    }
    finally {
      vi.useRealTimers()
    }

    wrapper.unmount()
    setToast.mockClear()
    tiles.value = [catalog, swapSpace, b]
    reducedMotion.value = true
    const again = await openSheet(b.id)
    await entry(again, 'price widget, 2 by 2').trigger('click')
    await flushPromises()
    expect(setToast).toHaveBeenCalledOnce()
  })

  it('drops the late Undo when nothing can be undone any more', async () => {
    const b = app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })
    tiles.value = [catalog, swapSpace, b]
    offer(B, { widgets: [definition('price', ['2x2'])] })
    myApps.setTileShape.mockImplementation(async (id, { widget, shape }) => {
      commitTo(sizeOut(tiles.value, id, shape, 6, widgets.active)!, tile => tile.id === id && tile.kind === 'app' ? { ...tile, widget } : tile)
      widgets.views = [view(B, 'price')]
      myApps.undoToken = 9
      return { done: true, undoToken: 9 }
    })
    showAnimations.value = true
    const wrapper = await openSheet(b.id)
    vi.useFakeTimers()
    try {
      await entry(wrapper, 'price widget, 2 by 2').trigger('click')
      await flushPromises()
      myApps.undoToken = undefined
      vi.advanceTimersByTime(1060)
      expect(setToast).not.toHaveBeenCalled()
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('stops growing and offers no late Undo once another change starts', async () => {
    const b = app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })
    tiles.value = [catalog, swapSpace, b]
    offer(B, { widgets: [definition('price', ['2x2'])] })
    myApps.setTileShape.mockImplementation(async (id, { widget, shape }) => {
      commitTo(sizeOut(tiles.value, id, shape, 6, widgets.active)!, tile => tile.id === id && tile.kind === 'app' ? { ...tile, widget } : tile)
      widgets.views = [view(B, 'price')]
      Object.assign(myApps, { canUndo: true, undoToken: 9 })
      return { done: true, undoToken: 9 }
    })
    showAnimations.value = true
    const wrapper = await openSheet(b.id)
    vi.useFakeTimers()
    try {
      await entry(wrapper, 'price widget, 2 by 2').trigger('click')
      await flushPromises()
      expect(cell(wrapper, b.id).classes()).toContain('delay-[340ms]')
      myApps.undoToken = 10
      await nextTick()
      expect(cell(wrapper, b.id).classes()).toContain('duration-[320ms]')
      vi.advanceTimersByTime(1060)
      expect(setToast).not.toHaveBeenCalled()
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('stops growing and takes taps again when the change fails', async () => {
    const b = app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })
    tiles.value = [catalog, swapSpace, b]
    offer(B, { widgets: [definition('price', ['2x2'])] })
    myApps.setTileShape.mockRejectedValue(new Error('Could not save'))
    showAnimations.value = true
    const errorHandler = vi.fn()
    const again = await openSheet(b.id, { errorHandler })
    await entry(again, 'price widget, 2 by 2').trigger('click')
    await flushPromises()
    expect(errorHandler).toHaveBeenCalledOnce()
    expect(cell(again, b.id).classes()).toContain('duration-[320ms]')
    expect(cell(again, b.id).classes()).not.toContain('delay-[340ms]')
    await entry(again, 'price widget, 2 by 2').trigger('click')
    await flushPromises()
    expect(myApps.setTileShape).toHaveBeenCalledTimes(2)
  })

  it('keeps everything as it was when the user declines, and asks once for a double tap', async () => {
    const b = app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })
    tiles.value = [catalog, swapSpace, b]
    offer(B, { widgets: [definition('price', ['2x2'], { permissions: ['addresses'] })] })
    let answer = (_done: boolean) => {}
    myApps.setTileShape.mockImplementation(() => new Promise((resolve) => {
      answer = done => resolve({ done })
    }))
    const wrapper = await openSheet(b.id)
    const pick = entry(wrapper, 'price widget, 2 by 2')
    await pick.trigger('click')
    await pick.trigger('click')
    expect(myApps.setTileShape).toHaveBeenCalledOnce()
    answer(false)
    await flushPromises()
    expect(sheet(wrapper).exists()).toBe(true)
    expect(setToast).not.toHaveBeenCalled()
    expect(cells(wrapper)[b.id]).toBe('left: 89px; top: 215px; width: 74px; height: 95px;')
  })

  it('closes with its tile let go, Escape or the close button, and gives focus back to the tile\'s More button', async () => {
    const b = app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })
    tiles.value = [catalog, swapSpace, b]
    offer(B, { widgets: [definition('price', ['2x2'])] })
    const wrapper = await openSheet(b.id)
    expect(sheet(wrapper).attributes('role')).toBe('dialog')
    expect(sheet(wrapper).attributes('data-hold-ui')).toBeDefined()
    expect(wrapper.get('[data-testid="widgets-sheet-overlay"]').attributes('data-hold-ui')).toBeDefined()

    await wrapper.get('[data-testid="widgets-sheet-close"]').trigger('click')
    await flushPromises()
    await new Promise(resolve => setTimeout(resolve))
    expect(sheet(wrapper).exists()).toBe(false)
    expect(wrapper.findComponent({ name: 'MyAppsHoldFrame' }).exists()).toBe(false)
    expect(document.activeElement).toBe(more(wrapper, b.id).element)
    expect(widgets.clearPreviewImages).toHaveBeenCalledOnce()

    await more(wrapper, b.id).trigger('click')
    holdCard(wrapper).vm.$emit('widgets')
    await flushPromises()
    expect(sheet(wrapper).exists()).toBe(true)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(sheet(wrapper).exists()).toBe(false)
  })

  it('closes cleanly when its tile goes away while it is open', async () => {
    const b = app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })
    tiles.value = [catalog, swapSpace, b]
    offer(B, { widgets: [definition('price', ['2x2'])] })
    const wrapper = await openSheet(b.id)
    const shown = wrapper.findComponent({ name: 'MyAppsWidgetsSheet' }).vm.$.uid

    tiles.value = [catalog, swapSpace]
    await flushPromises()
    expect(sheet(wrapper).exists()).toBe(false)
    expect(wrapper.findComponent({ name: 'MyAppsWidgetsSheet' }).vm.$.uid).toBe(shown)
    expect(widgets.clearPreviewImages).toHaveBeenCalledOnce()
    expect(wrapper.findComponent({ name: 'MyAppsHoldFrame' }).exists()).toBe(false)
  })

  it('falls back to another icon when the app\'s icon does not load', async () => {
    const b = app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })
    tiles.value = [catalog, swapSpace, b]
    offer(B, { widgets: [definition('price', ['2x2'])] })
    const wrapper = await openSheet(b.id)
    const logo = sheet(wrapper).get('img')
    expect(logo.attributes('src')).toBe(`${B}logo.png`)

    await logo.trigger('error')
    expect(logo.attributes('src')).toBe(getGoogleFaviconUrl(B))
  })

  it('closes when widgets are switched off, but not for the catalog', async () => {
    const b = app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })
    tiles.value = [catalog, swapSpace, b]
    offer(B, { widgets: [definition('price', ['2x2'])] })
    const wrapper = await openSheet(b.id)
    widgets.active = false
    await flushPromises()
    expect(sheet(wrapper).exists()).toBe(false)

    await more(wrapper, 'catalog').trigger('click')
    holdCard(wrapper).vm.$emit('widgets')
    await flushPromises()
    expect(sheet(wrapper).exists()).toBe(true)
  })

  it('closes when its site is blocked', async () => {
    const b = app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })
    tiles.value = [catalog, swapSpace, b]
    offer(B, { widgets: [definition('price', ['2x2'])] })
    const wrapper = await openSheet(b.id)
    expect(entries(wrapper)).toEqual(['price widget, 2 by 2', 'Icon, 1 by 1, on your page'])
    widgets.blockedScopes.add(B)
    await flushPromises()
    expect(sheet(wrapper).exists()).toBe(false)
  })

  it('shows nothing of the file of a blocked site when asked to open for it', async () => {
    const b = app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })
    tiles.value = [catalog, swapSpace, b]
    offer(B, { widgets: [definition('price', ['2x2'])] })
    const { wrapper } = render()
    await nextTick()
    await more(wrapper, b.id).trigger('click')
    await flushPromises()
    widgets.blockedScopes.add(B)
    widgets.discover.mockResolvedValue({ ok: false, error: 'Widgets of this Mini App are not available', kind: 'blocked' })
    holdCard(wrapper).vm.$emit('widgets')
    await flushPromises()
    expect(widgets.loadPreviewImages).not.toHaveBeenCalled()
    expect(widgets.previewView).not.toHaveBeenCalled()
    expect(entries(wrapper)).toEqual([])
    expect(wrapper.get('[data-testid="widgets-sheet-list"]').text()).toBe('Widgets of this Mini App are not available')
  })

  it('keeps the sections of a widget called icon and of the app\'s Icon apart', async () => {
    const b = app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })
    tiles.value = [catalog, swapSpace, b]
    offer(B, { widgets: [definition('icon', ['2x2'])] })
    const wrapper = await openSheet(b.id)

    const keys = sheet(wrapper).findAll('section').map(section => (section.element as unknown as { __vnode: { key: unknown } }).__vnode.key)
    expect(keys).toHaveLength(2)
    expect(new Set(keys).size).toBe(2)
    expect(sections(wrapper)).toEqual([
      { header: ['icon widget', 'Add'], entries: ['icon widget, 2 by 2'] },
      { header: undefined, entries: ['Icon, 1 by 1, on your page'] },
    ])
  })

  it('finds the widgets of an app it does not know yet, and says when there are none', async () => {
    const b = app(B, 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })
    tiles.value = [catalog, swapSpace, b]
    let found = (_answer: object) => {}
    widgets.discover.mockImplementation(() => new Promise((resolve) => {
      found = resolve
    }))
    const wrapper = await openSheet(b.id)
    expect(wrapper.get('[data-testid="widgets-sheet-list"]').attributes('aria-busy')).toBe('true')
    expect(widgets.discover).toHaveBeenCalledWith(B)
    found({ ok: false, error: 'b.example cannot serve widgets', kind: 'none' })
    await flushPromises()
    expect(wrapper.get('[data-testid="widgets-sheet-list"]').text()).toBe('Widgets of this Mini App are not available')
    expect(entries(wrapper)).toEqual([])
  })

  it('finds the widgets of a tile in the folder of the widget it shows', async () => {
    const shop = `${X}shop/`
    const alice: Tile = { kind: 'app', id: `app ${X}`, appUrl: X, name: 'Alice', p: 0, r: 2, c: 1, w: 2, h: 2, widget: { scope: shop, widgetId: 'main' } }
    tiles.value = [catalog, swapSpace, alice]
    widgets.views = [view(shop, 'main')]
    const file: WidgetFile = { widgets: [definition('main', ['2x2'])] }
    let found = () => {}
    widgets.discover.mockImplementation((url: string) => url === shop
      ? new Promise((resolve) => {
          found = () => {
            widgets.widgetFiles.set(shop, file)
            resolve({ ok: true, value: { scope: shop, file } })
          }
        })
      : Promise.resolve({ ok: false }))
    const wrapper = await openSheet(alice.id)
    expect(widgets.discover.mock.calls).toEqual([[shop], [shop]])
    found()
    await flushPromises()
    expect(entries(wrapper)).toEqual(['main widget, 2 by 2, on your page', 'Icon, 1 by 1'])
  })
})

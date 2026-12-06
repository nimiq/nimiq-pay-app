import type { Component } from 'vue'
import type { WidgetFile } from '@/lib/mini-app-widgets'
import type { GridItem } from '@/lib/my-apps-grid'
import type { MyAppsGrab } from '@/lib/my-apps-pager'
import type { StoredLayout, Tile } from '@/lib/my-apps-reconcile'
import type { WidgetView } from '@/stores/mini-app-widgets'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref, shallowReactive } from 'vue'
import { pageCount } from '@/lib/my-apps-grid'
import { myAppsGrabKey, myAppsPagerPageKey } from '@/lib/my-apps-pager'
import { iconView } from '@/lib/my-apps-reconcile'

const { clearToast, confirm, impact, interpolate, launchMiniApp, observed, setToast, shareMiniApp, showModal } = vi.hoisted(() => ({
  interpolate: (message: string, values: Record<string, unknown> = {}) => message.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key])),
  clearToast: vi.fn(),
  confirm: vi.fn(),
  impact: vi.fn(() => Promise.resolve()),
  launchMiniApp: vi.fn(),
  setToast: vi.fn(),
  shareMiniApp: vi.fn(),
  showModal: vi.fn(),
  observed: { callback: undefined as undefined | ((entries: Array<{ contentRect: { width: number, height: number } }>) => void) },
}))
const { documentVisibility, isMyAppsVisible, myApps, reducedMotion, showAnimations, widgets } = await vi.hoisted(async () => {
  const { reactive, ref } = await import('vue')
  return {
    documentVisibility: ref<'visible' | 'hidden'>('visible'),
    isMyAppsVisible: ref(true),
    showAnimations: ref(false),
    reducedMotion: ref(false),
    myApps: reactive({
      ready: true,
      rows: 6,
      tiles: [] as Tile[],
      pages: 1,
      canUndo: false,
      setRows: vi.fn(),
      startTicking: vi.fn(),
      removeTile: vi.fn<(id: string) => number | undefined>(),
      previewMove: vi.fn<(id: string, to: { p: number, r: number, c: number }) => GridItem[] | null>(),
      moveTile: vi.fn<(id: string, to: { p: number, r: number, c: number }) => boolean>(),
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
  motion: { div: defineComponent({ template: '<div><slot /></div>' }) },
  useReducedMotion: () => reducedMotion,
}))
vi.mock('@capacitor/haptics', () => ({ Haptics: { impact }, ImpactStyle: { Light: 'LIGHT' } }))
vi.mock('@/stores/my-apps', () => ({ useMyApps: () => myApps }))
vi.mock('@/stores/mini-app-widgets', () => ({ useMiniAppWidgets: () => widgets }))
vi.mock('@/stores/locks', () => ({ useLocks: () => ({ isMyAppsVisible }) }))
vi.mock('@/stores/app', () => ({ useApp: () => ({ language: 'en', selectedFiat: 'EUR', showAnimations }) }))
vi.mock('@/stores/mini-apps', () => ({
  stripTrailingSlash: (url: string) => url.replace(/\/$/, ''),
  useMiniApps: () => ({ popularDApps: [{ name: 'Listed', url: 'https://listed.example' }], getMiniAppReportUrl: (url: string) => `${url}report` }),
}))
vi.mock('@/composables/useModal', () => ({ Modal: { MiniApps: 'MiniApps' }, useModal: () => ({ showModal }) }))
vi.mock('@/composables/useToast', () => ({ useToast: () => ({ setToast, clearToast }) }))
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

function render({ index = 0, page = 1, width = 336, height = 630, widget = true as boolean | Component, grab = shallowReactive<MyAppsGrab>({}) } = {}) {
  const pagerPage = ref(page)
  const wrapper = mount(MyAppsPage, {
    props: { index },
    global: {
      provide: { [myAppsPagerPageKey as symbol]: pagerPage, [myAppsGrabKey as symbol]: grab },
      mocks: { $t: interpolate },
      stubs: { MiniAppWidget: widget, MiniAppActionsSheet: true, MyAppsHoldCard: true, MyAppsHoldFrame: true, teleport: true },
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
  observed.callback = undefined
  documentVisibility.value = 'visible'
  isMyAppsVisible.value = true
  showAnimations.value = false
  reducedMotion.value = false
  tiles.value = [catalog, swapSpace]
  Object.assign(myApps, { ready: true, rows: 6 })
  Object.defineProperty(myApps, 'tiles', { configurable: true, get: () => tiles.value })
  Object.defineProperty(myApps, 'pages', { configurable: true, get: () => pageCount(tiles.value) })
  Object.assign(myApps, { canUndo: false })
  Object.assign(widgets, { active: true, views: [] })
  widgets.widgetFiles.clear()
  widgets.discover.mockImplementation(() => Promise.resolve({ ok: false }))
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
    setWindow(800, 393)
    observed.callback?.([{ contentRect: { width: 776, height: 250 } }])
    expect(myApps.setRows.mock.calls).toEqual([[6], [4]])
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
    const wrapper = mount(MyAppsPage, { props: { index: 0 }, global: { mocks: { $t: (message: string) => message } } })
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
    await wrapper.get('[data-testid="my-apps-catalog"]').trigger('click')
    await wrapper.get('[data-testid="my-apps-add"]').trigger('click')
    expect(showModal.mock.calls).toEqual([
      ['MiniApps', { analytics: { featureName: 'mini_apps', source: 'my_apps_catalog' } }],
      ['MiniApps', { analytics: { featureName: 'mini_apps', source: 'my_apps_add' } }],
    ])
    expect(launchMiniApp).not.toHaveBeenCalled()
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
    expect(frame.props()).toMatchObject({ round: true, handles: false })
    expect(frame.element.closest('[data-tile]')).toBe(cell(wrapper, swapSpace.id).element)
    expect(frame.element.closest('[data-testid="my-apps-app"]')).not.toBeNull()
    expect(wrapper.findComponent({ name: 'MyAppsAppTile' }).props('lifted')).toBe(true)
    expect(cell(wrapper, swapSpace.id).classes()).toContain('z-10')

    await more(wrapper, `app ${X}`).trigger('click')
    frame = wrapper.findComponent({ name: 'MyAppsHoldFrame' })
    expect(frame.props()).toMatchObject({ round: false, handles: true })
    expect(frame.element.parentElement).toBe(cell(wrapper, `app ${X}`).element)
    expect(frame.classes()).toEqual(expect.arrayContaining(['absolute', '-inset-[5px]']))
    expect(wrapper.findComponent({ name: 'MiniAppWidget' }).props('lifted')).toBe(true)
    expect(wrapper.findComponent({ name: 'MyAppsAppTile' }).props('lifted')).toBe(false)
    expect(cell(wrapper, swapSpace.id).classes()).not.toContain('z-10')

    await more(wrapper, 'catalog').trigger('click')
    expect(wrapper.findComponent({ name: 'MyAppsHoldFrame' }).props()).toMatchObject({ round: false, handles: true })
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

describe('moving tiles in My Apps', () => {
  const GRID = { left: 12, top: 80, width: 336, height: 630 }
  const B = app('https://b.example/', 'B', { p: 0, r: 2, c: 1, w: 1, h: 1 })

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

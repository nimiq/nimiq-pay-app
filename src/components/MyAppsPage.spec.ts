import type { StoredLayout, Tile } from '@/lib/my-apps-reconcile'
import type { WidgetView } from '@/stores/mini-app-widgets'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { pageCount } from '@/lib/my-apps-grid'
import { myAppsPagerPageKey } from '@/lib/my-apps-pager'
import { iconView } from '@/lib/my-apps-reconcile'

const { confirm, launchMiniApp, observed, showModal } = vi.hoisted(() => ({
  confirm: vi.fn(),
  launchMiniApp: vi.fn(),
  showModal: vi.fn(),
  observed: { callback: undefined as undefined | ((entries: Array<{ contentRect: { width: number, height: number } }>) => void) },
}))
const { documentVisibility, isMyAppsVisible, myApps, widgets } = await vi.hoisted(async () => {
  const { reactive, ref } = await import('vue')
  return {
    documentVisibility: ref<'visible' | 'hidden'>('visible'),
    isMyAppsVisible: ref(true),
    myApps: reactive({
      ready: true,
      rows: 6,
      tiles: [] as Tile[],
      pages: 1,
      setRows: vi.fn(),
      startTicking: vi.fn(),
      iconFor: (appUrl: string) => `${appUrl}logo.png`,
    }),
    widgets: reactive({
      active: true,
      views: [] as WidgetView[],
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
vi.mock('@/stores/my-apps', () => ({ useMyApps: () => myApps }))
vi.mock('@/stores/mini-app-widgets', () => ({ useMiniAppWidgets: () => widgets }))
vi.mock('@/stores/locks', () => ({ useLocks: () => ({ isMyAppsVisible }) }))
vi.mock('@/stores/app', () => ({ useApp: () => ({ language: 'en', selectedFiat: 'EUR' }) }))
vi.mock('@/stores/mini-apps', () => ({
  stripTrailingSlash: (url: string) => url.replace(/\/$/, ''),
  useMiniApps: () => ({ popularDApps: [{ name: 'Listed', url: 'https://listed.example' }], getMiniAppReportUrl: () => undefined }),
}))
vi.mock('@/composables/useModal', () => ({ Modal: { MiniApps: 'MiniApps' }, useModal: () => ({ showModal }) }))
vi.mock('@/lib/mini-app-launcher', () => ({ launchMiniApp }))
vi.mock('@/lib/mini-app-confirmation', () => ({ requestUserConfirmation: confirm }))
vi.mock('@/i18n/i18n-setup', () => ({ i18n: { t: (message: string) => message } }))

const { default: MyAppsPage } = await import('./MyAppsPage.vue')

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

function render({ index = 0, page = 1, width = 336, height = 630 } = {}) {
  const pagerPage = ref(page)
  const wrapper = mount(MyAppsPage, {
    props: { index },
    global: {
      provide: { [myAppsPagerPageKey as symbol]: pagerPage },
      mocks: { $t: (message: string) => message },
      stubs: { MiniAppWidget: true, MiniAppActionsSheet: true },
    },
  })
  observed.callback?.([{ contentRect: { width, height } }])
  return { wrapper, pagerPage }
}

function cells(wrapper: ReturnType<typeof render>['wrapper']) {
  return Object.fromEntries(wrapper.findAll('[data-testid="my-apps-tile"]').map(cell => [cell.attributes('data-tile'), cell.attributes('style')]))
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
  tiles.value = [catalog, swapSpace]
  Object.assign(myApps, { ready: true, rows: 6 })
  Object.defineProperty(myApps, 'tiles', { configurable: true, get: () => tiles.value })
  Object.defineProperty(myApps, 'pages', { configurable: true, get: () => pageCount(tiles.value) })
  Object.assign(widgets, { active: true, views: [] })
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

  it('opens a widget\'s actions from its card and acts on what waits for the user', async () => {
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')]
    widgets.views = [view(X, 'main', { widgetName: 'Orders', appAddress: 'x.example', pendingAppName: 'Alice Shop', sharesAddresses: true, pendingPermissions: true })]
    const { wrapper } = render()
    await nextTick()
    wrapper.findComponent({ name: 'MiniAppWidget' }).vm.$emit('menu')
    await nextTick()
    const sheet = wrapper.findComponent({ name: 'MiniAppActionsSheet' })
    expect(sheet.props('open')).toBe(true)
    expect(sheet.props('context')).toEqual({ app: { name: 'X', url: X, icon: '' }, address: 'x.example', shareable: true, reportUrl: undefined, removable: false, widget: { name: 'Orders' }, newName: 'Alice Shop', sharesAddresses: true, newPermissions: true, stoppedPermissions: undefined })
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

  it('grants nothing when the user declines the permissions', async () => {
    tiles.value = [catalog, swapSpace, app(X, 'Alice', { p: 0, r: 2, c: 1, w: 2, h: 2 }, 'main')]
    widgets.views = [view(X, 'main', { pendingPermissions: true })]
    const { wrapper } = render()
    await nextTick()
    wrapper.findComponent({ name: 'MiniAppWidget' }).vm.$emit('menu')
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
    wrapper.findAllComponents({ name: 'MiniAppWidget' })[1]!.vm.$emit('menu')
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

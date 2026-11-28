import type { WidgetView } from '@/stores/mini-app-widgets'
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

const visibility = await vi.hoisted(async () => (await import('vue')).ref<'visible' | 'hidden'>('visible'))
const { background, confirm, launchMiniApp, showModal, store, visible } = await vi.hoisted(async () => {
  const { ref } = await import('vue')
  return {
    launchMiniApp: vi.fn(),
    confirm: vi.fn(),
    showModal: vi.fn(),
    visible: ref(true),
    background: ref(false),
    store: { active: ref(true), ready: ref(true), views: ref<WidgetView[]>([]), tick: vi.fn(), readAgain: vi.fn(), approveName: vi.fn(), revokePermissions: vi.fn(), grantPermissions: vi.fn(), askablePermissions: vi.fn(() => ['addresses']), widgetName: vi.fn(() => 'Swap status'), setSize: vi.fn(), remove: vi.fn() },
  }
})

vi.mock('@/stores/mini-app-widgets', () => ({ TICK_MS: 15_000, useMiniAppWidgets: () => store }))
vi.mock('@/stores/locks', () => ({ useLocks: () => ({ isHomeVisible: visible, isAppInBackground: background }) }))
vi.mock('@vueuse/core', async o => ({ ...await o<object>(), useDocumentVisibility: () => visibility }))
vi.mock('@/stores/app', () => ({ useApp: () => ({ language: 'en', selectedFiat: 'EUR' }) }))
vi.mock('@/stores/mini-apps', () => ({ useMiniApps: () => ({ getMiniAppReportUrl: () => undefined }) }))
vi.mock('@/lib/mini-app-launcher', () => ({ launchMiniApp }))
vi.mock('@/lib/mini-app-confirmation', () => ({ requestUserConfirmation: confirm }))
vi.mock('@/composables/useModal', () => ({ Modal: { MiniApps: 'MiniApps' }, useModal: () => ({ showModal }) }))

const { default: TheHomeWidgets } = await import('./TheHomeWidgets.vue')

function view(size: WidgetView['size'], widgetId: string = size): WidgetView {
  return { key: `https://swap.example/#${widgetId}`, scope: 'https://swap.example/', widgetId, appName: 'Swap', appIcon: '', size, sizes: ['small', 'medium'], value: { text: 'Start a swap' }, tone: 'neutral', rows: [], url: 'https://swap.example/?swap=1', appAddress: 'swap.example', launchTitle: 'Swap', analyticsName: 'Swap' }
}

const mounted: Array<{ unmount: () => void }> = []

function render(attrs: Record<string, unknown> = {}) {
  const wrapper = mount(TheHomeWidgets, { attrs, global: { mocks: { $t: (m: string) => m }, stubs: { MiniAppActionsSheet: true } } })
  mounted.push(wrapper)
  return wrapper
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  visible.value = true
  background.value = false
  visibility.value = 'visible'
  store.active.value = true
  store.ready.value = true
  store.views.value = []
})

afterEach(() => {
  mounted.splice(0).forEach(w => w.unmount())
  vi.useRealTimers()
})

describe('theHomeWidgets', () => {
  it('offers the gallery while Home has no widgets', async () => {
    const wrapper = render()
    expect(wrapper.find('[data-testid="home-widgets"]').exists()).toBe(false)
    await wrapper.find('[data-testid="home-widgets-add-empty"]').trigger('click')
    expect(showModal).toHaveBeenCalledWith('MiniApps', expect.objectContaining({ componentProps: { initialStep: 'widgets' }, analytics: expect.objectContaining({ source: 'home_widgets_empty' }) }))
  })

  it.each([
    ['its widgets', [view('small')], 'home-widgets'],
    ['the Add widgets pill', [], 'home-widgets-add-empty'],
  ])('takes the spacing Home gives it on %s', (_, views, testId) => {
    store.views.value = views
    expect(render({ class: 'mt-2 mb-8' }).find(`[data-testid="${testId}"]`).classes()).toEqual(expect.arrayContaining(['mt-2', 'mb-8']))
  })

  it('waits for the stored widgets before offering the gallery', () => {
    store.ready.value = false
    expect(render().find('[data-testid="home-widgets-add-empty"]').exists()).toBe(false)
  })

  it('asks for the stored widgets again each time Home shows', async () => {
    visible.value = false
    render()
    visible.value = true
    await nextTick()
    background.value = true
    await nextTick()
    background.value = false
    await nextTick()
    expect(store.readAgain).toHaveBeenCalledTimes(2)
  })

  it('lays widgets out by size', () => {
    store.views.value = [view('icon'), view('small'), view('large')]
    const classes = render().findAll('[data-testid^="mini-app-widget-"]').map(w => w.classes())
    expect(classes[0]).toContain('col-span-1')
    expect(classes[1]).toContain('col-span-2')
    expect(classes[2]).toContain('col-span-4')
  })

  it('ticks while Home is visible and stops when it is not', async () => {
    store.views.value = [view('small')]
    render()
    expect(store.tick).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(15_000)
    expect(store.tick).toHaveBeenCalledTimes(2)
    visible.value = false
    await vi.advanceTimersByTimeAsync(30_000)
    expect(store.tick).toHaveBeenCalledTimes(2)
  })

  it('keeps the document order and a plain four-column grid', () => {
    store.views.value = [view('small'), view('large'), view('icon')]
    const wrapper = render()
    const grid = wrapper.find('[data-testid="home-widgets"] > div:nth-child(2)')
    expect(grid.classes()).toEqual(expect.arrayContaining(['grid', 'grid-cols-4', 'auto-rows-[minmax(4.75rem,auto)]']))
    expect(grid.classes()).not.toContain('grid-flow-row-dense')
    expect(wrapper.findAll('[data-testid^="mini-app-widget-"]').map(w => w.classes().find(c => c.startsWith('col-span-')))).toEqual(['col-span-2', 'col-span-4', 'col-span-1'])
  })

  it('does not tick without widgets, in a hidden document or with the app in the background', async () => {
    store.views.value = [view('small')]
    render()
    expect(store.tick).toHaveBeenCalledTimes(1)
    visibility.value = 'hidden'
    await vi.advanceTimersByTimeAsync(30_000)
    expect(store.tick).toHaveBeenCalledTimes(1)
    visibility.value = 'visible'
    background.value = true
    await vi.advanceTimersByTimeAsync(30_000)
    expect(store.tick).toHaveBeenCalledTimes(1)
    store.tick.mockClear()
    background.value = false
    store.views.value = []
    await vi.advanceTimersByTimeAsync(30_000)
    expect(store.tick).not.toHaveBeenCalled()
  })

  it('opens the menu sheet from a widget', async () => {
    store.views.value = [view('small')]
    const wrapper = render()
    await wrapper.find('[data-testid="widget-menu"]').trigger('click')
    expect(wrapper.findComponent({ name: 'MiniAppActionsSheet' }).props('open')).toBe(true)
  })

  it('launches under the view\'s launch title', async () => {
    store.views.value = [{ ...view('small'), appName: 'SwapSpace', launchTitle: 'swap.example' }]
    await render().find('[data-testid="widget-open"]').trigger('click')
    expect(launchMiniApp).toHaveBeenCalledWith(expect.objectContaining({ title: 'swap.example' }))
  })

  it('opens the Mini App at the widget URL, and reports only its site, also for a folder of one user', async () => {
    store.views.value = [{ ...view('small'), scope: 'https://example.com/users/alice/', url: 'https://example.com/users/alice/orders?id=1', launchTitle: 'example.com/users/alice', analyticsName: 'example.com' }]
    await render().find('[data-testid="widget-open"]').trigger('click')
    expect(launchMiniApp).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://example.com/users/alice/orders?id=1', title: 'example.com/users/alice', source: 'home_widget', analyticsUrl: 'https://example.com/', analyticsName: 'example.com' }))
  })

  it('changes the size and removes the widget from its menu', async () => {
    store.views.value = [view('small', 'swap')]
    const wrapper = render()
    await wrapper.find('[data-testid="widget-menu"]').trigger('click')
    const sheet = wrapper.findComponent({ name: 'MiniAppActionsSheet' })
    expect(sheet.props('context')).toMatchObject({ app: { name: 'Swap', url: 'https://swap.example/' }, address: 'swap.example', widget: { size: 'small', sizes: ['small', 'medium'] } })
    sheet.vm.$emit('size', 'medium')
    expect(store.tick).not.toHaveBeenCalledWith({ force: true })
    sheet.vm.$emit('removeWidget')
    expect(store.setSize).toHaveBeenCalledWith('https://swap.example/', 'swap', 'medium')
    expect(store.remove).toHaveBeenCalledWith('https://swap.example/', 'swap')
  })

  it('tells the menu which widget it is for', async () => {
    store.views.value = [{ ...view('icon', 'beans'), widgetName: 'Bean subscription' }, { ...view('icon', 'cupping'), widgetName: 'Cupping session' }]
    const wrapper = render()
    await wrapper.findAll('[data-testid="widget-menu"]')[1]!.trigger('click')
    expect(wrapper.findComponent({ name: 'MiniAppActionsSheet' }).props('context')).toMatchObject({ app: { name: 'Swap' }, widget: { name: 'Cupping session', size: 'icon' } })
  })

  it('offers a new name in the menu, and applies it for that folder', async () => {
    store.views.value = [{ ...view('small', 'swap'), pendingAppName: 'SwapSpace' }]
    const wrapper = render()
    await wrapper.find('[data-testid="widget-menu"]').trigger('click')
    const sheet = wrapper.findComponent({ name: 'MiniAppActionsSheet' })
    expect(sheet.props('context')).toMatchObject({ newName: 'SwapSpace' })
    sheet.vm.$emit('useNewName')
    expect(store.approveName).toHaveBeenCalledWith('https://swap.example/', 'SwapSpace')
  })

  it('offers to stop sharing addresses in the menu', async () => {
    store.views.value = [{ ...view('small', 'swap'), sharesAddresses: true }]
    const wrapper = render()
    await wrapper.find('[data-testid="widget-menu"]').trigger('click')
    const sheet = wrapper.findComponent({ name: 'MiniAppActionsSheet' })
    expect(sheet.props('context')).toMatchObject({ sharesAddresses: true })
    sheet.vm.$emit('stopSharing')
    expect(store.revokePermissions).toHaveBeenCalledWith('https://swap.example/', 'swap')
  })

  it('asks before granting a permission from the menu', async () => {
    store.views.value = [{ ...view('small', 'swap'), pendingPermissions: true }]
    const wrapper = render()
    await wrapper.find('[data-testid="widget-menu"]').trigger('click')
    const sheet = wrapper.findComponent({ name: 'MiniAppActionsSheet' })
    expect(sheet.props('context')).toMatchObject({ newPermissions: true })
    confirm.mockResolvedValueOnce(false)
    sheet.vm.$emit('usePermissions')
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ type: 'widgetPermissions', url: 'https://swap.example/' })))
    expect(store.grantPermissions).not.toHaveBeenCalled()
    confirm.mockResolvedValueOnce(true)
    sheet.vm.$emit('usePermissions')
    await vi.waitFor(() => expect(store.grantPermissions).toHaveBeenCalledWith('https://swap.example/', 'swap', ['addresses']))
  })

  it('shows no widgets, no Add widgets pill and ticks nothing while widgets are off, and starts once they are on', async () => {
    store.active.value = false
    store.views.value = [view('small')]
    const wrapper = render()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(wrapper.find('[data-testid="home-widgets"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="home-widgets-add-empty"]').exists()).toBe(false)
    expect(store.tick).not.toHaveBeenCalled()
    store.views.value = []
    await nextTick()
    expect(wrapper.find('[data-testid="home-widgets-add-empty"]').exists()).toBe(false)
    store.views.value = [view('small')]
    store.active.value = true
    await nextTick()
    expect(wrapper.find('[data-testid="home-widgets"]').exists()).toBe(true)
    expect(store.tick).toHaveBeenCalledTimes(1)
  })

  it('opens the gallery from Add', async () => {
    store.views.value = [view('small')]
    const wrapper = render()
    expect(wrapper.find('[data-testid="home-widgets-add-empty"]').exists()).toBe(false)
    await wrapper.find('[data-testid="home-widgets-add"]').trigger('click')
    expect(showModal).toHaveBeenCalledWith('MiniApps', expect.objectContaining({ componentProps: { initialStep: 'widgets' }, analytics: expect.objectContaining({ source: 'home_widgets' }) }))
  })
})

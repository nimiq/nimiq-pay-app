import type { Listing } from '@/stores/mini-app-catalog'
import type { Entry, TileSize } from '@/stores/my-apps'
import { flushPromises, mount } from '@vue/test-utils'
import { motionValue } from 'motion-v'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { CATALOG, dimensions } from '@/stores/my-apps'
import MyApps from './MyApps.vue'

const { useMyApps, trackMyAppsMetric, setExclusionRects } = vi.hoisted(() => ({ useMyApps: vi.fn(), trackMyAppsMetric: vi.fn(), setExclusionRects: vi.fn(async (_: { rects: { left: number, top: number, right: number, bottom: number }[] }) => {}) }))
vi.mock('@/stores/my-apps', async importOriginal => ({ ...await importOriginal<typeof import('@/stores/my-apps')>(), useMyApps }))
vi.mock('@/stores/app', () => ({ useApp: () => ({ showAnimations: false, language: 'en', selectedFiat: 'eur' }), kv: vi.fn() }))
vi.mock('@/stores/mini-apps', () => ({ useMiniApps: () => ({ isLoading: false, logoFor: () => '' }) }))
vi.mock('@/stores/mini-app-catalog', () => ({ useMiniAppCatalog: vi.fn(), competitionCycleNumber: vi.fn() }))
vi.mock('@/stores/feature-flags', () => ({ useFeatureFlags: vi.fn() }))
vi.mock('@/composables/useModal', () => ({ Modal: {}, useModal: () => ({ showModal: vi.fn() }) }))
vi.mock('@/composables/useMiniAppHost', () => ({ isMiniAppActive: { value: false } }))
vi.mock('@/lib/mini-app-launcher', () => ({ launchMiniApp: vi.fn(), openingMiniAppUrl: { value: null } }))
vi.mock('@/lib/analytics', () => ({ trackMyAppsMetric }))
vi.mock('@/lib/system-gestures', () => ({ SystemGestures: { setExclusionRects } }))
vi.mock('@capacitor/core', async importOriginal => ({ ...await importOriginal<typeof import('@capacitor/core')>(), Capacitor: { getPlatform: () => 'android', isPluginAvailable: () => true } }))
vi.mock('@/i18n/i18n-setup', () => ({ i18n: { t: (value: string) => value }, withoutContext: (value: string) => value }))
vi.mock('@capacitor/haptics', () => ({ Haptics: { impact: async () => {} }, ImpactStyle: {} }))

const translate = (value: string, params: Record<string, unknown> = {}) => value.replace(/\{(\w+)\}/g, (_, key) => String(params[key]))
const catalogEntry = (size: TileSize): Entry => ({ id: CATALOG, size, page: 0, column: 0, row: 0, columns: dimensions[size][0], rows: dimensions[size][1] })

function mountMyApps() {
  const library = reactive({
    page: 1,
    ready: true,
    size: 'large' as TileSize,
    entries: [catalogEntry('large')],
    pages: [[catalogEntry('large')]],
    adds: [],
    promos: [],
    popular: [],
    listings: new Map(),
    groupLabels: {},
    fits: vi.fn(() => true),
    endSession: vi.fn(),
    resize(size: TileSize) {
      library.size = size
      library.entries = [catalogEntry(size)]
      library.pages = [library.entries]
    },
  })
  useMyApps.mockReturnValue(library)
  const wrapper = mount(MyApps, {
    props: { offset: motionValue(0) },
    global: {
      mocks: { $t: translate },
      stubs: { MiniAppLaunchSplash: true, MiniAppMenu: { template: '<div class="card"><slot name="actions" /></div>' }, AnimatePresence: { template: '<div><slot /></div>' } },
    },
  })
  return { library, wrapper }
}

function touch(target: Element, type: string, clientX: number, clientY: number, isPrimary = true) {
  target.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, clientX, clientY }), { isPrimary, pointerId: isPrimary ? 1 : 2 }))
  return flushPromises()
}

async function pickSize(wrapper: ReturnType<typeof mountMyApps>['wrapper'], label: string) {
  await wrapper.get('[data-entry=catalog]').trigger('pointerdown', { button: 0, isPrimary: true })
  vi.advanceTimersByTime(420)
  await flushPromises()
  await wrapper.findAll('.card .action').find(action => action.text() === 'Widgets')!.trigger('click')
  await wrapper.findAll('.preview').find(preview => preview.text().includes(label))!.trigger('click')
}

describe('my Apps drag', () => {
  const app = { id: 'nimiq/app', name: 'App', url: 'https://example.com/', category: 'Games', logo: 'logo.svg', description: '', submissions: [] } as unknown as Listing

  async function lift(size: TileSize, clientX: number, clientY: number) {
    const { library, wrapper } = mountMyApps()
    const entry: Entry = { id: app.id, app, size, page: 0, column: 0, row: 2, columns: dimensions[size][0], rows: dimensions[size][1] }
    const drag = { arrangement: vi.fn((): { id: string, breakBefore?: boolean }[] => []), persist: vi.fn(), move: vi.fn(), moveNear: vi.fn(), toggle: vi.fn() }
    Object.assign(library, { entries: [entry], pages: [[entry]], listings: new Map([[app.id, app]]), ...drag })
    await flushPromises()
    vi.advanceTimersByTime(100)
    const target = wrapper.get(`[data-entry="${app.id}"]`).element
    await touch(target, 'pointerdown', clientX, clientY)
    vi.advanceTimersByTime(420)
    const send = (type: string, x: number, y: number) => touch(wrapper.get('.library').element, type, x, y)
    await send('pointermove', clientX, clientY - 20)
    const overRemove = () => wrapper.get('.remove-zone').classes('over')
    return { drag, library, wrapper, send, overRemove }
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    trackMyAppsMetric.mockReset()
    Element.prototype.setPointerCapture = vi.fn()
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return this.classList.contains('remove-zone') ? new DOMRect(140, 8, 120, 44) : new DOMRect(0, 73, 400, 600)
    })
    vi.spyOn(globalThis, 'getComputedStyle').mockReturnValue({ columnGap: '0px', rowGap: '0px', gridTemplateColumns: '100px 100px 100px 100px', gridTemplateRows: '100px 100px 100px 100px 100px 100px' } as CSSStyleDeclaration)
    return () => {
      vi.useRealTimers()
      vi.restoreAllMocks()
    }
  })

  it.each([
    { grabbed: 'by its top edge', from: 280, to: 80 },
    { grabbed: 'in the middle', from: 420, to: 220 },
    { grabbed: 'in the middle and pushed past the top row', from: 420, to: 130 },
  ])('moves a big card to the top row when held $grabbed', async ({ from, to }) => {
    const { drag, wrapper, send, overRemove } = await lift('showcase', 200, from)
    await send('pointermove', 200, to)
    expect(overRemove()).toBe(false)
    vi.advanceTimersByTime(160)
    expect(drag.moveNear).toHaveBeenLastCalledWith(app.id, 0, 0)
    await send('pointerup', 200, to)
    expect(drag.toggle).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('removes a big card only when the finger is on Remove', async () => {
    const { drag, wrapper, send, overRemove } = await lift('showcase', 200, 280)
    await send('pointermove', 200, 53)
    expect(overRemove()).toBe(false)
    await send('pointermove', 200, 50)
    expect(overRemove()).toBe(true)
    await send('pointerup', 200, 50)
    expect(drag.toggle).toHaveBeenCalledWith(app.id, 'my_apps')
    wrapper.unmount()
  })

  it('reports a reorder only when a card ends up somewhere else', async () => {
    const { drag, library, wrapper, send } = await lift('large', 200, 280)
    const [entry] = library.entries
    drag.arrangement.mockReturnValue([{ id: app.id, breakBefore: true }])
    await send('pointerup', 200, 260)
    expect(drag.persist).toHaveBeenCalledOnce()
    expect(trackMyAppsMetric).not.toHaveBeenCalled()
    const target = wrapper.get(`[data-entry="${app.id}"]`).element
    vi.advanceTimersByTime(100)
    await touch(target, 'pointerdown', 200, 280)
    vi.advanceTimersByTime(420)
    await send('pointermove', 200, 260)
    library.entries = [{ ...entry, page: 1 }]
    await send('pointerup', 200, 260)
    expect(trackMyAppsMetric).toHaveBeenCalledExactlyOnceWith({ event: 'layout_changed', action: 'reorder', appId: app.id })
    wrapper.unmount()
  })

  it('keeps the wider Remove area for icons', async () => {
    const { wrapper, send, overRemove } = await lift('icon', 50, 300)
    await send('pointermove', 200, 90)
    expect(overRemove()).toBe(true)
    wrapper.unmount()
  })
})

describe('my Apps resize mode', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    trackMyAppsMetric.mockReset()
    setExclusionRects.mockClear()
    Element.prototype.setPointerCapture = vi.fn()
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 600))
    vi.spyOn(globalThis, 'getComputedStyle').mockReturnValue({ columnGap: '0px', rowGap: '0px', gridTemplateColumns: '100px 100px 100px 100px', gridTemplateRows: '100px 100px 100px 100px 100px 100px' } as CSSStyleDeclaration)
    return () => {
      vi.useRealTimers()
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    }
  })

  it('resizes from the list and by hand without a notification', async () => {
    const { library, wrapper } = mountMyApps()
    await pickSize(wrapper, '4 × 1')
    expect(library.size).toBe('banner')
    expect(wrapper.find('.toast').exists()).toBe(false)
    expect(trackMyAppsMetric).toHaveBeenLastCalledWith({ event: 'layout_changed', action: 'resize', appId: CATALOG, size: 'banner' })
    vi.advanceTimersByTime(100)
    const handle = wrapper.get('.mark.s').element
    for (const [type, clientY] of [['pointerdown', 100], ['pointermove', 300], ['pointerup', 300]] as const)
      await touch(handle, type, 200, clientY)
    expect(library.size).toBe('showcase')
    expect(wrapper.find('.toast').exists()).toBe(false)
    expect(trackMyAppsMetric).toHaveBeenLastCalledWith({ event: 'layout_changed', action: 'resize', appId: CATALOG, size: 'showcase' })
    wrapper.unmount()
  })

  it('keeps the held line under the finger and settles it on the card after release', async () => {
    const { library, wrapper } = mountMyApps()
    await pickSize(wrapper, '4 × 2')
    vi.advanceTimersByTime(100)
    const handle = wrapper.get('.mark.s').element
    const send = (type: string, clientY: number) => touch(handle, type, 200, clientY)
    const expectBottomLine = (expected: number) => vi.waitFor(() => {
      const { transform, height } = wrapper.get<HTMLElement>('.frame').element.style
      expect(Number.parseFloat(transform.split('translateY(')[1]) + Number.parseFloat(height)).toBeCloseTo(expected)
    })
    await expectBottomLine(205.5)
    await send('pointerdown', 200)
    await send('pointermove', 230)
    await expectBottomLine(235.5)
    expect(library.size).toBe('large')
    await send('pointermove', 280)
    await expectBottomLine(285.5)
    expect(library.size).toBe('showcase')
    await send('pointerup', 280)
    await expectBottomLine(303)
    wrapper.unmount()
  })

  it.each([
    { limit: 'Page full', metric: 'full', page: 'is full', from: '4 × 2', to: 280, size: 'large' },
    { limit: 'Max size reached', metric: 'max', page: 'has room', from: '4 × 2', to: 420, size: 'expanded' },
  ])('turns the line red with "$limit" when the page $page', async ({ limit, metric, from, to, size }) => {
    const { library, wrapper } = mountMyApps()
    library.fits.mockReturnValue(limit !== 'Page full')
    await pickSize(wrapper, from)
    vi.advanceTimersByTime(100)
    const handle = wrapper.get('.mark.s').element
    const send = (type: string, clientY: number) => touch(handle, type, 200, clientY)
    await send('pointerdown', 200)
    expect(wrapper.find('.limit').exists()).toBe(false)
    await send('pointermove', to)
    expect(library.size).toBe(size)
    expect(wrapper.get('.frame').classes()).toContain('limited')
    expect(wrapper.get('.limit').text()).toBe(limit)
    await send('pointermove', 200)
    expect(wrapper.find('.limit').exists()).toBe(false)
    await send('pointermove', to)
    await send('pointerup', to)
    expect(wrapper.get('.frame').classes()).not.toContain('limited')
    expect(trackMyAppsMetric.mock.calls.filter(([call]) => call.event === 'resize_blocked')).toEqual([[{ event: 'resize_blocked', appId: CATALOG, limit: metric, size }]])
    wrapper.unmount()
  })

  it('keeps the frame on the card when the rows are taller than the page', async () => {
    vi.mocked(Element.prototype.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, 400, 450))
    const { wrapper } = mountMyApps()
    await pickSize(wrapper, '4 × 2')
    expect(wrapper.get<HTMLElement>('[data-entry=catalog] .tile').element.style.height).toBe('200px')
    wrapper.unmount()
  })

  it.each([
    { corner: 'nw', from: [0, 0], to: [399, 199] },
    { corner: 'ne', from: [400, 0], to: [1, 199] },
    { corner: 'sw', from: [0, 200], to: [399, 1] },
    { corner: 'se', from: [400, 200], to: [1, 1] },
  ])('keeps the frame around the icon when the $corner corner is pulled far past it', async ({ corner, from, to }) => {
    const { library, wrapper } = mountMyApps()
    await pickSize(wrapper, '4 × 2')
    vi.advanceTimersByTime(100)
    const handle = wrapper.get(`.mark.${corner}`).element
    await touch(handle, 'pointerdown', from[0], from[1])
    await touch(handle, 'pointermove', to[0], to[1])
    expect(library.size).toBe('icon')
    await vi.waitFor(() => {
      const { width, height } = wrapper.get<HTMLElement>('.frame').element.style
      expect({ width, height }).toEqual({ width: '66px', height: '66px' })
    })
    wrapper.unmount()
  })

  it('leaves a resize to the finger that started it', async () => {
    const { library, wrapper } = mountMyApps()
    await pickSize(wrapper, '4 × 2')
    vi.advanceTimersByTime(100)
    const handle = wrapper.get('.mark.s').element
    await touch(handle, 'pointerdown', 200, 200)
    await touch(wrapper.get('.library').element, 'pointerdown', 50, 500, false)
    await touch(wrapper.get('.mark.n').element, 'pointerdown', 200, 0, false)
    await touch(wrapper.get('.library').element, 'pointermove', 50, 400, false)
    await touch(wrapper.get('.library').element, 'pointerup', 50, 400, false)
    expect(library.size).toBe('large')
    await touch(handle, 'pointermove', 200, 280)
    expect(library.size).toBe('showcase')
    await touch(handle, 'pointerup', 200, 280)
    expect(trackMyAppsMetric).toHaveBeenLastCalledWith({ event: 'layout_changed', action: 'resize', appId: CATALOG, size: 'showcase' })
    wrapper.unmount()
  })

  it('leaves resize mode when the window changes size', async () => {
    const { wrapper } = mountMyApps()
    await pickSize(wrapper, '4 × 2')
    expect(wrapper.find('.frame').exists()).toBe(true)
    window.dispatchEvent(new Event('resize'))
    await flushPromises()
    expect(wrapper.find('.frame').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps the back gesture off the handles while a card is selected', async () => {
    vi.stubGlobal('devicePixelRatio', 3)
    const { wrapper } = mountMyApps()
    await pickSize(wrapper, '4 × 2')
    const { rects } = setExclusionRects.mock.lastCall![0]
    expect(rects).toHaveLength(6)
    expect(rects[0]).toEqual({ left: -61, top: -76, right: 59, bottom: 44 })
    await touch(wrapper.get('.library').element, 'pointerdown', 200, 500)
    expect(setExclusionRects).toHaveBeenLastCalledWith({ rects: [] })
    wrapper.unmount()
  })
})

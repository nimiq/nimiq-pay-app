import type { VueWrapper } from '@vue/test-utils'
import type { MyAppsGrab } from '@/lib/my-apps-pager'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, inject, nextTick, ref } from 'vue'
import { myAppsGrabKey, myAppsPagerPageKey } from '@/lib/my-apps-pager'
import MyAppsPager from './MyAppsPager.vue'

vi.mock('pinia', () => ({
  storeToRefs: <T>(store: T) => store,
}))

vi.mock('@/stores/app', () => ({
  useApp: () => ({ showAnimations: ref(true) }),
}))

const { pages, shown } = await vi.hoisted(async () => {
  const { ref } = await import('vue')
  return { pages: ref(2), shown: ref<{ page: number, tileId: string }>() }
})
vi.mock('@/stores/my-apps', () => ({
  useMyApps: () => ({ pages, shown }),
}))

enableAutoUnmount(afterEach)

let grab: MyAppsGrab | undefined
const PagerPageProbe = defineComponent({
  setup: () => {
    grab = inject(myAppsGrabKey)
    return { pagerPage: inject(myAppsPagerPageKey) }
  },
  template: '<output data-testid="pager-page">{{ pagerPage }}</output>',
})

const translate = (key: string, values?: Record<string, unknown>) => key.replace(/\{(\w+)\}/g, (_, name) => String(values?.[name]))

async function mountPager(props: { disabled?: boolean } = {}) {
  const wrapper: VueWrapper<InstanceType<typeof MyAppsPager>> = mount(MyAppsPager, {
    attachTo: document.body,
    props: {
      'page': 0,
      ...props,
      'onUpdate:page': (page: number) => wrapper.setProps({ page }),
    },
    slots: {
      home: `
        <div data-testid="home">
          <PagerPageProbe />
          <ul data-pager-ignore><li data-testid="card">Card</li></ul>
          <div data-testid="scroller" style="overflow-x: auto"><span data-testid="scroller-item">Item</span></div>
          <input data-testid="input">
        </div>`,
      page: '<template #page="{ index }"><div :data-testid="\'page-\' + index">Page</div></template>',
    },
    global: { mocks: { $t: translate }, components: { PagerPageProbe } },
  })
  await nextTick()
  return wrapper
}

function pointer(target: Element, type: 'pointerdown' | 'pointermove' | 'pointerup', x: number, y = 100, pointerId?: number) {
  const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y })
  if (pointerId !== undefined)
    Object.defineProperty(event, 'pointerId', { value: pointerId })
  target.dispatchEvent(event)
}

async function pan(target: Element, path: Array<{ x: number, y?: number, after: number }>) {
  pointer(target, 'pointerdown', 300)
  for (const { x, y, after } of path) {
    vi.advanceTimersByTime(after)
    pointer(target, 'pointermove', x, y)
  }
  vi.advanceTimersByTime(16)
  const last = path.at(-1)!
  pointer(target, 'pointerup', last.x, last.y)
  await nextTick()
}

describe('myAppsPager', () => {
  beforeEach(() => {
    pages.value = 2
    shown.value = undefined
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(390)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('turns to My Apps on a pan past 20 % of the width', async () => {
    const wrapper = await mountPager()
    await pan(wrapper.get('[data-testid="home"]').element, [{ x: 290, after: 400 }, { x: 180, after: 400 }])

    expect(wrapper.props('page')).toBe(1)
  })

  it('turns the page on a fast short swipe', async () => {
    const wrapper = await mountPager()
    await pan(wrapper.get('[data-testid="home"]').element, [{ x: 280, after: 20 }, { x: 250, after: 20 }])

    expect(wrapper.props('page')).toBe(1)
  })

  it('stays on Home after a short slow pan', async () => {
    const wrapper = await mountPager()
    await pan(wrapper.get('[data-testid="home"]').element, [{ x: 290, after: 400 }, { x: 240, after: 400 }])

    expect(wrapper.props('page')).toBe(0)
  })

  it('leaves a mostly vertical move to the page', async () => {
    const wrapper = await mountPager()
    await pan(wrapper.get('[data-testid="home"]').element, [{ x: 280, y: 130, after: 50 }, { x: 150, y: 400, after: 50 }])

    expect(wrapper.props('page')).toBe(0)
  })

  it('leaves a pan that starts on a data-pager-ignore element to that element', async () => {
    const wrapper = await mountPager()
    await pan(wrapper.get('[data-testid="card"]').element, [{ x: 290, after: 400 }, { x: 100, after: 400 }])

    expect(wrapper.props('page')).toBe(0)
  })

  it('leaves a pan inside a horizontal scroller to the scroller', async () => {
    const wrapper = await mountPager()
    Object.defineProperty(wrapper.get('[data-testid="scroller"]').element, 'scrollWidth', { value: 800 })
    await pan(wrapper.get('[data-testid="scroller-item"]').element, [{ x: 290, after: 400 }, { x: 100, after: 400 }])

    expect(wrapper.props('page')).toBe(0)
  })

  it('changes page with the arrow keys while focus is not in a text field', async () => {
    const wrapper = await mountPager()
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await nextTick()
    expect(wrapper.props('page')).toBe(1)

    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    await nextTick()
    expect(wrapper.props('page')).toBe(0)

    const input = wrapper.get('[data-testid="input"]').element as HTMLInputElement
    input.focus()
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await nextTick()
    expect(wrapper.props('page')).toBe(0)
  })

  it('lists Home and each My Apps page as tabs that go to their page', async () => {
    const wrapper = await mountPager()
    const tabs = wrapper.get('[role="tablist"]').findAll('button')
    expect(wrapper.get('[role="tablist"]').attributes('id')).toBe('my-apps-dots')

    expect(tabs.map(tab => tab.attributes('aria-label'))).toEqual(['Home', 'My Apps, page 1', 'My Apps, page 2'])
    expect(tabs[0].attributes('aria-selected')).toBe('true')

    await tabs[2].trigger('click')

    expect(wrapper.props('page')).toBe(2)
    expect(tabs[2].attributes('aria-selected')).toBe('true')
    expect(tabs[0].attributes('aria-selected')).toBe('false')
  })

  it('follows the finger without a transition and slides into place on release', async () => {
    const wrapper = await mountPager()
    const home = wrapper.get('[data-testid="home"]').element
    const track = wrapper.get('[data-testid="my-apps-pager-track"]')

    pointer(home, 'pointerdown', 300)
    vi.advanceTimersByTime(400)
    pointer(home, 'pointermove', 250)
    await nextTick()
    expect(track.attributes('style')).toContain('-50px')
    expect(track.classes()).not.toContain('transition-transform')

    vi.advanceTimersByTime(400)
    pointer(home, 'pointerup', 150)
    await nextTick()
    expect(track.attributes('style')).toContain('calc(-100% + 0px)')
    expect(track.classes()).toEqual(expect.arrayContaining(['transition-transform', 'motion-reduce:transition-none']))
  })

  it('tells the pages inside it which page is shown', async () => {
    const wrapper = await mountPager()
    expect(wrapper.get('[data-testid="pager-page"]').text()).toBe('0')

    await wrapper.get('[aria-label="My Apps, page 1"]').trigger('click')

    expect(wrapper.get('[data-testid="pager-page"]').text()).toBe('1')
  })

  it('takes no pans or arrow keys and hides the dots while disabled', async () => {
    const wrapper = await mountPager({ disabled: true })
    await pan(wrapper.get('[data-testid="home"]').element, [{ x: 290, after: 400 }, { x: 100, after: 400 }])
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await nextTick()

    expect(wrapper.props('page')).toBe(0)
    expect(wrapper.find('[role="tablist"]').exists()).toBe(false)
  })

  it('renders a page slot for each My Apps page', async () => {
    const wrapper = await mountPager()

    expect(wrapper.find('[data-testid="page-0"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="page-1"]').exists()).toBe(true)
  })

  it('takes no pan while a page holds or drags a tile, even one that held it after the finger went down', async () => {
    const wrapper = await mountPager()
    const home = wrapper.get('[data-testid="home"]').element
    grab!.owner = 0
    await pan(home, [{ x: 290, after: 400 }, { x: 100, after: 400 }])
    expect(wrapper.props('page')).toBe(0)

    grab!.owner = undefined
    pointer(home, 'pointerdown', 300)
    pointer(home, 'pointermove', 297)
    grab!.owner = 0
    pointer(home, 'pointermove', 100)
    pointer(home, 'pointerup', 100)
    await nextTick()
    expect(wrapper.props('page')).toBe(0)
    expect(wrapper.get('[data-testid="my-apps-pager-track"]').attributes('style')).toContain('calc(0% + 0px)')

    grab!.owner = undefined
    await pan(home, [{ x: 290, after: 400 }, { x: 100, after: 400 }])
    expect(wrapper.props('page')).toBe(1)
  })

  it('takes no arrow keys while a page holds or drags a tile', async () => {
    const wrapper = await mountPager()
    grab!.owner = 0
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await nextTick()
    expect(wrapper.props('page')).toBe(0)

    grab!.owner = undefined
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await nextTick()
    expect(wrapper.props('page')).toBe(1)
  })

  it('takes no press on the dots while a page holds a tile, so the tile\'s handles over them get it', async () => {
    const wrapper = await mountPager()
    const pressable = () => wrapper.findAll('[role="tab"]').map(tab => [tab.classes('pointer-events-auto'), tab.classes('pointer-events-none')])
    expect(pressable()).toEqual([[true, false], [true, false], [true, false]])
    grab!.owner = 0
    await nextTick()
    expect(pressable()).toEqual([[false, true], [false, true], [false, true]])
    grab!.owner = undefined
    await nextTick()
    expect(pressable()).toEqual([[true, false], [true, false], [true, false]])
  })

  it('keeps the page that holds a tile reachable while a drag shows another page', async () => {
    const wrapper = await mountPager()
    const isInert = (index: number) => wrapper.get(`[data-testid="page-${index}"]`).element.parentElement!.getAttribute('inert') === 'true'
    await wrapper.setProps({ page: 2 })
    grab!.owner = 0
    await nextTick()
    expect(isInert(0)).toBe(false)
    expect(isInert(1)).toBe(false)

    grab!.owner = undefined
    await nextTick()
    expect(isInert(0)).toBe(true)
    expect(isInert(1)).toBe(false)
  })

  it('takes a new pan after one whose pointerup never came', async () => {
    const wrapper = await mountPager()
    const home = wrapper.get('[data-testid="home"]').element
    pointer(home, 'pointerdown', 300, 100, 1)
    vi.advanceTimersByTime(400)
    pointer(home, 'pointermove', 250, 100, 1)
    await nextTick()

    pointer(home, 'pointerdown', 300, 100, 2)
    vi.advanceTimersByTime(400)
    pointer(home, 'pointermove', 183, 100, 2)
    vi.advanceTimersByTime(400)
    pointer(home, 'pointerup', 183, 100, 2)
    await nextTick()
    expect(wrapper.props('page')).toBe(1)
    expect(wrapper.get('[data-testid="my-apps-pager-track"]').attributes('style')).toContain('calc(-100% + 0px)')
  })

  it('adds the page a drag opened past the last one until the drag ends', async () => {
    const wrapper = await mountPager()
    grab!.drag = { id: 'x', newPage: true }
    await nextTick()
    expect(wrapper.find('[data-testid="page-2"]').exists()).toBe(true)
    expect(wrapper.get('[role="tablist"]').findAll('button')).toHaveLength(4)
    await wrapper.get('[aria-label="My Apps, page 3"]').trigger('click')
    expect(wrapper.props('page')).toBe(3)

    grab!.drag = undefined
    await nextTick()
    expect(wrapper.props('page')).toBe(2)
    expect(wrapper.find('[data-testid="page-2"]').exists()).toBe(false)
  })

  it('turns to the page of the tile View shows, once it takes pages again', async () => {
    pages.value = 3
    const wrapper = await mountPager({ disabled: true })
    shown.value = { page: 1, tileId: 'app https://b.example/' }
    await flushPromises()
    expect(wrapper.props('page')).toBe(0)

    await wrapper.setProps({ disabled: false })
    await flushPromises()
    expect(wrapper.props('page')).toBe(2)

    shown.value = { page: 5, tileId: 'app https://c.example/' }
    await flushPromises()
    expect(wrapper.props('page')).toBe(3)
    expect(shown.value).toEqual({ page: 5, tileId: 'app https://c.example/' })
  })

  it('moves to the last page left when My Apps loses pages', async () => {
    const wrapper = await mountPager()
    await wrapper.get('[aria-label="My Apps, page 2"]').trigger('click')
    expect(wrapper.props('page')).toBe(2)

    pages.value = 1
    await nextTick()

    expect(wrapper.props('page')).toBe(1)
    expect(wrapper.find('[data-testid="page-1"]').exists()).toBe(false)
    expect(wrapper.get('[role="tablist"]').findAll('button')).toHaveLength(2)
  })

  it('is Home alone while My Apps has no pages: no dots, no pan, no arrow key, no page for a drag, nothing held over its touches, and back on Home at once when the pages go', async () => {
    const touchmoves = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter(([type, , options]) => type === 'touchmove' && (options as AddEventListenerOptions | undefined)?.passive === false).length
    const added = vi.spyOn(EventTarget.prototype, 'addEventListener')
    const removed = vi.spyOn(EventTarget.prototype, 'removeEventListener')
    const wrapper = await mountPager()
    await wrapper.get('[aria-label="My Apps, page 1"]').trigger('click')
    expect(wrapper.props('page')).toBe(1)
    expect([touchmoves(added), touchmoves(removed)]).toEqual([1, 0])

    pages.value = 0
    await nextTick()
    expect(wrapper.props('page')).toBe(0)
    expect(wrapper.get('[data-testid="my-apps-pager-track"]').classes()).not.toContain('transition-transform')
    expect(wrapper.find('[data-testid="page-0"]').exists()).toBe(false)
    expect(wrapper.find('[role="tablist"]').exists()).toBe(false)
    expect([touchmoves(added), touchmoves(removed)]).toEqual([1, 1])
    grab!.drag = { id: 'x', newPage: true }
    await nextTick()
    expect(wrapper.find('[data-testid="page-0"]').exists()).toBe(false)
    expect(wrapper.find('[role="tablist"]').exists()).toBe(false)
    grab!.drag = undefined
    await nextTick()

    const track = wrapper.get('[data-testid="my-apps-pager-track"]')
    const home = wrapper.get('[data-testid="home"]').element
    pointer(home, 'pointerdown', 300)
    vi.advanceTimersByTime(400)
    pointer(home, 'pointermove', 180)
    await nextTick()
    expect(track.attributes('style')).toContain('+ 0px')
    pointer(home, 'pointerup', 180)
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await nextTick()
    expect(wrapper.props('page')).toBe(0)
    await wrapper.setProps({ page: 1 })
    await nextTick()
    expect(wrapper.props('page')).toBe(0)

    pages.value = 2
    await nextTick()
    expect(wrapper.get('[role="tablist"]').findAll('button')).toHaveLength(3)
    expect([touchmoves(added), touchmoves(removed)]).toEqual([2, 1])
    await pan(home, [{ x: 290, after: 400 }, { x: 180, after: 400 }])
    expect(wrapper.props('page')).toBe(1)
  })

  it('lets go of a swipe in progress when the pages go, so Home is not left pulled aside under the finger', async () => {
    const wrapper = await mountPager()
    const home = wrapper.get('[data-testid="home"]').element
    const track = wrapper.get('[data-testid="my-apps-pager-track"]')
    pointer(home, 'pointerdown', 300)
    vi.advanceTimersByTime(400)
    pointer(home, 'pointermove', 250)
    await nextTick()
    expect(track.attributes('style')).toContain('-50px')

    pages.value = 0
    await nextTick()
    expect(track.attributes('style')).toContain('calc(0% + 0px)')
    pointer(home, 'pointermove', 200)
    await nextTick()
    expect(track.attributes('style')).toContain('calc(0% + 0px)')

    pages.value = 1
    await nextTick()
    pointer(home, 'pointerup', 100)
    await nextTick()
    expect(wrapper.props('page')).toBe(0)
  })
})

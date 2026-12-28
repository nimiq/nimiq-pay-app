import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { useCarousel } from './useCarousel'

vi.mock('@/composables/useLogger', () => ({
  useLogger: () => ({ log: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))

describe('useCarousel', () => {
  const scrolledTo: string[] = []
  let resizeScroller: (width: number, height: number) => void
  const activeIndex = ref(0)
  let goToSlide: (index: number) => void
  const Carousel = defineComponent({
    setup() {
      const scroller = ref<HTMLElement>()
      ;({ goToSlide } = useCarousel(scroller, { activeIndex }))
      return () => h('ul', { ref: scroller }, [h('li', { id: 'first' }), h('li', { id: 'second' })])
    },
  })

  beforeEach(() => {
    scrolledTo.length = 0
    activeIndex.value = 0
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0)
      return 0
    })
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: ResizeObserverCallback) {
        resizeScroller = (width, height) => callback([{ contentRect: { width, height } } as ResizeObserverEntry], this as unknown as ResizeObserver)
      }

      observe() {}
      disconnect() {}
    })
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolledTo.push(this.id)
    }
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('stays on a slide reached right after mount', () => {
    mount(Carousel)
    vi.advanceTimersByTime(30)
    goToSlide(1)
    vi.advanceTimersByTime(50)

    expect(activeIndex.value).toBe(1)
    expect(scrolledTo.at(-1)).toBe('second')
  })

  it('shows the active slide once a hidden scroller is laid out', async () => {
    mount(Carousel)
    await nextTick()
    goToSlide(1)
    scrolledTo.length = 0

    resizeScroller(393, 600)

    expect(scrolledTo).toEqual(['second'])
  })

  it('leaves a slide transition running when only the height changes', async () => {
    mount(Carousel)
    await nextTick()
    resizeScroller(393, 600)
    goToSlide(1)
    scrolledTo.length = 0

    resizeScroller(393, 800)

    expect(scrolledTo).toEqual([])
  })
})

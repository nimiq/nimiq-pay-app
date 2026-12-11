import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { useCarousel } from './useCarousel'

vi.mock('@/composables/useLogger', () => ({
  useLogger: () => ({ log: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))

describe('useCarousel', () => {
  const scrolledTo: string[] = []

  beforeEach(() => {
    scrolledTo.length = 0
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0)
      return 0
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
    const activeIndex = ref(0)
    const Carousel = defineComponent({
      setup(_, { expose }) {
        const scroller = ref<HTMLElement>()
        const { goToSlide } = useCarousel(scroller, { activeIndex })
        expose({ goToSlide })
        return () => h('ul', { ref: scroller }, [h('li', { id: 'first' }), h('li', { id: 'second' })])
      },
    })

    const wrapper = mount(Carousel)
    vi.advanceTimersByTime(30)
    ;(wrapper.vm as unknown as { goToSlide: (index: number) => void }).goToSlide(1)
    vi.advanceTimersByTime(50)

    expect(activeIndex.value).toBe(1)
    expect(scrolledTo.at(-1)).toBe('second')
  })
})

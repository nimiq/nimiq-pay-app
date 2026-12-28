import type { PanInfo } from 'motion-v'
import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { useSwipeDismiss } from './useSwipeDismiss'

const pan = (x: number, vx = 0) => ({ offset: { x, y: 0 }, velocity: { x: vx, y: 0 }, point: { x: 0, y: 0 }, delta: { x: 0, y: 0 } }) as PanInfo
const event = new Event('pointerup') as PointerEvent
const fallback = { y: 16, opacity: 0 }

describe('useSwipeDismiss', () => {
  it('keeps the notice after a short slow drag', async () => {
    const dismiss = vi.fn()
    const { endSwipe } = useSwipeDismiss(dismiss)
    await endSwipe(event, pan(40, 200))
    expect(dismiss).not.toHaveBeenCalled()
  })

  it('dismisses toward the swipe after a long drag or a flick', async () => {
    const exits: unknown[] = []
    const swipe = useSwipeDismiss(() => exits.push(swipe.exit(fallback)))
    await swipe.endSwipe(event, pan(-120))
    await swipe.endSwipe(event, pan(10, 900))
    expect(exits).toEqual([{ x: '-120%', opacity: 0 }, { x: '120%', opacity: 0 }])
    await nextTick()
    expect(swipe.exit(fallback)).toBe(fallback)
  })
})

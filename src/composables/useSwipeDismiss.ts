import type { PanInfo } from 'motion-v'
import { nextTick, shallowRef } from 'vue'

export function useSwipeDismiss(dismiss: () => void) {
  const direction = shallowRef(0)

  async function endSwipe(_event: PointerEvent, { offset, velocity }: PanInfo) {
    if (Math.abs(offset.x) < 80 && Math.abs(velocity.x) < 500)
      return
    direction.value = Math.sign(offset.x || velocity.x)
    await nextTick()
    dismiss()
    await nextTick()
    direction.value = 0
  }

  function exit<T extends object>(fallback: T) {
    return direction.value ? { x: `${direction.value * 120}%`, opacity: 0 } : fallback
  }

  return { endSwipe, exit }
}

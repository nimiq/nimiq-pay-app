import type { Directive } from 'vue'
import { onLongPress } from '@vueuse/core'

type HoldHandler = (event: PointerEvent) => void

const holds = new WeakMap<HTMLElement, { handler: HoldHandler, held: boolean, stop: () => void }>()

export const vHold: Directive<HTMLElement, HoldHandler> = {
  mounted(element, { value }) {
    const state = { handler: value, held: false, stop: () => {} }
    state.stop = onLongPress(element, (event) => {
      state.held = true
      state.handler(event)
    }, { delay: 450, distanceThreshold: 10 })
    element.addEventListener('pointerdown', () => state.held = false)
    element.addEventListener('contextmenu', event => event.preventDefault())
    element.addEventListener('dragstart', event => event.preventDefault())
    element.addEventListener('click', (event) => {
      if (state.held)
        event.stopImmediatePropagation()
    }, { capture: true })
    holds.set(element, state)
  },
  updated(element, { value }) {
    const state = holds.get(element)
    if (state)
      state.handler = value
  },
  unmounted(element) {
    holds.get(element)?.stop()
  },
}

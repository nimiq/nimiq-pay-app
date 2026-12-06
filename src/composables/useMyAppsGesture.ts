import type { Ref } from 'vue'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { tryOnScopeDispose, useEventListener } from '@vueuse/core'
import { ref } from 'vue'

export const HOLD_MS = 420
export const SLOP_PX = 8

interface Press { pointerId: number, x: number, y: number, timer?: ReturnType<typeof setTimeout>, held: boolean }

const isHoldUi = (target: EventTarget | null) => target instanceof Element && !!target.closest('[data-hold-ui]')

/**
 * Press and hold on the tiles of a My Apps grid: `[data-tile]` elements, held after 420 ms unless they carry `data-no-hold`.
 * The card and the More actions buttons carry `data-hold-ui`: pressing them neither taps a tile nor lets the held one go.
 */
export function useMyAppsGesture(gridEl: Ref<HTMLElement | undefined>, options: { onTap: (id: string) => void, onHold: (id: string) => void }) {
  const heldId = ref<string>()
  let press: Press | undefined
  let swallowsClick = false
  let movedAway = false

  const inGrid = (target: EventTarget | null): target is Element => target instanceof Element && !!gridEl.value?.contains(target)

  function tileOf(target: EventTarget | null): HTMLElement | undefined {
    return inGrid(target) && !isHoldUi(target) ? target.closest<HTMLElement>('[data-tile]') ?? undefined : undefined
  }

  function hold(id: string) {
    if (heldId.value === id)
      return
    heldId.value = id
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => {})
    options.onHold(id)
  }

  function release() {
    heldId.value = undefined
  }

  function endPress() {
    clearTimeout(press?.timer)
    press = undefined
  }

  function swallow(event: Event) {
    event.preventDefault()
    event.stopPropagation()
  }

  useEventListener(window, 'pointerdown', (event: PointerEvent) => {
    if (event.isPrimary === false)
      return
    swallowsClick = false
    movedAway = false
    const tile = tileOf(event.target)
    if (heldId.value !== undefined && !isHoldUi(event.target) && tile?.dataset.tile !== heldId.value) {
      release()
      swallowsClick = true
    }
    if (!tile || press || event.button > 0)
      return
    const id = tile.dataset.tile!
    press = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, held: false }
    if (!tile.hasAttribute('data-no-hold')) {
      press.timer = setTimeout(() => {
        press!.held = true
        swallowsClick = true
        hold(id)
      }, HOLD_MS)
    }
  }, { capture: true })

  useEventListener(window, 'pointermove', (event: PointerEvent) => {
    if (!press || event.pointerId !== press.pointerId || Math.hypot(event.clientX - press.x, event.clientY - press.y) < SLOP_PX)
      return
    release()
    swallowsClick = true
    movedAway = true
    endPress()
  })

  useEventListener(window, ['pointerup', 'pointercancel'], (event: PointerEvent) => {
    if (event.isPrimary === false)
      return
    movedAway = false
    if (press && event.pointerId === press.pointerId)
      endPress()
  })

  // A keyboard or assistive click has detail 0 and is never the release of a press.
  useEventListener(window, 'click', (event: MouseEvent) => {
    if (swallowsClick && event.detail !== 0) {
      swallowsClick = false
      swallow(event)
      return
    }
    const id = tileOf(event.target)?.dataset.tile
    if (id === undefined)
      return
    const wasHeld = heldId.value === id
    release()
    if (wasHeld && event.detail !== 0)
      swallow(event)
    else
      options.onTap(id)
  }, { capture: true })

  useEventListener(window, 'contextmenu', (event: MouseEvent) => {
    if (!inGrid(event.target))
      return
    event.preventDefault()
    const tile = tileOf(event.target)
    if (tile && !tile.hasAttribute('data-no-hold') && !movedAway)
      hold(tile.dataset.tile!)
  })

  useEventListener(window, 'dragstart', (event: DragEvent) => {
    if (inGrid(event.target))
      event.preventDefault()
  })

  useEventListener(window, 'keydown', (event: KeyboardEvent) => {
    if (event.key === 'Escape')
      release()
  })

  tryOnScopeDispose(endPress)

  return { heldId, hold, release }
}

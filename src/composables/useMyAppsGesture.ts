import type { Ref } from 'vue'
import type { Handle } from '@/lib/my-apps-grid'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { tryOnScopeDispose, useEventListener } from '@vueuse/core'
import { ref, shallowRef } from 'vue'

const HOLD_MS = 420
const SLOP_PX = 8
const EDGE_PX = 24
const EDGE_FIRST_MS = 550
const EDGE_REPEAT_MS = 900
const REMOVE_GAP_PX = 4

type Edge = -1 | 0 | 1

function edgeAt(x: number, width: number): Edge {
  if (x < EDGE_PX)
    return -1
  return x > width - EDGE_PX ? 1 : 0
}

export interface TileDrag {
  id: string
  /** The tile's cell on screen when the drag started. */
  from: { left: number, top: number, width: number, height: number }
  /** How far the finger has moved since the press, in px. */
  dx: number
  dy: number
  /** The finger is over the band above the grid, where Remove is. */
  overRemove: boolean
}

export interface TileResize {
  id: string
  handle: Handle
  /** How far the finger has moved since the press, in px. */
  dx: number
  dy: number
}

interface Press { pointerId: number, x: number, y: number, tile: HTMLElement, timer?: ReturnType<typeof setTimeout>, held: boolean }

const isHoldUi = (target: EventTarget | null) => target instanceof Element && !!target.closest('[data-hold-ui]')

/**
 * Press and hold on the tiles of a My Apps grid: `[data-tile]` elements, held after 420 ms unless they carry `data-no-hold`. Holding the held tile again calls `onHold` again.
 * The card and the More actions buttons carry `data-hold-ui`: pressing them neither taps a tile nor lets the held one go.
 * Moving the finger on after the hold, or pressing the held tile again and moving, drags it: `onDrop` gets the drag as the last move left it
 * when the finger lifts, and `onEdge` the screen edge the finger holds, after 550 ms and then every 900 ms. Anything else ends the press,
 * and the drag as cancelled.
 * Pressing a `[data-handle]` of the held tile resizes it: `resize` follows the finger's movement, and `onResize` gets the last move when
 * the finger lifts. The tile stays held; anything that ends a press ends the resize as cancelled.
 */
export function useMyAppsGesture(gridEl: Ref<HTMLElement | undefined>, options: {
  onTap: (id: string) => void
  onHold: (id: string) => void
  onDrop?: (drag: TileDrag) => void
  onEdge?: (edge: -1 | 1) => void
  onResize?: (resize: TileResize) => void
}) {
  const heldId = ref<string>()
  const drag = shallowRef<TileDrag>()
  const resize = shallowRef<TileResize>()
  const pressing = ref(false)
  let press: Press | undefined
  let swallowsClick = false
  let movedAway = false
  let removeBelow = 0
  let edge: Edge = 0
  let edgeTimer: ReturnType<typeof setTimeout> | undefined

  const inGrid = (target: EventTarget | null): target is Element => target instanceof Element && !!gridEl.value?.contains(target)

  function tileOf(target: EventTarget | null): HTMLElement | undefined {
    return inGrid(target) && !isHoldUi(target) ? target.closest<HTMLElement>('[data-tile]') ?? undefined : undefined
  }

  function heldHandleOf(target: EventTarget | null): HTMLElement | undefined {
    const handle = inGrid(target) ? target.closest<HTMLElement>('[data-handle]') : null
    return handle && heldId.value !== undefined && handle.closest<HTMLElement>('[data-tile]')?.dataset.tile === heldId.value ? handle : undefined
  }

  function hold(id: string, again = false) {
    if ((heldId.value === id && !again) || drag.value)
      return
    heldId.value = id
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => {})
    options.onHold(id)
  }

  function endPress() {
    clearTimeout(press?.timer)
    press = undefined
    pressing.value = false
  }

  function endDrag() {
    clearTimeout(edgeTimer)
    edge = 0
    drag.value = undefined
  }

  function cancel() {
    endDrag()
    resize.value = undefined
    endPress()
  }

  function release() {
    heldId.value = undefined
    cancel()
  }

  function swallow(event: Event) {
    event.preventDefault()
    event.stopPropagation()
  }

  function moved({ clientX, clientY }: PointerEvent) {
    return { dx: clientX - press!.x, dy: clientY - press!.y, overRemove: clientY < removeBelow }
  }

  function flip() {
    edgeTimer = setTimeout(flip, EDGE_REPEAT_MS)
    if (edge !== 0)
      options.onEdge?.(edge)
  }

  function trackEdge(x: number) {
    const next = edgeAt(x, window.innerWidth)
    if (next === edge)
      return
    edge = next
    clearTimeout(edgeTimer)
    if (next !== 0)
      edgeTimer = setTimeout(flip, EDGE_FIRST_MS)
  }

  function startDrag(event: PointerEvent) {
    const { tile, timer } = press!
    clearTimeout(timer)
    const cell = tile.getBoundingClientRect()
    removeBelow = (gridEl.value?.getBoundingClientRect().top ?? 0) - REMOVE_GAP_PX
    swallowsClick = true
    drag.value = { id: tile.dataset.tile!, from: { left: cell.left, top: cell.top, width: cell.width, height: cell.height }, ...moved(event) }
    heldId.value = undefined
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => {})
    trackEdge(event.clientX)
  }

  function startResize(event: PointerEvent, handle: HTMLElement) {
    const tile = handle.closest<HTMLElement>('[data-tile]')!
    press = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, tile, held: true }
    pressing.value = true
    swallowsClick = true
    resize.value = { id: tile.dataset.tile!, handle: handle.dataset.handle as Handle, dx: 0, dy: 0 }
  }

  useEventListener(window, 'pointerdown', (event: PointerEvent) => {
    if (event.isPrimary === false) {
      cancel()
      return
    }
    swallowsClick = false
    movedAway = false
    const tile = tileOf(event.target)
    if (heldId.value !== undefined && !isHoldUi(event.target) && tile?.dataset.tile !== heldId.value) {
      release()
      swallowsClick = true
    }
    if (press || event.button > 0)
      return
    const handle = heldHandleOf(event.target)
    if (handle) {
      startResize(event, handle)
      return
    }
    if (!tile)
      return
    const id = tile.dataset.tile!
    press = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, tile, held: heldId.value === id }
    pressing.value = true
    if (!tile.hasAttribute('data-no-hold')) {
      press.timer = setTimeout(() => {
        const again = press!.held
        press!.held = true
        swallowsClick = true
        hold(id, again)
      }, HOLD_MS)
    }
  }, { capture: true })

  useEventListener(window, 'pointermove', (event: PointerEvent) => {
    if (!press || event.pointerId !== press.pointerId)
      return
    if (resize.value) {
      const { dx, dy } = moved(event)
      resize.value = { ...resize.value, dx, dy }
      return
    }
    if (drag.value) {
      drag.value = { ...drag.value, ...moved(event) }
      trackEdge(event.clientX)
      return
    }
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < SLOP_PX)
      return
    if (press.held) {
      startDrag(event)
      return
    }
    release()
    swallowsClick = true
    movedAway = true
  })

  useEventListener(window, ['pointerup', 'pointercancel'], (event: PointerEvent) => {
    if (event.isPrimary === false)
      return
    movedAway = false
    if (!press || event.pointerId !== press.pointerId)
      return
    const dropped = event.type === 'pointerup' ? drag.value : undefined
    const resized = event.type === 'pointerup' ? resize.value : undefined
    cancel()
    if (dropped)
      options.onDrop?.(dropped)
    if (resized)
      options.onResize?.(resized)
  })

  useEventListener(document.documentElement, 'pointerleave', (event: PointerEvent) => {
    if (event.pointerId === press?.pointerId)
      cancel()
  })

  useEventListener(window, 'blur', cancel)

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

  tryOnScopeDispose(cancel)

  return { heldId, drag, resize, pressing, hold, release }
}

import type { InjectionKey, Ref } from 'vue'
import type { GridItem } from '@/lib/my-apps-grid'

export type PanDecision = 'pending' | 'pan' | 'none'

export const myAppsPagerPageKey: InjectionKey<Ref<number>> = Symbol('myAppsPagerPage')

/** A tile drag, as every My Apps page draws it. */
export interface MyAppsDrag {
  id: string
  /** Where the tile would land, and every tile where that drop puts it: `items` is null when they do not fit. Absent over Remove. */
  drop?: { to: GridItem, items: GridItem[] | null }
  /** The drag opened a page past the last one, which exists until the drag ends. */
  newPage: boolean
}

/** Shared by the pager and its pages. The pager does not pan while a page holds or drags a tile (`owner`, that page's index). */
export interface MyAppsGrab {
  owner?: number
  drag?: MyAppsDrag
  /** The tile whose dragged copy is still flying to its cell: every page hides that tile until the copy lands. */
  landing?: string
}

export const myAppsGrabKey: InjectionKey<MyAppsGrab> = Symbol('myAppsGrab')

/** The id of the page dots, which toasts for My Apps actions sit above. */
export const MY_APPS_TOAST_ANCHOR = 'my-apps-dots'

/** How long toasts for My Apps actions stay, with their Undo or View. */
export const MY_APPS_TOAST_MS = 4000

/** Where toasts for My Apps actions sit, marked so that a tap on them does not end a hold. */
export const MY_APPS_TOAST = { position: 'bottom', positionAnchor: MY_APPS_TOAST_ANCHOR, htmlAttributes: { 'data-hold-ui': '' } } as const

/** The id of the Widgets sheet's top edge, which toasts sit above while the sheet is open. */
export const WIDGETS_SHEET_TOAST_ANCHOR = 'my-apps-widgets-sheet-top'

/** For a My Apps sheet's `interact-outside`: a tap on a toast, which shows above the sheet, does not close it. */
export function keepOpenForToasts(event: CustomEvent<{ originalEvent: Event }>) {
  const target = event.detail.originalEvent.target
  if (target instanceof Element && target.closest('ion-toast'))
    event.preventDefault()
}

export type ReleaseStep = -1 | 0 | 1

export interface PanGesture {
  pointerId: number
  x: number
  y: number
  decision: PanDecision
  sampleX: number
  sampleTime: number
  velocity: number
}

export function panDecision(dx: number, dy: number): PanDecision {
  if (Math.hypot(dx, dy) < 8)
    return 'pending'
  return Math.abs(dx) > Math.abs(dy) * 1.1 ? 'pan' : 'none'
}

export function sampleVelocity(gesture: PanGesture, { clientX, timeStamp }: Pick<PointerEvent, 'clientX' | 'timeStamp'>) {
  const elapsed = timeStamp - gesture.sampleTime
  if (elapsed <= 0)
    return
  gesture.velocity = (clientX - gesture.sampleX) / elapsed
  gesture.sampleX = clientX
  gesture.sampleTime = timeStamp
}

export function stepAfterRelease(gesture: PanGesture, { clientX, timeStamp }: Pick<PointerEvent, 'clientX' | 'timeStamp'>, width: number): ReleaseStep {
  const dx = clientX - gesture.x
  const isFlicking = timeStamp - gesture.sampleTime < 100
  const speed = isFlicking ? Math.max(0, gesture.velocity * Math.sign(dx)) : 0
  if (dx === 0 || (Math.abs(dx) <= 0.2 * width && speed <= 0.4))
    return 0
  return dx < 0 ? 1 : -1
}

export function pageAfterRelease(page: number, step: ReleaseStep, pageCount: number): number {
  return Math.min(Math.max(page + step, 0), pageCount - 1)
}

/** The My Apps page an edge hold turns to: never Home, and past the last page only while the last page keeps other tiles. */
export function edgeFlipPage(page: number, edge: -1 | 1, pages: number, lastPageKeepsOthers: boolean): number | undefined {
  const next = page + edge
  if (next < 0 || next > pages || (next === pages && !lastPageKeepsOthers))
    return undefined
  return next
}

export function rubberBand(offset: number, page: number, pageCount: number): number {
  const pullsPastEdge = (page === 0 && offset > 0) || (page === pageCount - 1 && offset < 0)
  return pullsPastEdge ? offset / 3 : offset
}

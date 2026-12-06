import type { InjectionKey, Ref } from 'vue'

export type PanDecision = 'pending' | 'pan' | 'none'

export const myAppsPagerPageKey: InjectionKey<Ref<number>> = Symbol('myAppsPagerPage')

/** The id of the page dots, which toasts for My Apps actions sit above. */
export const MY_APPS_TOAST_ANCHOR = 'my-apps-dots'

export function panDecision(dx: number, dy: number): PanDecision {
  if (Math.hypot(dx, dy) < 8)
    return 'pending'
  return Math.abs(dx) > Math.abs(dy) * 1.1 ? 'pan' : 'none'
}

export function pageAfterRelease(page: number, dx: number, width: number, velocityPxPerMs: number, pageCount: number): number {
  const turns = dx !== 0 && (Math.abs(dx) > 0.2 * width || Math.abs(velocityPxPerMs) > 0.4)
  const next = turns ? page + (dx < 0 ? 1 : -1) : page
  return Math.min(Math.max(next, 0), pageCount - 1)
}

export function rubberBand(offset: number, page: number, pageCount: number): number {
  const pullsPastEdge = (page === 0 && offset > 0) || (page === pageCount - 1 && offset < 0)
  return pullsPastEdge ? offset / 3 : offset
}

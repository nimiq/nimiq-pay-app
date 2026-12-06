export interface Box { top: number, bottom: number, left: number, right: number }

interface HoldCardPlacement {
  top: number
  left: number
  width: number
  /** Absent in the middle, where the card covers its tile. `x` is from the card's left edge. */
  caret?: { side: 'top' | 'bottom', x: number }
}

const GAP = 10
const PAGE_INSET = 12
const MAX_WIDTH = 366
const PAGE_MARGIN = 4
const INTO_TILE = 12
const CARET_INSET = 28

/** Below the tile, else above it, else over its top, as the prototype's `showMenu` places its card (PB §3.5). */
export function placeHoldCard(tile: Box, cardHeight: number, page: Box): HoldCardPlacement {
  const width = Math.min(MAX_WIDTH, page.right - page.left - 2 * PAGE_INSET)
  const centre = (tile.left + tile.right) / 2
  const left = Math.max(page.left + PAGE_INSET, Math.min(centre - width / 2, page.right - PAGE_INSET - width))
  const x = Math.max(CARET_INSET, Math.min(centre - left, width - CARET_INSET))
  const minTop = page.top + PAGE_MARGIN
  const maxTop = page.bottom - cardHeight - PAGE_MARGIN
  const below = tile.bottom + GAP
  if (below <= maxTop)
    return { top: below, left, width, caret: { side: 'top', x } }
  const above = tile.top - cardHeight - GAP
  if (above >= minTop)
    return { top: above, left, width, caret: { side: 'bottom', x } }
  return { top: Math.max(minTop, Math.min(tile.top + INTO_TILE, maxTop)), left, width }
}

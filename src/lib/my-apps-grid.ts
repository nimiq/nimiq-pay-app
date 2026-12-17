export const GRID_COLS = 4
export const MIN_ROWS = 4
export const MAX_ROWS = 8
export const TILE_INSET_PX = 5
export const CARD_RADIUS_PX = 20
const MIN_ROW_HEIGHT_PX = 100

export interface Cell { r: number, c: number }
export interface Shape { w: number, h: number }
export interface GridItem extends Cell, Shape { id: string, p: number }
export type Handle = 'tl' | 'tr' | 'bl' | 'br' | 't' | 'r' | 'b' | 'l'
export interface ResizeResult { items: GridItem[], item: GridItem, pageFull: boolean }

type Occupancy = Set<string>
type Mode = 'flow' | 'near' | 'first'

const MODES: Mode[] = ['flow', 'near', 'first']

const indexOf = (r: number, c: number) => r * GRID_COLS + c
const byReading = (a: GridItem, b: GridItem) => a.p - b.p || a.r - b.r || a.c - b.c
const byAreaThenReading = (a: GridItem, b: GridItem) => b.w * b.h - a.w * a.h || byReading(a, b)
const cellKey = (p: number, r: number, c: number) => `${p}:${r}:${c}`

function fits(occ: Occupancy, rows: number, p: number, r: number, c: number, w: number, h: number): boolean {
  if (r < 0 || c < 0 || r + h > rows || c + w > GRID_COLS)
    return false
  for (let dr = 0; dr < h; dr++) {
    for (let dc = 0; dc < w; dc++) {
      if (occ.has(cellKey(p, r + dr, c + dc)))
        return false
    }
  }
  return true
}

function mark(occ: Occupancy, item: GridItem) {
  for (let dr = 0; dr < item.h; dr++) {
    for (let dc = 0; dc < item.w; dc++)
      occ.add(cellKey(item.p, item.r + dr, item.c + dc))
  }
}

function freeSpot(occ: Occupancy, rows: number, p: number, shape: Shape, near: Cell | null): Cell | null {
  let best: Cell | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  for (let r = 0; r <= rows - shape.h; r++) {
    for (let c = 0; c <= GRID_COLS - shape.w; c++) {
      if (!fits(occ, rows, p, r, c, shape.w, shape.h))
        continue
      const distance = near
        ? 1.6 * Math.abs(r - near.r) + Math.abs(c - near.c) + (indexOf(r, c) < indexOf(near.r, near.c) ? 0.3 : 0)
        : indexOf(r, c)
      if (distance < bestDistance) {
        bestDistance = distance
        best = { r, c }
      }
    }
  }
  return best
}

function occupancyOf(items: GridItem[]): Occupancy {
  const occ: Occupancy = new Set()
  for (const item of items)
    mark(occ, item)
  return occ
}

/** Rows per page for a grid of this pixel height: one row per 100 px, between 4 and 8. */
export function rowsForHeight(gridHeightPx: number): number {
  return Math.min(MAX_ROWS, Math.max(MIN_ROWS, Math.floor(gridHeightPx / MIN_ROW_HEIGHT_PX)))
}

/** Number of My Apps pages: at least one. */
export function pageCount(items: GridItem[]): number {
  return Math.max(1, ...items.map(item => item.p + 1))
}

/** Whether two items share a page and at least one cell. */
export function overlaps(a: GridItem, b: GridItem): boolean {
  return a.p === b.p && a.r < b.r + b.h && b.r < a.r + a.h && a.c < b.c + b.w && b.c < a.c + a.w
}

/** The first spot for the shape after the last occupied cell of the page, in reading order; compact: after the last item's top-left cell instead. */
export function spotAfterLast(items: GridItem[], page: number, shape: Shape, rows: number, compact = false): Cell | null {
  const pageItems = items.filter(item => item.p === page)
  const occ = occupancyOf(pageItems)
  const last = Math.max(-1, ...pageItems.map(item => compact ? indexOf(item.r, item.c) : indexOf(item.r + item.h - 1, item.c + item.w - 1)))
  for (let i = last + 1; i < rows * GRID_COLS; i++) {
    const r = Math.floor(i / GRID_COLS)
    const c = i % GRID_COLS
    if (fits(occ, rows, page, r, c, shape.w, shape.h))
      return { r, c }
  }
  return null
}

/** Places a new item after the last one on the last page, in the first gap there, or on a new page. */
export function placeNew(items: GridItem[], id: string, shape: Shape, rows: number, compact = false): GridItem {
  const others = items.filter(item => item.id !== id)
  const last = Math.max(0, ...others.map(item => item.p))
  const spot = spotAfterLast(others, last, shape, rows, compact)
    ?? freeSpot(occupancyOf(others), rows, last, shape, null)
  return spot
    ? { id, p: last, r: spot.r, c: spot.c, ...shape }
    : { id, p: last + 1, r: 0, c: 0, ...shape }
}

/** Makes room for the fixed item on its own page; null when the displaced items do not all fit there. */
export function reflowPage(items: GridItem[], fixed: GridItem, rows: number): GridItem[] | null {
  const total = rows * GRID_COLS
  const start = indexOf(fixed.r, fixed.c)
  for (const mode of MODES) {
    const occ: Occupancy = new Set()
    mark(occ, fixed)
    const out = [fixed]
    const waiting: GridItem[] = []
    for (const item of items) {
      if (item.id === fixed.id)
        continue
      if (item.p === fixed.p && !fits(occ, rows, item.p, item.r, item.c, item.w, item.h)) {
        waiting.push(item)
      }
      else {
        mark(occ, item)
        out.push(item)
      }
    }
    waiting.sort(mode === 'flow' ? byReading : byAreaThenReading)
    let placedAll = true
    for (const item of waiting) {
      let spot: Cell | null = null
      if (mode === 'flow') {
        for (let k = 0; k < total && !spot; k++) {
          const i = (start + k) % total
          const r = Math.floor(i / GRID_COLS)
          const c = i % GRID_COLS
          if (fits(occ, rows, fixed.p, r, c, item.w, item.h))
            spot = { r, c }
        }
      }
      else {
        spot = freeSpot(occ, rows, fixed.p, item, mode === 'near' ? item : null)
      }
      if (!spot) {
        placedAll = false
        break
      }
      const moved = { ...item, r: spot.r, c: spot.c }
      mark(occ, moved)
      out.push(moved)
    }
    if (placedAll)
      return out
  }
  return null
}

/**
 * Puts the fixed item on its own page and places that page's icons, and its larger items that lost their spot, again from the first free cell in reading order,
 * or else those larger items first, largest first, then the icons; when neither fits, places as `reflowPage` does, and null only when that does not fit either.
 */
export function packPage(items: GridItem[], fixed: GridItem, rows: number): GridItem[] | null {
  const occ: Occupancy = new Set()
  mark(occ, fixed)
  const kept = [fixed, ...items.filter(item => item.id !== fixed.id && item.p !== fixed.p)]
  const page = items.filter(item => item.id !== fixed.id && item.p === fixed.p).sort(byReading)
  const icons = page.filter(item => item.w * item.h === 1)
  const displaced: GridItem[] = []
  for (const item of page.filter(item => item.w * item.h > 1)) {
    if (fits(occ, rows, item.p, item.r, item.c, item.w, item.h)) {
      mark(occ, item)
      kept.push(item)
    }
    else {
      displaced.push(item)
    }
  }
  for (const order of [[...icons, ...displaced].sort(byReading), [...[...displaced].sort(byAreaThenReading), ...icons]]) {
    const taken = new Set(occ)
    const out = [...kept]
    let placedAll = true
    for (const item of order) {
      const spot = freeSpot(taken, rows, fixed.p, item, null)
      if (!spot) {
        placedAll = false
        break
      }
      const moved = { ...item, r: spot.r, c: spot.c }
      mark(taken, moved)
      out.push(moved)
    }
    if (placedAll)
      return out
  }
  return reflowPage(items, fixed, rows)
}

/** Applies a size picked in the Widgets sheet, closing up the page around a new size when `compact`; null when the shape cannot cover the item's cell or the page has no room. */
export function sizeOut(items: GridItem[], id: string, shape: Shape, rows: number, compact = false): GridItem[] | null {
  const item = items.find(it => it.id === id)
  if (!item)
    return null
  if (compact && item.w === shape.w && item.h === shape.h)
    return items
  const spots: Cell[] = []
  for (let r = item.r - shape.h + 1; r <= item.r; r++) {
    for (let c = item.c - shape.w + 1; c <= item.c; c++) {
      if (r >= 0 && c >= 0 && r + shape.h <= rows && c + shape.w <= GRID_COLS)
        spots.push({ r, c })
    }
  }
  spots.sort((a, b) => (item.r - a.r) + (item.c - a.c) - ((item.r - b.r) + (item.c - b.c)))
  const place = compact ? packPage : reflowPage
  for (const spot of spots) {
    const out = place(items, { ...item, ...spot, ...shape }, rows)
    if (out)
      return out
  }
  return null
}

/** The cell a dragged item's top-left lands on: its cell moved by the finger, in cell units, rounded at half a cell and kept on the page. */
export function dragCell(item: Cell & Shape, move: { dx: number, dy: number }, rows: number): Cell {
  return {
    r: Math.min(rows - item.h, Math.max(0, Math.round(item.r + move.dy))),
    c: Math.min(GRID_COLS - item.w, Math.max(0, Math.round(item.c + move.dx))),
  }
}

/** The box a resize drag asks for (an icon below 2 columns), the size the finger `asked` for before that, the anchor edges that stay put, and the unsnapped `frame` from them to the finger. Finger is in cell units. */
export function resizeWant(item: GridItem, handle: Handle, finger: { fx: number, fy: number }, rows: number) {
  const left = handle.includes('l')
  const top = handle.includes('t')
  const moveX = left || handle.includes('r')
  const moveY = top || handle.includes('b')
  const ax = left ? item.c + item.w : item.c
  const ay = top ? item.r + item.h : item.r
  const fx = moveX ? Math.min(GRID_COLS, Math.max(0, finger.fx)) : item.c + item.w
  const fy = moveY ? Math.min(rows, Math.max(0, finger.fy)) : item.r + item.h
  let bx = Math.round(fx)
  let by = Math.round(fy)
  if (bx === ax)
    bx = ax + (left ? -1 : 1)
  if (by === ay)
    by = ay + (top ? -1 : 1)
  bx = Math.min(GRID_COLS, Math.max(0, bx))
  by = Math.min(rows, Math.max(0, by))
  const asked: Shape = { w: Math.abs(bx - ax), h: Math.abs(by - ay) }
  let want: GridItem = { id: item.id, p: item.p, c: Math.min(ax, bx), r: Math.min(ay, by), ...asked }
  if (want.w < 2) {
    want = {
      id: item.id,
      p: item.p,
      c: Math.min(GRID_COLS - 1, Math.max(0, left ? ax - 1 : ax)),
      r: Math.min(rows - 1, Math.max(0, top ? ay - 1 : ay)),
      w: 1,
      h: 1,
    }
  }
  return { want, asked, anchor: { ax, ay, left, top }, frame: { c: Math.min(ax, fx), r: Math.min(ay, fy), w: Math.abs(fx - ax), h: Math.abs(fy - ay) } }
}

function sizeRange(wanted: number, asked: number, was: number, sameSide: boolean, snap: boolean): [number, number] {
  if (snap)
    return sameSide ? [Math.min(asked, was), was] : [1, 0]
  if (!sameSide)
    return [1, wanted]
  return wanted >= was ? [was, wanted] : [wanted, wanted]
}

function bestResize(items: GridItem[], current: GridItem, request: ReturnType<typeof resizeWant>, allowed: (shape: Shape) => boolean, rows: number, snap: boolean, compact: boolean) {
  const { want, asked, anchor: { ax, ay, left, top } } = request
  const place = compact ? packPage : reflowPage
  const right = want.c === ax
  const down = want.r === ay
  const [w0, w1] = sizeRange(want.w, asked.w, current.w, right === !left, snap)
  const [h0, h1] = sizeRange(want.h, asked.h, current.h, down === !top, snap)
  let best: { item: GridItem, items: GridItem[], size: number, distance: number } | null = null
  for (let w = w0; w <= w1; w++) {
    for (let h = h0; h <= h1; h++) {
      if ((w === 1 && h > 1) || !allowed({ w, h }))
        continue
      const c = right ? ax : ax - w
      const r = down ? ay : ay - h
      if (r < 0 || c < 0 || r + h > rows || c + w > GRID_COLS)
        continue
      const size = snap ? -w * h : w * h
      if (best && size < best.size)
        continue
      const item = { ...current, r, c, w, h }
      const out = r === current.r && c === current.c && w === current.w && h === current.h ? items : place(items, item, rows)
      if (!out)
        continue
      const distance = Math.abs(want.w - w) + Math.abs(want.h - h)
      if (!best || size > best.size || distance < best.distance)
        best = { item, items: out, size, distance }
    }
  }
  return best
}

/**
 * The largest allowed size up to the wanted box that the page can make room for. A shrink to a size that is not
 * allowed stops at the smallest allowed size between the asked and the current one. Unchanged when none fits.
 * With `compact` the page closes up around the new size.
 */
export function resizeFit(items: GridItem[], id: string, request: ReturnType<typeof resizeWant>, allowed: (shape: Shape) => boolean, rows: number, compact = false): ResizeResult {
  const current = items.find(item => item.id === id)
  if (!current)
    throw new Error(`Unknown grid item ${id}`)
  const fit = bestResize(items, current, request, allowed, rows, false, compact) ?? bestResize(items, current, request, allowed, rows, true, compact)
  const unlimited = bestResize(items, current, request, () => true, rows, false, compact)
  const unlimitedItem = unlimited?.item ?? current
  return {
    items: fit?.items ?? items,
    item: fit?.item ?? current,
    pageFull: unlimitedItem.w !== request.want.w || unlimitedItem.h !== request.want.h,
  }
}

/** Fits a saved layout to a new row count; items that no longer fit flow onto the following pages. */
export function reflow(items: GridItem[], rows: number): GridItem[] {
  const occ: Occupancy = new Set()
  const out: GridItem[] = []
  const waiting: GridItem[] = []
  const clamped = items
    .map(item => ({ ...item, w: Math.min(item.w, GRID_COLS), h: Math.min(item.h, rows) }))
    .sort(byReading)
  for (const item of clamped) {
    if (fits(occ, rows, item.p, item.r, item.c, item.w, item.h)) {
      mark(occ, item)
      out.push(item)
    }
    else {
      waiting.push(item)
    }
  }
  for (const item of waiting) {
    let p = item.p
    let spot = freeSpot(occ, rows, p, item, item)
    while (!spot) {
      p++
      spot = freeSpot(occ, rows, p, item, null)
    }
    const moved = { ...item, p, r: spot.r, c: spot.c }
    mark(occ, moved)
    out.push(moved)
  }
  return out
}

/** Saves a layout in reading order, dropping empty pages and renumbering the rest. */
export function commit(items: GridItem[]): GridItem[] {
  const used = [...new Set(items.map(item => item.p))].sort((a, b) => a - b)
  return [...items].sort(byReading).map(item => ({ ...item, p: used.indexOf(item.p) }))
}

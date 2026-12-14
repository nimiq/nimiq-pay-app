/* eslint-disable test/prefer-lowercase-title */
import type { GridItem, Handle, Shape } from './my-apps-grid'
import { describe, expect, it } from 'vitest'
import {
  commit,
  dragCell,
  GRID_COLS,
  overlaps,
  packPage,
  pageCount,
  placeNew,
  reflow,
  reflowPage,
  resizeFit,
  resizeWant,
  rowsForHeight,
  sizeOut,
  spotAfterLast,
} from './my-apps-grid'

function build(pages: string[][]): GridItem[] {
  const boxes = new Map<string, GridItem>()
  pages.forEach((lines, p) => {
    lines.forEach((line, r) => {
      line.trim().split(/\s+/).forEach((id, c) => {
        if (id === '.')
          return
        const box = boxes.get(id)
        if (!box) {
          boxes.set(id, { id, p, r, c, w: 1, h: 1 })
          return
        }
        box.w = Math.max(box.w, c - box.c + 1)
        box.h = Math.max(box.h, r - box.r + 1)
      })
    })
  })
  return [...boxes.values()]
}

function gridOf(items: GridItem[], page: number, rows: number): string[][] {
  const cells = Array.from({ length: rows }, () => Array.from<string>({ length: GRID_COLS }).fill('.'))
  for (const item of items) {
    if (item.p !== page)
      continue
    for (let r = item.r; r < item.r + item.h; r++) {
      for (let c = item.c; c < item.c + item.w; c++)
        cells[r][c] = item.id
    }
  }
  return cells
}

function drawn(lines: string[], rows: number): string[][] {
  const cells = lines.map(line => line.trim().split(/\s+/))
  while (cells.length < rows)
    cells.push(Array.from<string>({ length: GRID_COLS }).fill('.'))
  return cells
}

function get(items: GridItem[], id: string): GridItem {
  const found = items.find(item => item.id === id)
  if (!found)
    throw new Error(`No item ${id}`)
  return found
}

function shapeOf(item: GridItem): Shape {
  return { w: item.w, h: item.h }
}

function byId(items: GridItem[]): GridItem[] {
  return [...items].sort((a, b) => a.id.localeCompare(b.id))
}

const ANY_SIZE = () => true

const E1_BEFORE = [
  'CAT CAT CAT CAT',
  'SWAP SHOP ABA STK',
  'CB GOAL . .',
]

const E1_AFTER = [
  'CAT CAT CAT CAT',
  'SWAP SWAP ABA STK',
  'SWAP SWAP SHOP CB',
  'GOAL . . .',
]

const E13_LINES = [
  'CAT CAT CAT CAT',
  'SWAP SHOP SHOP STK',
  'CB SHOP SHOP ABA',
]

const DEFAULT_LAYOUT_PAGE_0 = [
  'CAT CAT CAT CAT',
  'SWAP SWAP SWAP SWAP',
  'SWAP SWAP SWAP SWAP',
  'GOAL GOAL SHOP BOOK',
  'GOAL GOAL TRIS KNK',
  'PLAY CIN ABA JUMP',
]

const DEFAULT_LAYOUT_PAGE_1 = [
  'STK STK CB CB',
  'STK STK DARK STMP',
]

describe('the spot after the last app', () => {
  const ICON = { w: 1, h: 1 }
  it('uses the cells beside a tall widget', () => {
    const items = build([['W W . .', 'W W . .']])
    expect(spotAfterLast(items, 0, ICON, 4, true)).toEqual({ r: 0, c: 2 })
    expect(spotAfterLast(items, 0, ICON, 4)).toEqual({ r: 1, c: 2 })
  })
  it('goes after the last app, not after the widget before it', () => {
    const items = build([['W W a .', 'W W . .']])
    expect(spotAfterLast(items, 0, ICON, 4, true)).toEqual({ r: 0, c: 3 })
  })
  it('skips the cells a widget covers', () => {
    const items = build([['a b W W', '. . W W']])
    expect(spotAfterLast(items, 0, ICON, 4, true)).toEqual({ r: 1, c: 0 })
    expect(spotAfterLast(items, 0, ICON, 4)).toEqual({ r: 2, c: 0 })
  })
  it('placeNew follows the same rule', () => {
    const items = build([['W W . .', 'W W . .']])
    expect(placeNew(items, 'n', ICON, 4, true)).toMatchObject({ p: 0, r: 0, c: 2 })
    expect(placeNew(items, 'n', ICON, 4)).toMatchObject({ p: 0, r: 1, c: 2 })
  })
})

describe('rowsForHeight', () => {
  it('follows the grid height, between 4 and 8 rows', () => {
    expect(rowsForHeight(618)).toBe(6)
    expect(rowsForHeight(674)).toBe(6)
    expect(rowsForHeight(580)).toBe(5)
    expect(rowsForHeight(494)).toBe(4)
    expect(rowsForHeight(745)).toBe(7)
    expect(rowsForHeight(830)).toBe(8)
    expect(rowsForHeight(120)).toBe(4)
    expect(rowsForHeight(2000)).toBe(8)
  })
})

describe('pageCount and overlaps', () => {
  it('pageCount is at least 1 and follows the highest page', () => {
    expect(pageCount([])).toBe(1)
    expect(pageCount(build([['A . . .'], ['. B . .'], ['. . C .']]))).toBe(3)
  })

  it('overlaps only when two items share a page and a cell', () => {
    const a: GridItem = { id: 'a', p: 0, r: 1, c: 0, w: 2, h: 2 }
    expect(overlaps(a, { id: 'b', p: 0, r: 2, c: 1, w: 1, h: 1 })).toBe(true)
    expect(overlaps(a, { id: 'b', p: 0, r: 3, c: 1, w: 1, h: 1 })).toBe(false)
    expect(overlaps(a, { id: 'b', p: 0, r: 1, c: 2, w: 1, h: 1 })).toBe(false)
    expect(overlaps(a, { id: 'b', p: 1, r: 1, c: 0, w: 1, h: 1 })).toBe(false)
  })
})

describe('worked examples', () => {
  it('E1 sizeOut grows an icon to 2x2 and flows the displaced icons', () => {
    const out = sizeOut(build([E1_BEFORE]), 'SWAP', { w: 2, h: 2 }, 6)
    expect(out).not.toBeNull()
    expect(gridOf(out!, 0, 6)).toEqual(drawn(E1_AFTER, 6))
  })

  it('E2 dragging an icon onto another swaps it with the next free cell', () => {
    const items = build([E1_BEFORE])
    const goal = get(items, 'GOAL')
    const others = items.filter(item => item.id !== 'GOAL')
    const out = reflowPage(others, { ...goal, r: 1, c: 0 }, 6)
    expect(out).not.toBeNull()
    expect(gridOf(out!, 0, 6)).toEqual(drawn([
      'CAT CAT CAT CAT',
      'GOAL SHOP ABA STK',
      'CB SWAP . .',
    ], 6))
  })

  it('E3 flow wraps around the end of the page', () => {
    const items = build([[
      'a b . .',
      '. . . .',
      'W1 W1 W1 W1',
      'W2 W2 W2 W2',
      'W3 W3 W3 W3',
      'W4 W4 W4 W4',
    ]])
    const b = get(items, 'b')
    const out = reflowPage(items.filter(item => item.id !== 'b'), { ...b, r: 5, c: 0 }, 6)
    expect(out).not.toBeNull()
    expect(gridOf(out!, 0, 6)).toEqual(drawn([
      'a . . .',
      'W4 W4 W4 W4',
      'W1 W1 W1 W1',
      'W2 W2 W2 W2',
      'W3 W3 W3 W3',
      'b . . .',
    ], 6))
  })

  it('E4 near places the displaced items when flow fails', () => {
    const items = build([[
      '. . . .',
      '. A D D',
      'C C D D',
      'C C . B',
    ]])
    const d = get(items, 'D')
    const out = reflowPage(items.filter(item => item.id !== 'D'), { ...d, r: 1, c: 0 }, 4)
    expect(out).not.toBeNull()
    expect(gridOf(out!, 0, 4)).toEqual(drawn([
      '. A . .',
      'D D C C',
      'D D C C',
      '. . . B',
    ], 4))
  })

  it('E4b first places the displaced items when flow and near fail', () => {
    const items = build([[
      'E E B B',
      '. . B B',
      'A A . D',
      'A A . .',
    ]])
    const a = get(items, 'A')
    const out = reflowPage(items.filter(item => item.id !== 'A'), { ...a, r: 0, c: 1 }, 4)
    expect(out).not.toBeNull()
    expect(gridOf(out!, 0, 4)).toEqual(drawn([
      '. A A .',
      '. A A .',
      'B B . D',
      'B B E E',
    ], 4))
  })

  it('E5 resizing on a full page stays at 4x2 and reports Page full', () => {
    const items = build([DEFAULT_LAYOUT_PAGE_0, DEFAULT_LAYOUT_PAGE_1])
    const request = resizeWant(get(items, 'SWAP'), 'br', { fx: 4, fy: 4 }, 6)
    expect(shapeOf(request.want)).toEqual({ w: 4, h: 3 })
    const result = resizeFit(items, 'SWAP', request, ANY_SIZE, 6)
    expect(result.item).toEqual({ id: 'SWAP', p: 0, r: 1, c: 0, w: 4, h: 2 })
    expect(result.pageFull).toBe(true)
    expect(gridOf(result.items, 0, 6)).toEqual(drawn(DEFAULT_LAYOUT_PAGE_0, 6))
    expect(gridOf(result.items, 1, 6)).toEqual(drawn(DEFAULT_LAYOUT_PAGE_1, 6))
  })

  it.each([
    { fx: 3, fy: 3, want: { w: 3, h: 2 }, w: 3, h: 2, pageFull: false },
    { fx: 3.4, fy: 3.6, want: { w: 3, h: 3 }, w: 3, h: 3, pageFull: false },
    { fx: 4, fy: 4, want: { w: 4, h: 3 }, w: 4, h: 3, pageFull: false },
    { fx: 4, fy: 5, want: { w: 4, h: 4 }, w: 3, h: 4, pageFull: true },
    { fx: 4, fy: 6, want: { w: 4, h: 5 }, w: 3, h: 5, pageFull: true },
  ])('E6 resize with the finger at ($fx, $fy) gives $w x $h, page full $pageFull', ({ fx, fy, want, w, h, pageFull }) => {
    const items = build([E1_AFTER])
    const request = resizeWant(get(items, 'SWAP'), 'br', { fx, fy }, 6)
    expect(request.want).toEqual({ id: 'SWAP', p: 0, r: 1, c: 0, ...want })
    const result = resizeFit(items, 'SWAP', request, ANY_SIZE, 6)
    expect(result.item).toEqual({ id: 'SWAP', p: 0, r: 1, c: 0, w, h })
    expect(result.pageFull).toBe(pageFull)
  })

  it('E6 a partial cap leaves the icons in column 3', () => {
    const items = build([E1_AFTER])
    const request = resizeWant(get(items, 'SWAP'), 'br', { fx: 4, fy: 6 }, 6)
    const result = resizeFit(items, 'SWAP', request, ANY_SIZE, 6)
    expect(gridOf(result.items, 0, 6)).toEqual(drawn([
      'CAT CAT CAT CAT',
      'SWAP SWAP SWAP STK',
      'SWAP SWAP SWAP CB',
      'SWAP SWAP SWAP ABA',
      'SWAP SWAP SWAP SHOP',
      'SWAP SWAP SWAP GOAL',
    ], 6))
  })

  it('E7 a move onto the full page has no room at any target cell', () => {
    const items = build([DEFAULT_LAYOUT_PAGE_0, DEFAULT_LAYOUT_PAGE_1])
    const dark = get(items, 'DARK')
    const others = items.filter(item => item.id !== 'DARK')
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < GRID_COLS; c++)
        expect(reflowPage(others, { ...dark, p: 0, r, c }, 6)).toBeNull()
    }
  })

  it('E8 sizeOut shifts the widget left at the right edge', () => {
    const items = build([E1_BEFORE])
    const small = sizeOut(items, 'STK', { w: 2, h: 2 }, 6)
    expect(small).not.toBeNull()
    expect(gridOf(small!, 0, 6)).toEqual(drawn([
      'CAT CAT CAT CAT',
      'SWAP SHOP STK STK',
      'CB GOAL STK STK',
      'ABA . . .',
    ], 6))
  })

  it('E8 sizeOut to 4x2 moves the icon to column 0 and flows the rest from row 3', () => {
    const wide = sizeOut(build([E1_BEFORE]), 'STK', { w: 4, h: 2 }, 6)
    expect(wide).not.toBeNull()
    expect(gridOf(wide!, 0, 6)).toEqual(drawn([
      'CAT CAT CAT CAT',
      'STK STK STK STK',
      'STK STK STK STK',
      'SWAP SHOP ABA CB',
      'GOAL . . .',
    ], 6))
  })

  it('E9 a new app goes after the last occupied cell', () => {
    const items = build([[
      'CAT CAT CAT CAT',
      'SWAP SHOP ABA STK',
      'CB GOAL . .',
    ]])
    expect(spotAfterLast(items, 0, { w: 1, h: 1 }, 6)).toEqual({ r: 2, c: 2 })
    const added = placeNew(items, 'PROOF', { w: 1, h: 1 }, 6)
    expect(added).toEqual({ id: 'PROOF', p: 0, r: 2, c: 2, w: 1, h: 1 })
    expect(spotAfterLast([...items, added], 0, { w: 1, h: 1 }, 6)).toEqual({ r: 2, c: 3 })
  })

  it('E9 on the default layout the new app goes to the last page after the last cell', () => {
    const items = build([DEFAULT_LAYOUT_PAGE_0, DEFAULT_LAYOUT_PAGE_1])
    expect(spotAfterLast(items, 1, { w: 1, h: 1 }, 6)).toEqual({ r: 2, c: 0 })
    expect(placeNew(items, 'NEW', { w: 1, h: 1 }, 6)).toEqual({ id: 'NEW', p: 1, r: 2, c: 0, w: 1, h: 1 })
  })

  it('E9 without a spot after the last cell the new app takes the first gap', () => {
    const items = build([[
      'W W W W',
      'W W W W',
      '. . . .',
      '. . . .',
      '. . . .',
      '. . . Z',
    ]])
    expect(spotAfterLast(items, 0, { w: 1, h: 1 }, 6)).toBeNull()
    expect(placeNew(items, 'NEW', { w: 1, h: 1 }, 6)).toEqual({ id: 'NEW', p: 0, r: 2, c: 0, w: 1, h: 1 })
  })

  it('E9 on a full page the new app opens a new page', () => {
    const items = build([[
      'A A A A',
      'A A A A',
      'A A A A',
      'A A A A',
      'A A A A',
      'A A A A',
    ]])
    expect(spotAfterLast(items, 0, { w: 1, h: 1 }, 6)).toBeNull()
    expect(placeNew(items, 'NEW', { w: 1, h: 1 }, 6)).toEqual({ id: 'NEW', p: 1, r: 0, c: 0, w: 1, h: 1 })
  })

  it('E10 reflow to 5 rows moves the icons that no longer fit onto page 1', () => {
    const items = build([DEFAULT_LAYOUT_PAGE_0, DEFAULT_LAYOUT_PAGE_1])
    const out = reflow(items, 5)
    expect(gridOf(out, 0, 5)).toEqual(drawn(DEFAULT_LAYOUT_PAGE_0.slice(0, 5), 5))
    expect(gridOf(out, 1, 5)).toEqual(drawn([
      'STK STK CB CB',
      'STK STK DARK STMP',
      'PLAY CIN ABA JUMP',
    ], 5))
  })

  it('E10 reflow does not restore the layout when the rows grow back', () => {
    const items = build([DEFAULT_LAYOUT_PAGE_0, DEFAULT_LAYOUT_PAGE_1])
    const out = reflow(reflow(items, 5), 6)
    expect(gridOf(out, 0, 6)).toEqual(drawn(DEFAULT_LAYOUT_PAGE_0.slice(0, 5), 6))
  })

  it('E11 commit drops the emptied page and renumbers the following ones', () => {
    const items = build([['CAT CAT CAT CAT', 'a . . .'], ['solo . . .'], ['z . . .']])
    const solo = get(items, 'solo')
    const moved = reflowPage(items.filter(item => item.id !== 'solo'), { ...solo, p: 0, r: 1, c: 1 }, 6)
    expect(moved).not.toBeNull()
    const saved = commit(moved!)
    expect(gridOf(saved, 0, 6)).toEqual(drawn(['CAT CAT CAT CAT', 'a solo . .'], 6))
    expect(gridOf(saved, 1, 6)).toEqual(drawn(['z . . .'], 6))
    expect(gridOf(saved, 2, 6)).toEqual(drawn([], 6))
    expect(pageCount(saved)).toBe(2)
  })

  it('E11 dragging past the last page keeps the new page while the old one still holds apps', () => {
    const items = build([DEFAULT_LAYOUT_PAGE_0, DEFAULT_LAYOUT_PAGE_1])
    const dark = get(items, 'DARK')
    const moved = reflowPage(items.filter(item => item.id !== 'DARK'), { ...dark, p: 2, r: 0, c: 0 }, 6)
    expect(moved).not.toBeNull()
    const saved = commit(moved!)
    expect(gridOf(saved, 0, 6)).toEqual(drawn(DEFAULT_LAYOUT_PAGE_0, 6))
    expect(gridOf(saved, 1, 6)).toEqual(drawn(['STK STK CB CB', 'STK STK . STMP'], 6))
    expect(gridOf(saved, 2, 6)).toEqual(drawn(['DARK . . .'], 6))
    expect(pageCount(saved)).toBe(3)
  })

  it('E12 resizing back to an icon leaves the freed cells empty', () => {
    const items = build([E1_AFTER])
    const request = resizeWant(get(items, 'SWAP'), 'br', { fx: 0.6, fy: 3 }, 6)
    expect(request.want).toMatchObject({ r: 1, c: 0, w: 1, h: 1 })
    const result = resizeFit(items, 'SWAP', request, ANY_SIZE, 6)
    expect(shapeOf(result.item)).toEqual({ w: 1, h: 1 })
    expect(result.pageFull).toBe(false)
    expect(gridOf(result.items, 0, 6)).toEqual(drawn([
      'CAT CAT CAT CAT',
      'SWAP . ABA STK',
      '. . SHOP CB',
      'GOAL . . .',
    ], 6))
  })

  it('E13 resize never reaches a shape the item does not offer', () => {
    const items = build([E13_LINES])
    const own = (shape: Shape) => (shape.w === 2 && shape.h === 2) || (shape.w === 4 && shape.h === 2)
    for (const { finger, wantH } of [{ finger: { fx: 4, fy: 4 }, wantH: 3 }, { finger: { fx: 4, fy: 3 }, wantH: 2 }]) {
      const request = resizeWant(get(items, 'SHOP'), 'br', finger, 6)
      expect(request.want).toEqual({ id: 'SHOP', p: 0, r: 1, c: 1, w: 3, h: wantH })
      const result = resizeFit(items, 'SHOP', request, own, 6)
      expect(result.item).toEqual({ id: 'SHOP', p: 0, r: 1, c: 1, w: 2, h: 2 })
      expect(result.pageFull).toBe(false)
      expect(gridOf(result.items, 0, 6)).toEqual(drawn(E13_LINES, 6))
    }
    const wide = sizeOut(items, 'SHOP', { w: 4, h: 2 }, 6)
    expect(wide).not.toBeNull()
    expect(get(wide!, 'SHOP')).toEqual({ id: 'SHOP', p: 0, r: 1, c: 0, w: 4, h: 2 })
    expect(gridOf(wide!, 0, 6)).toEqual(drawn([
      'CAT CAT CAT CAT',
      'SHOP SHOP SHOP SHOP',
      'SHOP SHOP SHOP SHOP',
      'SWAP STK CB ABA',
    ], 6))
  })

  it('resizeFit reaches 1x1 only when 1x1 is allowed', () => {
    const items = build([E1_AFTER])
    const request = resizeWant(get(items, 'SWAP'), 'br', { fx: 0.6, fy: 3 }, 6)
    const icon = resizeFit(items, 'SWAP', request, ANY_SIZE, 6)
    expect(shapeOf(icon.item)).toEqual({ w: 1, h: 1 })
    const noIcon = resizeFit(items, 'SWAP', request, shape => !(shape.w === 1 && shape.h === 1), 6)
    expect(noIcon.item).toEqual(get(items, 'SWAP'))
    expect(noIcon.items).toEqual(items)
    expect(noIcon.pageFull).toBe(false)
  })

  it('resizeFit shrinks to the smallest offered shape that still covers the wanted box, or keeps the shape', () => {
    const offers = (...shapes: string[]) => (shape: Shape) => shapes.includes(`${shape.w}x${shape.h}`)
    const wide = build([['W W W W', 'W W W W', 'A B C D']])
    const narrow = resizeFit(wide, 'W', resizeWant(get(wide, 'W'), 'br', { fx: 1.2, fy: 2 }, 6), offers('2x2', '4x2'), 6)
    expect(narrow.item).toEqual({ id: 'W', p: 0, r: 0, c: 0, w: 2, h: 2 })
    expect(narrow.pageFull).toBe(false)
    const kept = resizeFit(wide, 'W', resizeWant(get(wide, 'W'), 'b', { fx: 2, fy: 1 }, 6), offers('2x1', '4x2'), 6)
    expect(kept.item).toEqual(get(wide, 'W'))
    expect(gridOf(kept.items, 0, 6)).toEqual(gridOf(wide, 0, 6))
    const sideways = resizeFit(wide, 'W', resizeWant(get(wide, 'W'), 'r', { fx: 1.2, fy: 0 }, 6), offers('2x1', '2x2', '4x2'), 6)
    expect(sideways.item).toEqual({ id: 'W', p: 0, r: 0, c: 0, w: 2, h: 2 })
    const narrowerTaller = resizeFit(wide, 'W', resizeWant(get(wide, 'W'), 'br', { fx: 2, fy: 3 }, 6), offers('4x2', '4x3'), 6)
    expect(narrowerTaller.item).toEqual(get(wide, 'W'))

    const big = build([['G G G G', 'G G G G', 'G G G G', 'G G G G']])
    const smallest = resizeFit(big, 'G', resizeWant(get(big, 'G'), 'br', { fx: 2, fy: 1 }, 6), offers('3x1', '2x2', '4x4'), 6)
    expect(smallest.item).toEqual({ id: 'G', p: 0, r: 0, c: 0, w: 3, h: 1 })

    const tall = build([['T T A B', 'T T C D', 'T T . .']])
    const shorter = resizeFit(tall, 'T', resizeWant(get(tall, 'T'), 'b', { fx: 0, fy: 1 }, 6), offers('1x1', '2x2', '2x3'), 6)
    expect(shorter.item).toEqual({ id: 'T', p: 0, r: 0, c: 0, w: 2, h: 2 })
    const icon = resizeFit(tall, 'T', resizeWant(get(tall, 'T'), 'br', { fx: 0.8, fy: 3 }, 6), offers('1x1', '2x2', '2x3'), 6)
    expect(icon.item).toEqual({ id: 'T', p: 0, r: 0, c: 0, w: 1, h: 1 })
  })
})

describe('more placement rules', () => {
  it('placeNew with a 4x2 shape on a full last page opens the next page', () => {
    const items = build([[
      'A A A A',
      'A A A A',
      'B C D E',
      'F G H I',
      'J K L M',
      'N O P Q',
    ]])
    expect(placeNew(items, 'WIDE', { w: 4, h: 2 }, 6)).toEqual({ id: 'WIDE', p: 1, r: 0, c: 0, w: 4, h: 2 })
  })

  it('placeNew puts a wide shape in the first gap when nothing fits after the last cell', () => {
    const items = build([[
      'A . . .',
      '. . . .',
      '. . . .',
      '. . . .',
      '. . . .',
      '. . . Z',
    ]])
    expect(placeNew(items, 'WIDE', { w: 4, h: 2 }, 6)).toEqual({ id: 'WIDE', p: 0, r: 1, c: 0, w: 4, h: 2 })
  })

  it('sizeOut returns null for a shape that cannot cover the current top-left cell', () => {
    const items = build([['CAT CAT CAT CAT', '. . . SWAP']])
    expect(sizeOut(items, 'SWAP', { w: 4, h: 6 }, 4)).toBeNull()
    expect(sizeOut(items, 'SWAP', { w: 5, h: 1 }, 6)).toBeNull()
  })

  it('sizeOut returns null when the page has no room', () => {
    const items = build([DEFAULT_LAYOUT_PAGE_0])
    expect(sizeOut(items, 'KNK', { w: 2, h: 2 }, 6)).toBeNull()
  })

  it('resizeWant gives the box the frame follows, from the fixed edges to the finger, unsnapped and kept on the page', () => {
    const item: GridItem = { id: 'W', p: 0, r: 2, c: 1, w: 2, h: 2 }
    expect(resizeWant(item, 'br', { fx: 3.5, fy: 4.25 }, 6).frame).toEqual({ c: 1, r: 2, w: 2.5, h: 2.25 })
    expect(resizeWant(item, 'tl', { fx: 3.5, fy: 0.5 }, 6).frame).toEqual({ c: 3, r: 0.5, w: 0.5, h: 3.5 })
    expect(resizeWant(item, 'r', { fx: 0.25, fy: 5 }, 6).frame).toEqual({ c: 0.25, r: 2, w: 0.75, h: 2 })
    expect(resizeWant(item, 'br', { fx: 9, fy: -1 }, 6).frame).toEqual({ c: 1, r: 0, w: 3, h: 2 })
  })
})

describe('closing up', () => {
  it('closes the gap when a widget gets smaller', () => {
    const items = build([['W W a b', 'W W c d', 'e f . .']])
    const out = packPage(items, { id: 'W', p: 0, r: 0, c: 0, w: 2, h: 1 }, 3)
    expect(byId(out!)).toEqual(byId(build([['W W a b', 'c d e f', '. . . .']])))
  })

  it('moves icons along in their order when an icon grows', () => {
    const items = build([['a b c d', 'e . . .']])
    const out = packPage(items, { id: 'a', p: 0, r: 0, c: 0, w: 2, h: 2 }, 2)
    expect(byId(out!)).toEqual(byId(build([['a a b c', 'a a d e']])))
  })

  it('leaves another widget where it is when its spot stays free', () => {
    const items = build([['a b V V', 'c d V V', 'e . . .']])
    const out = packPage(items, { id: 'a', p: 0, r: 0, c: 0, w: 2, h: 1 }, 3)
    expect(byId(out!)).toEqual(byId(build([['a a V V', 'b c V V', 'd e . .']])))
  })

  it('places a displaced widget before the icons when reading order leaves it no room', () => {
    const items = build([['a b c .', 'V V . .', 'V V x .']])
    const out = packPage(items, { id: 'x', p: 0, r: 2, c: 0, w: 4, h: 1 }, 3)
    expect(byId(out!)).toEqual(byId(build([['V V a b', 'V V c .', 'x x x x']])))
  })

  it('says no when the page cannot hold everything', () => {
    const items = build([['a b c d', 'e f g h']])
    expect(packPage(items, { id: 'a', p: 0, r: 0, c: 0, w: 2, h: 2 }, 2)).toBeNull()
  })

  it('places as today when closing up finds no room in either order', () => {
    const items = build([[
      '1  0  0  5',
      '.  0  0  .',
      '.  0  0  .',
      '3  3  3  3',
      '10 10 .  .',
    ]])
    const out = sizeOut(items, '10', { w: 2, h: 3 }, 5, true)
    expect(out).not.toBeNull()
    expect(gridOf(out!, 0, 5)).toEqual(drawn([
      '1  .  .  5',
      '3  3  3  3',
      '10 10 0  0',
      '10 10 0  0',
      '10 10 0  0',
    ], 5))
    expect(out).toEqual(sizeOut(items, '10', { w: 2, h: 3 }, 5))
  })

  it('never moves a tile on another page', () => {
    const items = build([['W W a .', 'W W . .'], ['q . . r']])
    const out = packPage(items, { id: 'W', p: 0, r: 0, c: 0, w: 2, h: 1 }, 2)!
    expect(out.filter(it => it.p === 1)).toEqual(items.filter(it => it.p === 1))
  })

  it('sizeOut closes up only when asked to', () => {
    const items = build([['W W a b', 'W W c d', 'e f . .']])
    expect(byId(sizeOut(items, 'W', { w: 2, h: 1 }, 3, true)!)).toEqual(byId(build([['W W a b', 'c d e f', '. . . .']])))
    expect(byId(sizeOut(items, 'W', { w: 2, h: 1 }, 3)!)).toEqual(byId(build([['W W a b', '. . c d', 'e f . .']])))
  })

  it('sizeOut leaves the page as it is when the size does not change', () => {
    const items = build([['W W a .', 'b c d e']])
    expect(sizeOut(items, 'W', { w: 2, h: 1 }, 2, true)).toEqual(items)
  })

  it('resizeFit closes up only when asked to', () => {
    const items = build([['W W a b', 'W W c d', 'e f . .']])
    const W = items.find(it => it.id === 'W')!
    const request = resizeWant(W, 'b', { fx: 2, fy: 1 }, 3)
    expect(byId(resizeFit(items, 'W', request, () => true, 3, true).items)).toEqual(byId(build([['W W a b', 'c d e f', '. . . .']])))
    expect(byId(resizeFit(items, 'W', request, () => true, 3).items)).toEqual(byId(build([['W W a b', '. . c d', 'e f . .']])))
  })
})

interface Step {
  kind: 'place' | 'move' | 'size' | 'resize' | 'commit'
  rows: number
  state: GridItem[]
  input: GridItem[]
  inputBefore: string
  after: GridItem[] | null
  fixed?: GridItem
  target?: GridItem
  placed?: GridItem
  shape?: Shape
  request?: ReturnType<typeof resizeWant>
  resized?: GridItem
  pageFull?: boolean
  allowed?: (shape: Shape) => boolean
}

function mulberry32(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const HANDLES: Handle[] = ['tl', 'tr', 'bl', 'br', 't', 'r', 'b', 'l']

function runSequences(onStep: (step: Step) => void, compact = false) {
  for (let seed = 1; seed <= 200; seed++) {
    const rand = mulberry32(seed)
    const int = (n: number) => Math.floor(rand() * n)
    const rows = 4 + int(5)
    let state: GridItem[] = [{ id: 'CAT', p: 0, r: 0, c: 0, w: 4, h: 1 }]
    for (let n = 0; n < 25; n++) {
      const stateBefore = JSON.stringify(state)
      const roll = int(10)
      const target = state[int(state.length)]
      let step: Step
      if (roll < 3) {
        const placed = placeNew(state, `n${n}`, { w: 1, h: 1 }, rows, compact)
        step = { kind: 'place', rows, state, input: state, inputBefore: stateBefore, after: [...state, placed], placed }
      }
      else if (roll < 5) {
        const fixed = { ...target, p: int(pageCount(state) + 1), r: int(rows - target.h + 1), c: int(GRID_COLS - target.w + 1) }
        const input = state.filter(item => item.id !== target.id)
        const inputBefore = JSON.stringify(input)
        step = { kind: 'move', rows, state, input, inputBefore, after: reflowPage(input, fixed, rows), fixed }
      }
      else if (roll < 7) {
        const w = 1 + int(GRID_COLS)
        const shape = { w, h: w === 1 ? 1 : 1 + int(rows) }
        step = { kind: 'size', rows, state, input: state, inputBefore: stateBefore, after: sizeOut(state, target.id, shape, rows, compact), target, shape }
      }
      else if (roll < 9) {
        const own = (shape: Shape) => (shape.w === target.w && shape.h === target.h) || (shape.w === 2 && shape.h === 2) || (shape.w === 4 && shape.h === 2)
        const allowed = int(2) === 0 ? ANY_SIZE : own
        const request = resizeWant(target, HANDLES[int(HANDLES.length)], { fx: rand() * GRID_COLS, fy: rand() * rows }, rows)
        const result = resizeFit(state, target.id, request, allowed, rows, compact)
        step = { kind: 'resize', rows, state, input: state, inputBefore: stateBefore, after: result.items, target, request, resized: result.item, pageFull: result.pageFull, allowed }
      }
      else {
        step = { kind: 'commit', rows, state, input: state, inputBefore: stateBefore, after: commit(state) }
      }
      expect(JSON.stringify(state)).toBe(stateBefore)
      expect(JSON.stringify(step.input)).toBe(step.inputBefore)
      onStep(step)
      if (step.after)
        state = step.after
    }
  }
}

function expectNoOverlap(items: GridItem[]) {
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++)
      expect(overlaps(items[i], items[j]), `${items[i].id} overlaps ${items[j].id}`).toBe(false)
  }
}

describe('invariants over random sequences', () => {
  for (const compact of [false, true]) {
    it(`invariant 1: no overlaps: no two items overlap on any page after any operation${compact ? ', closing up' : ''}`, () => {
      runSequences((step) => {
        if (step.after)
          expectNoOverlap(step.after)
      }, compact)
    })

    it(`invariant 2: other pages untouched: items on other pages are returned unchanged by reflowPage${compact ? ', closing up' : ''}`, () => {
      runSequences((step) => {
        if (step.kind !== 'move' || !step.after || !step.fixed)
          return
        for (const item of step.input.filter(it => it.p !== step.fixed!.p))
          expect(get(step.after, item.id)).toEqual(item)
      }, compact)
    })

    it(`invariant 3: fixed item exact: the fixed item is in the output exactly as given${compact ? ', closing up' : ''}`, () => {
      runSequences((step) => {
        if (step.kind === 'move' && step.after)
          expect(get(step.after, step.fixed!.id)).toEqual(step.fixed)
      }, compact)
    })

    it(`invariant 4: null means everything is restored: a failed reflowPage leaves the input untouched and a successful one keeps every item once${compact ? ', closing up' : ''}`, () => {
      runSequences((step) => {
        if (step.kind !== 'move')
          return
        if (!step.after) {
          expect(JSON.stringify(step.input)).toBe(step.inputBefore)
          return
        }
        expect(step.after).toHaveLength(step.input.length + 1)
        expect(new Set(step.after.map(item => item.id)).size).toBe(step.after.length)
        for (const item of step.input.filter(it => !overlaps(it, step.fixed!)))
          expect(get(step.after, item.id)).toEqual(item)
      }, compact)
    })

    it(`invariant 5: no-op is idempotent: reflowPage with an item at its own spot returns the same layout${compact ? ', closing up' : ''}`, () => {
      runSequences((step) => {
        const own = step.state[step.state.length - 1]
        const out = reflowPage(step.state, own, step.rows)
        expect(out).not.toBeNull()
        expect(byId(out!)).toEqual(byId(step.state))
      }, compact)
    })

    it(`invariant 6: pages stay contiguous: after commit page numbers are 0 to n-1 with no empty page${compact ? ', closing up' : ''}`, () => {
      runSequences((step) => {
        if (step.kind !== 'commit')
          return
        const pages = [...new Set(step.after!.map(item => item.p))].sort((a, b) => a - b)
        expect(pages).toEqual(pages.map((_, index) => index))
      }, compact)
    })

    it(`invariant 7: new apps are icons: placeNew yields 1x1 on the last page or on last + 1${compact ? ', closing up' : ''}`, () => {
      runSequences((step) => {
        if (step.kind !== 'place')
          return
        const last = Math.max(0, ...step.input.map(item => item.p))
        const placed = step.placed!
        expect(shapeOf(placed)).toEqual({ w: 1, h: 1 })
        expect([last, last + 1]).toContain(placed.p)
        if (placed.p === last + 1)
          expect(placed).toMatchObject({ r: 0, c: 0 })
      }, compact)
    })

    it(`invariant 8: resize stays in bounds: resizeFit never yields a 1xN, leaves the page or picks a size that is not allowed${compact ? ', closing up' : ''}`, () => {
      runSequences((step) => {
        if (step.kind !== 'resize')
          return
        const item = step.resized!
        expect(item.w === 1 && item.h > 1).toBe(false)
        expect(item.r).toBeGreaterThanOrEqual(0)
        expect(item.c).toBeGreaterThanOrEqual(0)
        expect(item.r + item.h).toBeLessThanOrEqual(step.rows)
        expect(item.c + item.w).toBeLessThanOrEqual(GRID_COLS)
        expect(step.allowed!(shapeOf(item))).toBe(true)
        expect(get(step.after!, item.id)).toEqual(item)
      }, compact)
    })
  }

  it('invariant 9: closing up: a compact size change keeps every item once and on the page, moves no tile on another page, and is never refused or kept smaller where placing as today has room', () => {
    const area = ({ w, h }: Shape) => w * h
    runSequences((step) => {
      if (step.kind !== 'size' && step.kind !== 'resize')
        return
      const target = step.target!
      if (step.kind === 'size' && sizeOut(step.input, target.id, step.shape!, step.rows))
        expect(step.after, 'refused a size that has room today').not.toBeNull()
      if (step.kind === 'resize') {
        const today = resizeFit(step.input, target.id, step.request!, step.allowed!, step.rows)
        if (!today.pageFull)
          expect(step.pageFull, 'page full where today has room').toBe(false)
        if (today.item.w !== target.w || today.item.h !== target.h)
          expect(shapeOf(step.resized!), 'kept the size today changes').not.toEqual(shapeOf(target))
        if (area(today.item) > area(target))
          expect(area(step.resized!), 'stopped smaller than today').toBeGreaterThanOrEqual(area(today.item))
      }
      if (!step.after)
        return
      expect(step.after.map(item => item.id).sort()).toEqual(step.input.map(item => item.id).sort())
      for (const item of step.after)
        expect(item.r >= 0 && item.c >= 0 && item.r + item.h <= step.rows && item.c + item.w <= GRID_COLS, `${item.id} on its page`).toBe(true)
      for (const item of step.input.filter(it => it.p !== target.p))
        expect(get(step.after, item.id)).toEqual(item)
    }, true)
  })
})

describe('dragCell (PB §2.2 drag target cell)', () => {
  it('moves the item by the finger, rounding at half a cell', () => {
    expect(dragCell({ r: 2, c: 0, w: 1, h: 1 }, { dx: 1.49, dy: 0.5 }, 6)).toEqual({ r: 3, c: 1 })
    expect(dragCell({ r: 2, c: 2, w: 1, h: 1 }, { dx: -0.5, dy: -0.51 }, 6)).toEqual({ r: 1, c: 2 })
  })

  it('keeps the whole item on the page', () => {
    expect(dragCell({ r: 0, c: 0, w: 2, h: 2 }, { dx: 9, dy: 9 }, 6)).toEqual({ r: 4, c: 2 })
    expect(dragCell({ r: 3, c: 2, w: 2, h: 2 }, { dx: -9, dy: -9 }, 6)).toEqual({ r: 0, c: 0 })
    expect(dragCell({ r: 0, c: 0, w: 4, h: 1 }, { dx: 2, dy: 0 }, 4)).toEqual({ r: 0, c: 0 })
  })
})

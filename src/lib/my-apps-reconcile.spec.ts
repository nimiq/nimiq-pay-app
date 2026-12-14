import type { LegacySize, WidgetShape } from './mini-app-widgets'
import type { GridItem } from './my-apps-grid'
import type { ReconcileResult, StoredLayout, Tile, WidgetFacts, WidgetRef } from './my-apps-reconcile'
import { describe, expect, it } from 'vitest'
import { shapeSize, widgetKey } from './mini-app-widgets'
import { GRID_COLS, overlaps } from './my-apps-grid'
import { defaultLayout, iconView, reconcile, tileIdForApp, tileIdForWidget, toGridItems } from './my-apps-reconcile'

type WithoutBox<T> = T extends unknown ? Omit<T, 'p' | 'r' | 'c' | 'w' | 'h'> : never
type TileDef = WithoutBox<Tile>

const ROWS = 4
const SWAP = { appUrl: 'https://swapspace.nimpay.app/', name: 'SwapSpace' }

const urlOf = (app: string) => `https://${app}.example/`
const nameFor = (appUrl: string) => new URL(appUrl).hostname.split('.')[0]!.toUpperCase()
const refOf = (app: string, widgetId: string): WidgetRef => ({ scope: urlOf(app), widgetId })
const keyOf = (app: string, widgetId: string) => widgetKey(urlOf(app), widgetId)

const CAT: TileDef = { kind: 'catalog', id: 'catalog' }
const SWAP_ICON: TileDef = { kind: 'app', id: tileIdForApp(SWAP.appUrl), appUrl: SWAP.appUrl, name: SWAP.name }
const nothing = { setShapes: [], removeWidgets: [], placedLegacy: [] }

function icon(app: string): TileDef {
  return { kind: 'app', id: tileIdForApp(urlOf(app)), appUrl: urlOf(app), name: app.toUpperCase() }
}

function showing(app: string, widgetId: string): TileDef {
  return { kind: 'app', id: tileIdForApp(urlOf(app)), appUrl: urlOf(app), name: app.toUpperCase(), widget: refOf(app, widgetId) }
}

function extra(app: string, widgetId: string): TileDef {
  return { kind: 'widget', id: tileIdForWidget(keyOf(app, widgetId)), appUrl: urlOf(app), widget: refOf(app, widgetId) }
}

function draw(pages: string[][], defs: Record<string, TileDef>, rows = ROWS, hidden: Record<string, string> = {}): StoredLayout {
  const boxes = new Map<string, GridItem>()
  pages.forEach((lines, p) => {
    lines.forEach((line, r) => {
      line.trim().split(/\s+/).forEach((token, c) => {
        if (token === '.')
          return
        const box = boxes.get(token)
        if (!box) {
          boxes.set(token, { id: token, p, r, c, w: 1, h: 1 })
          return
        }
        box.w = Math.max(box.w, c - box.c + 1)
        box.h = Math.max(box.h, r - box.r + 1)
      })
    })
  })
  const tiles = [...boxes.values()].map(({ id, ...box }) => {
    const def = defs[id]
    if (!def)
      throw new Error(`No tile for ${id}`)
    return { ...def, ...box } as Tile
  })
  return { rows, tiles, hidden }
}

interface RecordOptions { offered?: WidgetShape[], isDefault?: boolean, legacySize?: LegacySize }

function record(app: string, widgetId: string, shape: WidgetShape, { offered = [shape], isDefault = false, legacySize }: RecordOptions = {}): WidgetFacts {
  return {
    key: keyOf(app, widgetId),
    scope: urlOf(app),
    widgetId,
    appUrl: urlOf(app),
    shape: shapeSize(shape),
    offered: offered.map(shapeSize),
    isDefault,
    ...(legacySize ? { legacySize } : {}),
  }
}

interface RunOptions { held?: string[], rows?: number, compact?: boolean }

function run(layout: StoredLayout, widgets: WidgetFacts[] | 'unknown', { held = [], rows = layout.rows, compact = false }: RunOptions = {}): ReconcileResult {
  return reconcile({ layout, widgets, held: new Set(held), rows, nameFor, compact })
}

function expectSound({ rows, tiles }: StoredLayout) {
  const ids = tiles.map(tile => tile.id)
  expect(new Set(ids).size, 'tile ids are unique').toBe(ids.length)
  expect(tiles.filter(tile => tile.kind === 'catalog'), 'one catalog').toHaveLength(1)
  for (const tile of tiles) {
    expect(tile.r >= 0 && tile.c >= 0 && tile.r + tile.h <= rows && tile.c + tile.w <= GRID_COLS, `${tile.id} on its page`).toBe(true)
    if (tile.kind === 'app')
      expect(tile.id).toBe(tileIdForApp(tile.appUrl))
    if (tile.kind === 'app' && !tile.widget)
      expect({ w: tile.w, h: tile.h }, `${tile.id} is an icon`).toEqual({ w: 1, h: 1 })
    if (tile.kind === 'widget')
      expect(tile.id).toBe(tileIdForWidget(widgetKey(tile.widget.scope, tile.widget.widgetId)))
  }
  const items = toGridItems({ rows, tiles, hidden: {} })
  for (const [i, a] of items.entries()) {
    for (const b of items.slice(i + 1))
      expect(overlaps(a, b), `${a.id} overlaps ${b.id}`).toBe(false)
  }
  const pages = [...new Set(tiles.map(tile => tile.p))].sort((a, b) => a - b)
  expect(pages, 'pages are numbered from 0 without gaps').toEqual(pages.map((_, i) => i))
}

function applied(widgets: WidgetFacts[], { setShapes, removeWidgets, placedLegacy }: ReconcileResult): WidgetFacts[] {
  return widgets
    .filter(widget => !removeWidgets.some(removal => removal.key === widget.key))
    .map((widget) => {
      const next = { ...widget, shape: setShapes.find(set => set.key === widget.key)?.shape ?? widget.shape }
      if (placedLegacy.includes(widget.key))
        delete next.legacySize
      return next
    })
}

function expectStable(result: ReconcileResult, widgets: WidgetFacts[] | 'unknown', held: string[] = [], compact = false) {
  const next = widgets === 'unknown' ? widgets : applied(widgets, result)
  expect(run(result.layout, next, { held, compact }), 'a second pass changes nothing').toEqual({ layout: result.layout, ...nothing })
}

function expectReconciled(layout: StoredLayout, widgets: WidgetFacts[] | 'unknown', expected: ReconcileResult, options: RunOptions = {}) {
  const result = run(layout, widgets, options)
  expect(result).toEqual(expected)
  expectSound(result.layout)
  expectStable(result, widgets, options.held, options.compact)
}

function frozen<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    Object.values(value).forEach(frozen)
  }
  return value
}

describe('reconcile', () => {
  it('turns an app tile into its icon when its widget record is gone', () => {
    const before = draw([[
      'CAT CAT CAT CAT',
      'A   A   B   .',
      'A   A   .   .',
    ]], { CAT, A: showing('a', 'price'), B: icon('b') })

    expectReconciled(before, [], {
      layout: draw([[
        'CAT CAT CAT CAT',
        'A   .   B   .',
      ]], { CAT, A: icon('a'), B: icon('b') }),
      ...nothing,
    })
  })

  it('drops an extra tile when its widget record is gone', () => {
    const defs = { CAT, A: showing('a', 'price'), a2: extra('a', 'chart') }
    const before = draw([
      [
        'CAT CAT CAT CAT',
        'A   A   .   .',
        'A   A   .   .',
      ],
      [
        'a2  a2  .   .',
      ],
    ], defs)

    expectReconciled(before, [record('a', 'price', '2x2')], {
      layout: draw([[
        'CAT CAT CAT CAT',
        'A   A   .   .',
        'A   A   .   .',
      ]], defs),
      ...nothing,
    })
  })

  it('takes the largest offered shape that still fits when the file drops the current one', () => {
    const defs = { CAT, A: showing('a', 'price'), B: icon('b') }
    const before = draw([[
      'CAT CAT CAT CAT',
      'A   A   B   .',
      'A   A   .   .',
    ]], defs)
    const widgets = [record('a', 'price', '2x2', { offered: ['4x4', '4x2', '2x1'] })]

    expectReconciled(before, widgets, {
      layout: draw([[
        'CAT CAT CAT CAT',
        'A   A   A   A',
        'A   A   A   A',
        'B   .   .   .',
      ]], defs),
      setShapes: [{ key: keyOf('a', 'price'), shape: { w: 4, h: 2 } }],
      removeWidgets: [],
      placedLegacy: [],
    })
  })

  it('reshapes a widget whose size the file drops without closing up the page, also when compact', () => {
    const defs = { CAT, A: showing('a', 'price'), B: icon('b'), C: icon('c'), D: icon('d'), E: icon('e'), F: icon('f') }
    const before = draw([[
      'CAT CAT CAT CAT',
      'A   A   B   C',
      'A   A   D   E',
      'F   .   .   .',
    ]], defs)
    const widgets = [record('a', 'price', '2x2', { offered: ['2x1'] })]
    const expected = {
      layout: draw([[
        'CAT CAT CAT CAT',
        'A   A   B   C',
        '.   .   D   E',
        'F   .   .   .',
      ]], defs),
      setShapes: [{ key: keyOf('a', 'price'), shape: { w: 2, h: 1 } }],
      removeWidgets: [],
      placedLegacy: [],
    }

    expectReconciled(before, widgets, expected, { compact: true })
    expectReconciled(before, widgets, expected)
  })

  it('breaks a tie in area by closeness to the old shape, then by the file\'s order', () => {
    const defs = { CAT, A: showing('a', 'price'), B: showing('b', 'chart') }
    const before = draw([
      [
        'CAT CAT CAT CAT',
        'A   A   A   .',
      ],
      [
        'B   B   .   .',
        'B   B   .   .',
      ],
    ], defs)
    const widgets = [
      record('a', 'price', '3x1', { offered: ['2x2', '4x1'] }),
      record('b', 'chart', '2x2', { offered: ['2x3', '3x2'] }),
    ]

    expectReconciled(before, widgets, {
      layout: draw([
        [
          'CAT CAT CAT CAT',
          'A   A   A   A',
        ],
        [
          'B   B   .   .',
          'B   B   .   .',
          'B   B   .   .',
        ],
      ], defs),
      setShapes: [
        { key: keyOf('a', 'price'), shape: { w: 4, h: 1 } },
        { key: keyOf('b', 'chart'), shape: { w: 2, h: 3 } },
      ],
      removeWidgets: [],
      placedLegacy: [],
    })
  })

  it('turns the app tile into its icon when no offered shape fits', () => {
    const before = draw([[
      'CAT CAT CAT CAT',
      'A   A   .   .',
      'A   A   .   .',
    ]], { CAT, A: showing('a', 'price') })

    expectReconciled(before, [record('a', 'price', '2x2', { offered: ['4x4'], isDefault: true })], {
      layout: draw([[
        'CAT CAT CAT CAT',
        'A   .   .   .',
      ]], { CAT, A: icon('a') }),
      setShapes: [],
      removeWidgets: [{ key: keyOf('a', 'price'), notify: false }],
      placedLegacy: [],
    })
  })

  it('removes an extra widget that no offered shape fits, with a notice', () => {
    const before = draw([[
      'CAT CAT CAT CAT',
      'A   a2  a2  .',
    ]], { CAT, A: icon('a'), a2: extra('a', 'chart') })

    expectReconciled(before, [record('a', 'chart', '2x1', { offered: ['4x4'] })], {
      layout: draw([[
        'CAT CAT CAT CAT',
        'A   .   .   .',
      ]], { CAT, A: icon('a') }),
      setShapes: [],
      removeWidgets: [{ key: keyOf('a', 'chart'), notify: true }],
      placedLegacy: [],
    })
  })

  it('keeps the app and grows its icon into a new default widget', () => {
    const before = draw([[
      'CAT CAT CAT CAT',
      'A   B   .   .',
    ]], { CAT, A: icon('a'), B: icon('b') })

    expectReconciled(before, [record('a', 'price', '2x2', { offered: ['2x2', '4x2'], isDefault: true })], {
      layout: draw([[
        'CAT CAT CAT CAT',
        'A   A   B   .',
        'A   A   .   .',
      ]], { CAT, A: showing('a', 'price'), B: icon('b') }),
      ...nothing,
    })
  })

  it('places a new widget tile beside a tall widget when compact, and after it when not', () => {
    const defs = { CAT, A: showing('a', 'price') }
    const before = draw([[
      'CAT CAT CAT CAT',
      'A   A   .   .',
      'A   A   .   .',
    ]], defs)
    const widgets = [record('a', 'price', '2x2', { isDefault: true }), record('a', 'chart', '2x1')]
    const placedBeside = draw([[
      'CAT CAT CAT CAT',
      'A   A   a2  a2',
      'A   A   .   .',
    ]], { ...defs, a2: extra('a', 'chart') })
    const placedBelow = draw([[
      'CAT CAT CAT CAT',
      'A   A   .   .',
      'A   A   a2  a2',
    ]], { ...defs, a2: extra('a', 'chart') })

    expectReconciled(before, widgets, { layout: placedBeside, ...nothing }, { compact: true })
    expectReconciled(before, widgets, { layout: placedBelow, ...nothing })
  })

  it('closes up the icons after an icon grown into a new default widget in their order, only when compact', () => {
    const defs = { CAT, A: icon('a'), B: icon('b'), C: icon('c'), D: icon('d'), E: icon('e') }
    const grown = { ...defs, A: showing('a', 'price') }
    const before = draw([[
      'CAT CAT CAT CAT',
      'A   B   C   D',
      'E   .   .   .',
    ]], defs)
    const widgets = [record('a', 'price', '2x2', { isDefault: true })]

    expectReconciled(before, widgets, {
      layout: draw([[
        'CAT CAT CAT CAT',
        'A   A   B   C',
        'A   A   D   E',
      ]], grown),
      ...nothing,
    }, { compact: true })
    expectReconciled(before, widgets, {
      layout: draw([[
        'CAT CAT CAT CAT',
        'A   A   C   D',
        'A   A   B   E',
      ]], grown),
      ...nothing,
    })
  })

  it('adds a non-default widget after the last app', () => {
    const before = draw([[
      'CAT CAT CAT CAT',
      'A   B   .   .',
    ]], { CAT, A: icon('a'), B: icon('b') })

    expectReconciled(before, [record('a', 'chart', '2x1')], {
      layout: draw([[
        'CAT CAT CAT CAT',
        'A   B   a2  a2',
      ]], { CAT, A: icon('a'), B: icon('b'), a2: extra('a', 'chart') }),
      ...nothing,
    })
  })

  it('places a widget at an offered shape when its own is no longer offered', () => {
    const before = draw([[
      'CAT CAT CAT CAT',
      'A   .   .   B',
    ]], { CAT, A: icon('a'), B: icon('b') })

    expectReconciled(before, [record('a', 'chart', '2x1', { offered: ['4x1', '2x2'] }), record('b', 'price', '2x1', { offered: ['2x2'], isDefault: true })], {
      layout: draw([[
        'CAT CAT CAT CAT',
        'A   .   B   B',
        'a2  a2  B   B',
        'a2  a2  .   .',
      ]], { CAT, A: icon('a'), B: showing('b', 'price'), a2: extra('a', 'chart') }),
      setShapes: [
        { key: keyOf('a', 'chart'), shape: { w: 2, h: 2 } },
        { key: keyOf('b', 'price'), shape: { w: 2, h: 2 } },
      ],
      removeWidgets: [],
      placedLegacy: [],
    })
  })

  it('keeps an app first when its widget arrives before the app was kept', () => {
    const before = draw([[
      'CAT CAT CAT CAT',
      'B   .   .   .',
    ]], { CAT, B: icon('b') })

    expectReconciled(before, [record('a', 'price', '2x2', { isDefault: true }), record('c', 'chart', '2x1')], {
      layout: draw([[
        'CAT CAT CAT CAT',
        'B   A   A   .',
        '.   A   A   C',
        'c2  c2  .   .',
      ]], { CAT, A: showing('a', 'price'), B: icon('b'), C: icon('c'), c2: extra('c', 'chart') }),
      ...nothing,
    })
  })

  it('puts a widget that does not fit on its icon after the last app', () => {
    const defs = { CAT, A: icon('a'), B: icon('b'), D: icon('d'), E: icon('e'), F: icon('f'), G: icon('g'), H: icon('h') }
    const page = [
      'CAT CAT CAT CAT',
      'CAT CAT CAT CAT',
      'A   B   D   E',
      'F   G   H   .',
    ]

    const before = draw([page], defs, ROWS, { [urlOf('a')]: keyOf('a', 'price') })

    expectReconciled(before, [record('a', 'price', '2x2', { isDefault: true })], {
      layout: draw([
        page,
        [
          'a2  a2  .   .',
          'a2  a2  .   .',
        ],
      ], { ...defs, a2: extra('a', 'price') }),
      ...nothing,
    })
  })

  it('migrates Home widgets: first of each app on the app tile, the others after it, icons as icons', () => {
    const widgets = [
      record('a', 'price', '2x2', { legacySize: 'small', offered: ['2x2', '4x1'] }),
      record('b', 'status', '2x2', { legacySize: 'icon', offered: [] }),
      record('b', 'rates', '4x1', { legacySize: 'medium' }),
      record('a', 'chart', '2x2', { legacySize: 'large', offered: ['2x2', '4x2'] }),
    ]

    expectReconciled(defaultLayout(6, SWAP), widgets, {
      layout: draw([
        [
          'CAT CAT CAT CAT',
          'CAT CAT CAT CAT',
          'S   A   A   .',
          '.   A   A   B',
          'b2  b2  b2  b2',
        ],
        [
          'a2  a2  a2  a2',
          'a2  a2  a2  a2',
        ],
      ], { CAT, S: SWAP_ICON, A: showing('a', 'price'), B: icon('b'), a2: extra('a', 'chart'), b2: extra('b', 'rates') }, 6),
      setShapes: [{ key: keyOf('a', 'chart'), shape: { w: 4, h: 2 } }],
      removeWidgets: [{ key: keyOf('b', 'status'), notify: false }],
      placedLegacy: [keyOf('a', 'price'), keyOf('b', 'rates'), keyOf('a', 'chart')],
    })
  })

  it('migrates an app whose first Home widget was an icon as its icon, with the others after it', () => {
    const widgets = [
      record('a', 'status', '2x2', { legacySize: 'icon', offered: [] }),
      record('a', 'price', '2x2', { legacySize: 'small' }),
      record('a', 'chart', '4x1', { legacySize: 'medium', isDefault: true }),
    ]

    expectReconciled(defaultLayout(6, SWAP), widgets, {
      layout: draw([[
        'CAT CAT CAT CAT',
        'CAT CAT CAT CAT',
        'S   A   ap  ap',
        '.   .   ap  ap',
        'ac  ac  ac  ac',
      ]], { CAT, S: SWAP_ICON, A: icon('a'), ap: extra('a', 'price'), ac: extra('a', 'chart') }, 6),
      setShapes: [],
      removeWidgets: [{ key: keyOf('a', 'status'), notify: false }],
      placedLegacy: [keyOf('a', 'price'), keyOf('a', 'chart')],
    })
  })

  it('migrates only the first Home widget of an app onto its tile, even when a later one is the default', () => {
    const widgets = [
      record('a', 'price', '2x2', { legacySize: 'small' }),
      record('a', 'chart', '4x1', { legacySize: 'medium', isDefault: true }),
    ]

    expectReconciled(defaultLayout(6, SWAP), widgets, {
      layout: draw([[
        'CAT CAT CAT CAT',
        'CAT CAT CAT CAT',
        'S   A   A   .',
        '.   A   A   .',
        'ac  ac  ac  ac',
      ]], { CAT, S: SWAP_ICON, A: showing('a', 'price'), ac: extra('a', 'chart') }, 6),
      setShapes: [],
      removeWidgets: [],
      placedLegacy: [keyOf('a', 'price'), keyOf('a', 'chart')],
    })
  })

  it('restores an app tile\'s widget set aside while widgets were off onto that tile', () => {
    const before = draw([[
      'CAT CAT CAT CAT',
      'A   B   .   .',
    ]], { CAT, A: icon('a'), B: icon('b') }, ROWS, { [urlOf('a')]: keyOf('a', 'chart') })

    expectReconciled(before, [record('a', 'price', '2x2', { isDefault: true }), record('a', 'chart', '4x1')], {
      layout: draw([[
        'CAT CAT CAT CAT',
        'A   A   A   A',
        'B   a2  a2  .',
        '.   a2  a2  .',
      ]], { CAT, A: showing('a', 'chart'), B: icon('b'), a2: extra('a', 'price') }),
      ...nothing,
    })
  })

  it('restores widgets set aside while widgets were off without closing up the page, also when compact', () => {
    const defs = { CAT, A: icon('a'), B: icon('b'), W: icon('w'), V: icon('v') }
    const before = draw([[
      'CAT CAT CAT CAT',
      'CAT CAT CAT CAT',
      'W   .   A   B',
      '.   .   .   .',
      'V   .   .   .',
      '.   .   .   .',
    ]], defs, 6, { [urlOf('w')]: keyOf('w', 'main'), [urlOf('v')]: keyOf('v', 'main') })
    const widgets = [record('w', 'main', '2x2', { isDefault: true }), record('v', 'main', '2x2', { isDefault: true })]

    expectReconciled(before, widgets, {
      layout: draw([[
        'CAT CAT CAT CAT',
        'CAT CAT CAT CAT',
        'W   W   A   B',
        'W   W   .   .',
        'V   V   .   .',
        'V   V   .   .',
      ]], { ...defs, W: showing('w', 'main'), V: showing('v', 'main') }, 6),
      ...nothing,
    }, { compact: true })
  })

  it('leaves tiles alone while the widget list is not readable', () => {
    const before = draw([[
      'CAT CAT CAT CAT',
      'A   A   a2  a2',
      'A   A   B   .',
    ]], { CAT, A: showing('a', 'price'), a2: extra('a', 'chart'), B: icon('b') }, ROWS, { [urlOf('b')]: keyOf('b', 'rates') })

    expectReconciled(before, 'unknown', { layout: before, ...nothing })
  })

  it('only fits the rows while the widget list is not readable', () => {
    const defs = { CAT, A: showing('a', 'price'), a2: extra('a', 'chart'), B: icon('b'), C: showing('c', 'rates') }
    const before = draw([[
      'CAT CAT CAT CAT',
      'A   A   a2  a2',
      'A   A   B   .',
      '.   .   .   .',
      'C   C   .   .',
    ]], defs, 6)

    expectReconciled(before, 'unknown', {
      layout: draw([[
        'CAT CAT CAT CAT',
        'A   A   a2  a2',
        'A   A   B   .',
        'C   C   .   .',
      ]], defs, 4),
      ...nothing,
    }, { rows: 4 })
  })

  it('ignores held widgets', () => {
    const before = draw([[
      'CAT CAT CAT CAT',
      'A   B   b2  b2',
      'C   C   D   D',
      'd2  d2  .   .',
    ]], { CAT, A: icon('a'), B: icon('b'), b2: extra('b', 'chart'), C: showing('c', 'rates'), D: showing('d', 'price'), d2: extra('d', 'chart') })
    const held = [keyOf('a', 'price'), keyOf('b', 'chart'), keyOf('c', 'rates'), keyOf('d', 'price'), keyOf('d', 'chart')]
    const widgets = [
      record('a', 'price', '2x2', { isDefault: true }),
      record('d', 'price', '2x1', { offered: ['4x4'] }),
      record('d', 'chart', '2x1', { offered: ['4x4'] }),
    ]

    expectReconciled(before, widgets, { layout: before, ...nothing }, { held })
  })

  it('re-adds a missing catalog', () => {
    const before = draw([['A   B   .   .']], { A: icon('a'), B: icon('b') })
    const after = {
      layout: draw([[
        'A   B   .   .',
        'CAT CAT CAT CAT',
      ]], { CAT, A: icon('a'), B: icon('b') }),
      ...nothing,
    }

    expectReconciled(before, [], after)
    expectReconciled(before, 'unknown', after)
  })

  it('takes the widget record\'s shape when the tile disagrees', () => {
    const defs = { CAT, A: showing('a', 'price'), B: icon('b'), c2: extra('c', 'chart') }
    const before = draw([
      [
        'CAT CAT CAT CAT',
        'A   A   .   .',
        'B   .   .   .',
      ],
      [
        '.   .   .   .',
        '.   .   .   .',
        '.   .   .   .',
        '.   .   c2  c2',
      ],
    ], defs)

    expectReconciled(before, [record('a', 'price', '2x2', { offered: ['2x1', '2x2'] }), record('c', 'chart', '2x2')], {
      layout: draw([
        [
          'CAT CAT CAT CAT',
          'A   A   B   .',
          'A   A   .   .',
        ],
        [
          '.   .   .   .',
          '.   .   .   .',
          '.   .   c2  c2',
          '.   .   c2  c2',
        ],
      ], defs),
      ...nothing,
    })
  })

  it('keeps every widget when the records\' shapes have no room', () => {
    const defs = { CAT, X: showing('x', 'price'), Y: showing('y', 'price'), A: icon('a'), B: icon('b'), C: icon('c'), D: icon('d'), E: icon('e'), F: icon('f'), G: icon('g'), H: icon('h') }
    const before = draw([[
      'CAT CAT CAT CAT',
      'X   X   Y   Y',
      'A   B   C   D',
      'E   F   G   H',
    ]], defs)
    const offered: WidgetShape[] = ['2x1', '2x2']

    expectReconciled(before, [record('x', 'price', '2x2', { offered }), record('y', 'price', '2x2', { offered })], {
      layout: before,
      setShapes: [
        { key: keyOf('x', 'price'), shape: { w: 2, h: 1 } },
        { key: keyOf('y', 'price'), shape: { w: 2, h: 1 } },
      ],
      removeWidgets: [],
      placedLegacy: [],
    })
  })

  it('lets the tile whose widget changed shape move the others', () => {
    const defs = { CAT, A: showing('a', 'price'), B: showing('b', 'chart') }
    const before = draw([[
      'CAT CAT CAT CAT',
      '.   .   B   B',
      'A   A   B   B',
    ]], defs, 6)

    expectReconciled(before, [record('a', 'price', '4x1'), record('b', 'chart', '2x2')], {
      layout: draw([[
        'CAT CAT CAT CAT',
        '.   .   .   .',
        'A   A   A   A',
        'B   B   .   .',
        'B   B   .   .',
      ]], defs, 6),
      ...nothing,
    })
  })

  it('moves a tile that leaves the page back onto it', () => {
    const defs = { CAT, A: icon('a'), B: icon('b'), X: showing('x', 'price') }
    const before = draw([[
      'CAT CAT CAT CAT',
      'A   B   .   .',
      '.   .   .   .',
      'X   X   .   .',
      'X   X   .   .',
    ]], defs)
    const after = {
      layout: draw([[
        'CAT CAT CAT CAT',
        'A   B   .   .',
        'X   X   .   .',
        'X   X   .   .',
      ]], defs),
      ...nothing,
    }

    expectReconciled(before, [record('x', 'price', '2x2')], after)
    expectReconciled(before, 'unknown', after)
  })

  it('moves apart tiles stored on top of each other', () => {
    const defs = { CAT, A: showing('a', 'price'), B: icon('b') }
    const drawn = draw([[
      'CAT CAT CAT CAT',
      'A   A   .   .',
      'A   A   .   .',
    ]], defs)
    const before = { ...drawn, tiles: [...drawn.tiles, { ...icon('b'), p: 0, r: 2, c: 1, w: 1, h: 1 } as Tile] }
    const after = {
      layout: draw([[
        'CAT CAT CAT CAT',
        'A   A   .   .',
        'A   A   B   .',
      ]], defs),
      ...nothing,
    }

    expectReconciled(before, [record('a', 'price', '2x2')], after)
    expectReconciled(before, 'unknown', after)
  })

  it('reflows into fewer rows', () => {
    const defs = { CAT, A: icon('a'), B: icon('b'), C: icon('c'), D: icon('d'), E: icon('e'), F: icon('f'), G: icon('g'), H: icon('h'), I: icon('i'), X: showing('x', 'price') }
    const before = draw([[
      'CAT CAT CAT CAT',
      'A   B   C   E',
      'X   X   F   G',
      'X   X   H   I',
      'D   .   .   .',
    ]], defs, 6)

    expectReconciled(before, [record('x', 'price', '2x2', { offered: ['2x4', '2x1'] })], {
      layout: draw([
        [
          'CAT CAT CAT CAT',
          'A   B   C   E',
          'X   X   F   G',
          '.   .   H   I',
        ],
        [
          'D   .   .   .',
        ],
      ], defs, 4),
      setShapes: [{ key: keyOf('x', 'price'), shape: { w: 2, h: 1 } }],
      removeWidgets: [],
      placedLegacy: [],
    }, { rows: 4 })
  })

  it('never changes its input', () => {
    const layout = draw([[
      'A   B   B   .',
      '.   B   B   .',
      'c2  c2  D   D',
      '.   .   D   D',
      'E   .   .   .',
    ]], { A: icon('a'), B: showing('b', 'x'), c2: extra('c', 'y'), D: showing('d', 'z'), E: icon('e') }, 6, { [urlOf('a')]: keyOf('a', 'chart') })
    const widgets = [
      record('a', 'price', '2x2', { isDefault: true }),
      record('a', 'chart', '4x1'),
      record('b', 'x', '4x2', { offered: ['2x2', '4x2'] }),
      record('d', 'z', '2x2', { offered: ['4x4'] }),
      record('f', 'w', '2x2', { legacySize: 'small' }),
      record('g', 'v', '2x2', { legacySize: 'icon', offered: [] }),
    ]
    const held = new Set([keyOf('h', 'u')])
    const before = structuredClone({ layout, widgets, held })
    frozen(layout)
    frozen(widgets)

    const result = reconcile({ layout, widgets, held, rows: 4, nameFor, compact: false })
    iconView(layout)

    expect({ layout, widgets, held }).toEqual(before)
    expect(result.removeWidgets).not.toEqual([])
    expect(result.placedLegacy).not.toEqual([])
    expectSound(result.layout)
    expectStable(result, widgets, [...held])
  })
})

it('defaultLayout puts the catalog at 4x2 and SwapSpace below it', () => {
  expect(defaultLayout(6, SWAP)).toEqual(draw([[
    'CAT CAT CAT CAT',
    'CAT CAT CAT CAT',
    'S   .   .   .',
  ]], { CAT, S: SWAP_ICON }, 6))
})

it('iconView turns widgets into icons at their top-left and remembers app tile widgets', () => {
  const before = draw([
    [
      'CAT CAT CAT CAT',
      'A   A   b2  b2',
      'A   A   B   C',
    ],
    [
      'c2  c2  .   .',
    ],
  ], { CAT, A: showing('a', 'chart'), b2: extra('b', 'price'), B: icon('b'), C: icon('c'), c2: extra('c', 'rates') }, ROWS, { [urlOf('z')]: keyOf('z', 'old') })

  const after = iconView(before)

  expect(after).toEqual(draw([[
    'CAT CAT CAT CAT',
    'A   .   .   .',
    '.   .   B   C',
  ]], { CAT, A: icon('a'), B: icon('b'), C: icon('c') }, ROWS, { [urlOf('z')]: keyOf('z', 'old'), [urlOf('a')]: keyOf('a', 'chart') }))
  expectSound(after)
})

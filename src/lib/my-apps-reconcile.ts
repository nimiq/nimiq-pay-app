import type { LegacySize } from '@/lib/mini-app-widgets'
import type { GridItem, Shape } from '@/lib/my-apps-grid'
import { SHAPES_OF_SIZES, shapeSize, widgetKey } from '@/lib/mini-app-widgets'
import { commit, GRID_COLS, overlaps, placeNew, reflow, sizeOut } from '@/lib/my-apps-grid'

export interface WidgetRef { scope: string, widgetId: string }
/** The shapes the catalog tile can take: an icon, or a card from 2 × 1 to 4 × 4. */
export const CATALOG_SHAPES: Shape[] = [{ w: 1, h: 1 }, { w: 2, h: 1 }, { w: 4, h: 1 }, { w: 2, h: 2 }, { w: 4, h: 2 }, { w: 2, h: 3 }, { w: 4, h: 3 }, { w: 2, h: 4 }, { w: 4, h: 4 }]
export type Tile
  = | { kind: 'catalog', id: 'catalog', p: number, r: number, c: number, w: number, h: number }
    | { kind: 'app', id: string, appUrl: string, name: string, p: number, r: number, c: number, w: number, h: number, widget?: WidgetRef }
    | { kind: 'widget', id: string, appUrl: string, widget: WidgetRef, p: number, r: number, c: number, w: number, h: number }
export interface StoredLayout {
  rows: number
  tiles: Tile[]
  /** App URL → key of the app tile's widget set aside while widgets were off. */
  hidden: Record<string, string>
}
export interface WidgetFacts { key: string, scope: string, widgetId: string, appUrl: string, shape: Shape, offered: Shape[], isDefault: boolean, legacySize?: LegacySize }
export interface ReconcileInput { layout: StoredLayout, widgets: WidgetFacts[] | 'unknown', held: Set<string>, rows: number, nameFor: (appUrl: string) => string, compact: boolean }
export interface ReconcileResult {
  layout: StoredLayout
  setShapes: { key: string, shape: Shape }[]
  removeWidgets: { key: string, notify: boolean }[]
  placedLegacy: string[]
}

export type AppTile = Extract<Tile, { kind: 'app' }>

const CATALOG = 'catalog'
export const ICON: Shape = { w: 1, h: 1 }
const NEW_CATALOG: Shape = { w: 4, h: 1 }

const area = ({ w, h }: Shape) => w * h
const sameShape = (a: Shape, b: Shape) => a.w === b.w && a.h === b.h
const distance = (a: Shape, b: Shape) => Math.abs(a.w - b.w) + Math.abs(a.h - b.h)
export const keyOf = ({ scope, widgetId }: WidgetRef) => widgetKey(scope, widgetId)

export function widgetOf(tile: Tile): WidgetRef | undefined {
  return tile.kind === 'catalog' ? undefined : tile.widget
}

export function withoutWidget(tile: AppTile): AppTile {
  const { widget: _, ...icon } = tile
  return icon
}

export function tileWithWidget(tiles: Tile[], { scope, widgetId }: WidgetRef): Tile | undefined {
  return tiles.find(tile => tile.kind !== 'catalog' && tile.widget?.scope === scope && tile.widget.widgetId === widgetId)
}

function widgetKeyOf(tile: Tile): string | undefined {
  const widget = widgetOf(tile)
  return widget && keyOf(widget)
}

export function tileIdForApp(appUrl: string): string {
  return `app ${appUrl}`
}

export function tileIdForWidget(key: string): string {
  return `widget ${key}`
}

export function toGridItems({ tiles }: StoredLayout): GridItem[] {
  return tiles.map(({ id, p, r, c, w, h }) => ({ id, p, r, c, w, h }))
}

function isDamaged(items: GridItem[], rows: number): boolean {
  return items.some(item => item.r < 0 || item.c < 0 || item.r + item.h > rows || item.c + item.w > GRID_COLS || items.some(other => other !== item && overlaps(item, other)))
}

export function arrangedTiles(tiles: Map<string, Tile>, items: GridItem[]): Tile[] {
  return commit(items).map(({ id, p, r, c, w, h }) => ({ ...tiles.get(id)!, p, r, c, w, h }))
}

function asIcon(tile: AppTile): AppTile {
  return { ...withoutWidget(tile), ...ICON }
}

function shapesToTry(offered: Shape[], own: Shape): Shape[] {
  return [...offered].sort((a, b) => Number(sameShape(b, own)) - Number(sameShape(a, own)) || area(b) - area(a) || distance(a, own) - distance(b, own))
}

/** A new user's My Apps: the catalog at 4×2 and SwapSpace's icon below it. */
export function defaultLayout(rows: number, swapSpace: { appUrl: string, name: string }): StoredLayout {
  return {
    rows,
    hidden: {},
    tiles: [
      { kind: 'catalog', id: CATALOG, p: 0, r: 0, c: 0, w: 4, h: 2 },
      { kind: 'app', id: tileIdForApp(swapSpace.appUrl), appUrl: swapSpace.appUrl, name: swapSpace.name, p: 0, r: 2, c: 0, w: 1, h: 1 },
    ],
  }
}

/** What My Apps shows while widgets are off, and what an edit made then stores: app tiles as icons, no extra widget tiles. */
export function iconView(layout: StoredLayout): StoredLayout {
  const hidden = { ...layout.hidden }
  const tiles = new Map<string, Tile>()
  for (const tile of layout.tiles) {
    if (tile.kind === 'app' && tile.widget) {
      hidden[tile.appUrl] = keyOf(tile.widget)
      tiles.set(tile.id, asIcon(tile))
    }
    else if (tile.kind !== 'widget') {
      tiles.set(tile.id, tile)
    }
  }
  return { rows: layout.rows, tiles: arrangedTiles(tiles, toGridItems({ ...layout, tiles: [...tiles.values()] })), hidden }
}

/** Brings a stored layout in step with the widget records, and says which records to change. */
export function reconcile({ layout, widgets, held, rows, nameFor, compact }: ReconcileInput): ReconcileResult {
  const tiles = new Map(layout.tiles.map(tile => [tile.id, tile]))
  const hidden = { ...layout.hidden }
  const setShapes: ReconcileResult['setShapes'] = []
  const removeWidgets: ReconcileResult['removeWidgets'] = []
  const placedLegacy: string[] = []
  const stored = toGridItems(layout)
  let items = layout.rows !== rows || isDamaged(stored, rows) ? reflow(stored, rows) : stored

  const itemOf = (id: string) => items.find(item => item.id === id)!
  const appTileOf = (appUrl: string) => [...tiles.values()].find((tile): tile is AppTile => tile.kind === 'app' && tile.appUrl === appUrl)
  const reshape = (id: string, { w, h }: Shape) => {
    items = items.map(item => item.id === id ? { ...item, w, h } : item)
  }
  const drop = (id: string) => {
    items = items.filter(item => item.id !== id)
    tiles.delete(id)
  }
  const toIcon = (tile: AppTile) => {
    tiles.set(tile.id, asIcon(tile))
    reshape(tile.id, ICON)
  }
  const placeAfterLast = (id: string, shape: Shape) => {
    const item = placeNew(items, id, shape, rows, compact)
    items = [...items, item]
    const { p, r, c, w, h } = item
    return { p, r, c, w, h }
  }
  const fitInPlace = (id: string, shapes: Shape[], closeUp: boolean): Shape | undefined => {
    for (const shape of shapes) {
      const out = sizeOut(items, id, shape, rows, closeUp)
      if (out) {
        items = out
        return shape
      }
    }
    return undefined
  }
  const noteShape = (record: WidgetFacts, shape: Shape) => {
    if (!sameShape(shape, record.shape))
      setShapes.push({ key: record.key, shape })
  }

  if (widgets !== 'unknown') {
    const records = new Map(widgets.map(record => [record.key, record]))
    const recordOf = (tile: Tile) => records.get(widgetKeyOf(tile) ?? '')

    for (const tile of [...tiles.values()]) {
      const key = widgetKeyOf(tile)
      if (key === undefined || records.has(key) || held.has(key))
        continue
      if (tile.kind === 'app')
        toIcon(tile)
      else
        drop(tile.id)
    }

    for (const tile of [...tiles.values()]) {
      const record = recordOf(tile)
      if (!record || held.has(record.key))
        continue
      const item = itemOf(tile.id)
      if (sameShape(record.shape, item) && record.offered.some(shape => sameShape(shape, item)))
        continue
      const shape = fitInPlace(tile.id, shapesToTry(record.offered, record.shape), false)
      if (shape) {
        noteShape(record, shape)
      }
      else if (tile.kind === 'app') {
        toIcon(tile)
        removeWidgets.push({ key: record.key, notify: false })
      }
      else {
        drop(tile.id)
        removeWidgets.push({ key: record.key, notify: true })
      }
    }

    const done = new Set([...[...tiles.values()].map(widgetKeyOf), ...removeWidgets.map(({ key }) => key)])
    const waiting = widgets.filter(record => !done.has(record.key) && !held.has(record.key))
    const comingLater = new Set(waiting.map(record => record.key))
    for (const record of waiting) {
      comingLater.delete(record.key)
      const { appUrl } = record
      if (!appTileOf(appUrl)) {
        const id = tileIdForApp(appUrl)
        tiles.set(id, { kind: 'app', id, appUrl, name: nameFor(appUrl), ...placeAfterLast(id, ICON) })
      }
      if (record.legacySize === 'icon') {
        removeWidgets.push({ key: record.key, notify: false })
        continue
      }
      const app = appTileOf(appUrl)!
      const own = record.legacySize ? shapeSize(SHAPES_OF_SIZES[record.legacySize]) : record.shape
      const shapes = shapesToTry(record.offered, own)
      const setAside = hidden[appUrl]
      const restoring = setAside === record.key
      const mayTakeIcon = record.legacySize ? widgets.find(other => other.appUrl === appUrl && other.legacySize)?.key === record.key : record.isDefault
      const takesIcon = restoring || ((setAside === undefined || !comingLater.has(setAside)) && mayTakeIcon)
      const widget = { scope: record.scope, widgetId: record.widgetId }
      const grown = !app.widget && takesIcon ? fitInPlace(app.id, shapes, compact && !restoring) : undefined
      if (grown) {
        tiles.set(app.id, { ...app, widget })
        noteShape(record, grown)
      }
      else {
        const id = tileIdForWidget(record.key)
        const shape = shapes[0] ?? own
        tiles.set(id, { kind: 'widget', id, appUrl, widget, ...placeAfterLast(id, shape) })
        noteShape(record, shape)
      }
      if (record.legacySize)
        placedLegacy.push(record.key)
      if (restoring)
        delete hidden[appUrl]
    }
  }

  if (!tiles.has(CATALOG))
    tiles.set(CATALOG, { kind: 'catalog', id: CATALOG, ...placeAfterLast(CATALOG, NEW_CATALOG) })

  return { layout: { rows, tiles: arrangedTiles(tiles, items), hidden }, setShapes, removeWidgets, placedLegacy }
}

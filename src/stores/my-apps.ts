import type { StorageLikeAsync } from '@vueuse/core'
import type { Ref } from 'vue'
import type { WidgetDefinition, WidgetShape } from '@/lib/mini-app-widgets'
import type { GridItem, ResizeResult, Shape } from '@/lib/my-apps-grid'
import type { AppTile, StoredLayout, Tile, WidgetFacts, WidgetRef } from '@/lib/my-apps-reconcile'
import type { NetworkMode } from '@/lib/network'
import type { WidgetRefusal } from '@/stores/mini-app-widgets'
import { App } from '@capacitor/app'
import { useIntervalFn, useStorageAsync } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import swapSpaceIcon from '@/assets/mini-apps/swapspace.svg'
import { useLogger } from '@/composables/useLogger'
import { useModal } from '@/composables/useModal'
import { useToast } from '@/composables/useToast'
import { i18n } from '@/i18n/i18n-setup'
import { isMiniAppsEnabled, isTestnet } from '@/lib'
import { trackMyAppKept, trackMyAppRemoved } from '@/lib/analytics'
import { requestUserConfirmation } from '@/lib/mini-app-confirmation'
import { accountKey, currentMyAppsKey, installId, readSavedCopy, saveCopy } from '@/lib/mini-app-widget-accounts'
import { shapeOf, shapeSize, widgetKey } from '@/lib/mini-app-widgets'
import { appUrlFor } from '@/lib/my-apps-apps'
import { GRID_COLS, MAX_ROWS, MIN_ROWS, pageCount, placeNew, reflowPage, sizeOut } from '@/lib/my-apps-grid'
import { MY_APPS_TOAST, MY_APPS_TOAST_ANCHOR, MY_APPS_TOAST_MS } from '@/lib/my-apps-pager'
import { arrangedTiles, defaultLayout, ICON, iconView, keyOf, reconcile, tileIdForApp, tileIdForWidget, tileWithWidget, toGridItems, widgetOf, withoutWidget } from '@/lib/my-apps-reconcile'
import { safeHostname, safeOrigin } from '@/lib/url-safety'
import { kv } from '@/stores/app'
import { useLocks } from '@/stores/locks'
import { TICK_MS, useMiniAppWidgets } from '@/stores/mini-app-widgets'
import { stripTrailingSlash, useMiniApps } from '@/stores/mini-apps'

type Layouts = Partial<Record<NetworkMode, StoredLayout>>
interface Snapshot { token: number, layout: StoredLayout, held: string[], sizes: Record<string, WidgetShape>, added?: WidgetRef, removedApp?: string }

const logger = useLogger('MyApps')

const LAYOUT_KEY = 'myAppsLayout'
const RESTORED_KEY = 'myAppsLayoutRestored'
const SAVE_RETRY_MS = 30_000
const FIRST_ROWS = 6
const NETWORKS: NetworkMode[] = ['mainnet', 'testnet']
const SWAP_SPACE = { appUrl: 'https://swapspace.nimpay.app/', name: 'SwapSpace' }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isCount = (value: unknown, least: number): value is number => Number.isInteger(value) && (value as number) >= least
const rowsWithin = (rows: number) => Math.min(MAX_ROWS, Math.max(MIN_ROWS, rows))
const outcome = (undoToken: number | undefined) => undoToken === undefined ? { done: false } : { done: true, undoToken }

function refFrom(raw: unknown): WidgetRef | undefined {
  return isRecord(raw) && typeof raw.scope === 'string' && typeof raw.widgetId === 'string' ? { scope: raw.scope, widgetId: raw.widgetId } : undefined
}

function tileFrom(raw: unknown): Tile | undefined {
  if (!isRecord(raw))
    return undefined
  const { kind, id, appUrl, name, p, r, c, w, h } = raw
  if (!isCount(p, 0) || !isCount(r, 0) || !isCount(c, 0) || !isCount(w, 1) || !isCount(h, 1))
    return undefined
  const box = { p, r, c, w, h }
  const widget = refFrom(raw.widget)
  if (kind === 'catalog' && id === 'catalog')
    return { kind, id, ...box }
  if (kind === 'app' && typeof appUrl === 'string' && id === tileIdForApp(appUrl) && typeof name === 'string' && (raw.widget === undefined || widget))
    return { kind, id, appUrl, name, ...box, ...(widget ? { widget } : {}) }
  if (kind === 'widget' && typeof appUrl === 'string' && widget && id === tileIdForWidget(keyOf(widget)))
    return { kind, id, appUrl, widget, ...box }
  return undefined
}

/** A stored or saved layout, without what reconcile can't take: broken tiles, a second tile with one id or one widget, an extra tile without its app. */
function layoutFrom(raw: unknown): { layout?: StoredLayout, repaired: boolean } {
  if (!isRecord(raw) || !isCount(raw.rows, 1) || !Array.isArray(raw.tiles))
    return { repaired: raw !== undefined }
  const ids = new Set<string>()
  const keys = new Set<string>()
  const tiles: Tile[] = []
  let repaired = false
  for (const item of raw.tiles) {
    let tile = tileFrom(item)
    if (!tile || ids.has(tile.id)) {
      repaired = true
      continue
    }
    const widget = widgetOf(tile)
    if (widget && keys.has(keyOf(widget))) {
      repaired = true
      if (tile.kind !== 'app')
        continue
      tile = withoutWidget(tile)
    }
    if (widget)
      keys.add(keyOf(widget))
    if (tile.kind === 'app' && !tile.widget && tile.w * tile.h !== 1) {
      repaired = true
      tile = { ...tile, ...ICON }
    }
    ids.add(tile.id)
    tiles.push(tile)
  }
  const apps = new Set(tiles.flatMap(tile => tile.kind === 'app' ? [tile.appUrl] : []))
  const kept = tiles.filter(tile => tile.kind !== 'widget' || apps.has(tile.appUrl))
  const hidden = Object.fromEntries(Object.entries(isRecord(raw.hidden) ? raw.hidden : {}).filter(([appUrl, key]) => typeof key === 'string' && apps.has(appUrl))) as Record<string, string>
  repaired ||= kept.length !== tiles.length || !isRecord(raw.hidden) || Object.keys(hidden).length !== Object.keys(raw.hidden).length
  repaired ||= rowsWithin(raw.rows) !== raw.rows
  return { layout: { rows: rowsWithin(raw.rows), tiles: kept, hidden }, repaired }
}

function layoutsFrom(raw: unknown): { layouts: Layouts, repaired: boolean } {
  const layouts: Layouts = {}
  let repaired = !isRecord(raw)
  for (const network of NETWORKS) {
    const read = layoutFrom(isRecord(raw) ? raw[network] : undefined)
    repaired ||= read.repaired
    if (read.layout)
      layouts[network] = read.layout
  }
  return { layouts, repaired }
}

function sameItems(layout: StoredLayout, items: GridItem[]): boolean {
  const ids = new Set(items.map(item => item.id))
  return ids.size === items.length && ids.size === layout.tiles.length && layout.tiles.every(tile => ids.has(tile.id))
}

function arranged(layout: StoredLayout, items: GridItem[], change: (tile: Tile) => Tile = tile => tile): StoredLayout {
  return { ...layout, tiles: arrangedTiles(new Map(layout.tiles.map(tile => [tile.id, change(tile)])), items) }
}

export const useMyApps = defineStore('my-apps', () => {
  const network: NetworkMode = isTestnet ? 'testnet' : 'mainnet'
  const widgets = useMiniAppWidgets()
  const { setToast } = useToast()
  const { closeAllModals } = useModal()
  const locks = useLocks()

  /** Whether My Apps is there: switched on in Settings and, for as long as widgets are Experimental, not paused. Otherwise it has no pages, offers nothing and starts no edit, and its layout stays stored. */
  const enabled = computed(() => widgets.active)
  const ready = ref(false)
  /** The tile just added, kept or asked for by a toast's View: the pager turns to its page, and that page pulses it once shown and clears this. */
  const shownTileId = ref<string>()
  const layoutRead = ref(false)
  const layoutUnreadable = ref(false)
  const restoreFailed = ref(false)
  const canStore = computed(() => layoutRead.value && !layoutUnreadable.value && !restoreFailed.value && !widgets.widgetsUnreadable)
  const canWrite = computed(() => canStore.value && !widgets.restoreFailed)
  let repairedOnRead = false
  const savedAs = ref<{ key: string, install: string }>()
  let saving = Promise.resolve()
  let saveRetry: ReturnType<typeof setTimeout> | undefined
  let savedJson = ''
  const serializer = {
    read(raw: string): Layouts {
      try {
        const read = layoutsFrom(JSON.parse(raw))
        repairedOnRead = read.repaired
        return read.layouts
      }
      catch (error) {
        logger.warn('Could not parse the My Apps layout; starting from the default', error)
        repairedOnRead = true
        return {}
      }
    },
    write: (value: Layouts) => JSON.stringify(value),
  }
  // Not before ready: useStorageAsync writes back the value it reads, before the restore has said whether this session may write.
  const layoutStorage: StorageLikeAsync = { ...kv(), setItem: async (key, value) => ready.value && canWrite.value ? kv().setItem(key, value) : undefined }
  const layouts = useStorageAsync<Layouts>(LAYOUT_KEY, {}, layoutStorage, {
    writeDefaults: false,
    serializer,
    onError(error) {
      layoutUnreadable.value ||= !layoutRead.value
      logger.warn('Could not read or store the My Apps layout', error)
    },
    onReady: whenRead,
  })
  const layoutsJson = computed(() => JSON.stringify(layouts.value))
  let rereading: Promise<void> | undefined

  function readLayoutAgain(): Promise<void> {
    if (!layoutUnreadable.value)
      return Promise.resolve()
    rereading ??= Promise.resolve(kv().getItem(LAYOUT_KEY)).then(async (raw) => {
      layouts.value = raw == null ? {} : serializer.read(raw)
      layoutUnreadable.value = false
      await whenRead()
    }).catch(error => logger.warn('Could not read the My Apps layout again', error)).finally(() => rereading = undefined)
    return rereading
  }

  async function whenRead() {
    layoutRead.value = true
    if (layoutUnreadable.value)
      return
    const account = await restoreForAccount()
    ready.value = true
    settle()
    if (repairedOnRead && canWrite.value)
      void storeLayouts()
    if (account && account.key === currentMyAppsKey()) {
      // As in the widget store: a new default layout is not written over a saved copy that iOS may have failed to read, until it changes.
      const first = layouts.value[network]
      if (account.quiet && first && JSON.stringify(first.tiles) === JSON.stringify(defaultLayout(first.rows, SWAP_SPACE).tiles))
        savedJson = layoutsJson.value
      savedAs.value = { key: account.key, install: account.install }
    }
  }

  watch(canWrite, (writable) => {
    if (writable && ready.value)
      void storeLayouts()
  })

  async function storeLayouts(): Promise<boolean> {
    if (!canStore.value)
      return false
    try {
      await kv().setItem(LAYOUT_KEY, serializer.write(layouts.value))
      return true
    }
    catch (error) {
      logger.warn('Could not store the My Apps layout', error)
      return false
    }
  }

  watch([savedAs, layoutsJson, canWrite], saveForAccount)

  function saveForAccount() {
    const to = savedAs.value
    if (!to || !canWrite.value)
      return
    const json = layoutsJson.value
    saving = saving.then(async () => {
      if (to.key !== currentMyAppsKey() || json === savedJson)
        return
      await saveCopy(to.key, to.install, { layout: JSON.parse(json) })
      savedJson = json
      clearTimeout(saveRetry)
    }).catch((error) => {
      clearTimeout(saveRetry)
      saveRetry = setTimeout(saveForAccount, SAVE_RETRY_MS)
      logger.warn('Could not save the My Apps layout of this account', error)
    })
  }

  async function restoreForAccount(): Promise<{ key: string, install: string, quiet: boolean } | undefined> {
    try {
      const [, install, restoredAt] = await Promise.all([
        accountKey(),
        installId().catch((error) => {
          logger.error('Could not read the install id; the My Apps layout of this account is neither restored nor saved', error)
        }),
        kv().getItem(RESTORED_KEY),
      ])
      const key = currentMyAppsKey()
      if (!install || !key)
        return undefined
      if (restoredAt != null)
        return { key, install, quiet: false }
      const copy = await readSavedCopy(key, install)
      if (key !== currentMyAppsKey())
        return undefined
      const saved = layoutsFrom(isRecord(copy) ? copy.layout : undefined).layouts
      const before = layouts.value
      const quiet = !Object.keys(saved).length && !Object.keys(before).length
      layouts.value = { ...before, ...saved }
      if (!await storeLayouts() || !await Promise.resolve(kv().setItem(RESTORED_KEY, String(Date.now()))).then(() => true, () => false)) {
        layouts.value = before
        restoreFailed.value ||= Object.keys(saved).length > 0
        return undefined
      }
      return { key, install, quiet }
    }
    catch (error) {
      restoreFailed.value = true
      logger.warn('Could not restore the My Apps layout of this account', error)
      return undefined
    }
  }

  const measuredRows = ref<number>()
  const rows = computed(() => measuredRows.value ?? layouts.value[network]?.rows ?? FIRST_ROWS)

  /** Rows that fit the grid's height. */
  function setRows(next: number) {
    if (isCount(next, 1))
      measuredRows.value = rowsWithin(next)
  }

  function catalogName(appUrl: string): string | undefined {
    const target = stripTrailingSlash(appUrl)
    return useMiniApps().popularDApps.find(app => stripTrailingSlash(app.url) === target)?.name
  }

  function nameFor(appUrl: string): string {
    const origin = safeOrigin(appUrl, '')
    return catalogName(appUrl)
      ?? layouts.value[network]?.tiles.find((tile): tile is AppTile => tile.kind === 'app' && tile.appUrl === appUrl)?.name
      ?? useMiniApps().recentlyViewedDApps.find(app => stripTrailingSlash(app.url) === origin)?.name
      ?? safeHostname(appUrl)
  }

  function iconFor(appUrl: string): string {
    return appUrl === SWAP_SPACE.appUrl && catalogName(appUrl) === undefined ? swapSpaceIcon : useMiniApps().iconForUrl(appUrl)
  }

  const tiles = computed<Tile[]>(() => {
    const layout = layouts.value[network]
    const drawn = layout && (widgets.active ? layout : iconView(layout))
    return (drawn?.tiles ?? []).map(tile => tile.kind === 'app' ? { ...tile, name: catalogName(tile.appUrl) ?? tile.name } : tile)
  })
  const pages = computed(() => enabled.value ? pageCount(tiles.value) : 0)
  const appTiles = computed(() => tiles.value.filter((tile): tile is AppTile => tile.kind === 'app').sort((a, b) => a.p - b.p || a.r - b.r || a.c - b.c))
  const keptAppUrls = computed(() => (layouts.value[network]?.tiles ?? []).flatMap(tile => tile.kind === 'app' ? [tile.appUrl] : []))

  const facts = computed<WidgetFacts[]>(() => {
    const seen = new Set<string>()
    const kept = keptAppUrls.value
    return widgets.widgets.flatMap((record) => {
      const key = widgetKey(record.scope, record.widgetId)
      if (seen.has(key))
        return []
      seen.add(key)
      const own = record.appUrl
      return [{
        key,
        scope: record.scope,
        widgetId: record.widgetId,
        appUrl: own === undefined ? appUrlFor(record.scope, kept) : kept.includes(own) ? own : kept.find(url => stripTrailingSlash(url) === stripTrailingSlash(own)) ?? own,
        shape: shapeSize(record.size),
        offered: record.definition.sizes.map(shapeSize),
        isDefault: !!record.isDefault,
        ...(record.legacySize ? { legacySize: record.legacySize } : {}),
      }]
    })
  })
  const recordsKnown = computed(() => widgets.ready && !widgets.widgetsUnreadable && widgets.active && !restoreFailed.value && !widgets.restoreFailed)
  const factOf = (key: string) => facts.value.find(fact => fact.key === key)

  const held = new Set<string>()
  const snapshot = shallowRef<Snapshot>()
  const canUndo = computed(() => !!snapshot.value)
  const undoToken = computed(() => snapshot.value?.token)
  let tokens = 0

  function settle() {
    if (!ready.value)
      return
    const current = layouts.value[network] ?? defaultLayout(rows.value, SWAP_SPACE)
    const known = recordsKnown.value
    const result = reconcile({ layout: current, widgets: known ? facts.value : 'unknown', held, rows: rows.value, nameFor, compact: widgets.active })
    let layout = result.layout
    if (known) {
      const keys = new Set(facts.value.map(fact => fact.key))
      const hidden = Object.fromEntries(Object.entries(layout.hidden).filter(([, key]) => keys.has(key) || held.has(key)))
      if (Object.keys(hidden).length !== Object.keys(layout.hidden).length)
        layout = { ...layout, hidden }
    }
    if (!layouts.value[network] || JSON.stringify(layout) !== JSON.stringify(current))
      store(layout)
    const appsBefore = new Set(current.tiles.flatMap(tile => tile.kind === 'app' ? [tile.appUrl] : []))
    for (const tile of layout.tiles) {
      if (tile.kind === 'app' && !appsBefore.has(tile.appUrl) && facts.value.some(fact => fact.appUrl === tile.appUrl && !fact.legacySize))
        trackMyAppKept(tile.appUrl, 'widget')
    }
    for (const { key, shape } of result.setShapes) {
      const fact = factOf(key)
      const size = shapeOf(shape)
      if (fact && size)
        widgets.setSize(fact.scope, fact.widgetId, size)
    }
    for (const { key, notify } of result.removeWidgets) {
      const fact = factOf(key)
      if (!fact)
        continue
      const widget = widgets.widgetName(fact.scope, fact.widgetId)
      widgets.remove(fact.scope, fact.widgetId)
      if (notify)
        setToast({ message: i18n.t('{widget} was removed', { widget }), subtitle: i18n.t('{app} no longer offers a size that fits here', { app: nameFor(fact.appUrl) }), type: 'warning', position: 'bottom', positionAnchor: MY_APPS_TOAST_ANCHOR })
    }
    if (result.placedLegacy.length)
      widgets.clearLegacySize(result.placedLegacy)
  }

  const catalogUrls = computed(() => useMiniApps().popularDApps.map(app => app.url).join(' '))
  const factsJson = computed(() => JSON.stringify(facts.value))
  watch([factsJson, () => widgets.active, () => widgets.ready, () => widgets.widgetsUnreadable, rows, catalogUrls], settle)

  function store(layout: StoredLayout) {
    layouts.value = { ...layouts.value, [network]: layout }
  }

  /** The stored layout an edit changes. None while My Apps is off. */
  function editable(): StoredLayout | undefined {
    const layout = layouts.value[network]
    if (!enabled.value || !ready.value || !layout)
      return undefined
    return widgets.active ? layout : iconView(layout)
  }

  function takeSnapshot(change: Pick<Snapshot, 'added' | 'removedApp'> = {}): number | undefined {
    const layout = layouts.value[network]
    if (!layout)
      return undefined
    const sizes = Object.fromEntries(widgets.widgets.map(record => [widgetKey(record.scope, record.widgetId), record.size]))
    snapshot.value = { token: ++tokens, layout, held: [...held], sizes, ...change }
    return tokens
  }

  function isKept(url: string): boolean {
    return keptAppUrls.value.includes(appUrlFor(url, keptAppUrls.value))
  }

  function tellWhere(tileId: string, added: boolean) {
    const tile = tiles.value.find(it => it.id === tileId)
    if (tile?.kind !== 'app')
      return
    shownTileId.value = tileId
    const message = added ? i18n.t('Added to My Apps') : i18n.t('{name} is on page {n} of My Apps', { name: tile.name, n: tile.p + 1 })
    void nextTick(() => setToast({
      message,
      duration: MY_APPS_TOAST_MS,
      ...MY_APPS_TOAST,
      action: shownTileId.value === tileId
        ? {
            label: i18n.t('View'),
            run: () => {
              if (!enabled.value || !tiles.value.some(it => it.id === tileId))
                return
              void closeAllModals()
              shownTileId.value = tileId
            },
          }
        : undefined,
    }))
  }

  /** Asks My Apps to show the tile a widget just added landed on. */
  function showWidget(widget: WidgetRef) {
    settle()
    const tile = tileWithWidget(tiles.value, widget)
    if (tile)
      shownTileId.value = tile.id
  }

  /** The tile My Apps is asked to show and its page counted from 0, while My Apps is there and that tile exists. */
  const shown = computed(() => {
    const tile = enabled.value ? tiles.value.find(it => it.id === shownTileId.value) : undefined
    return tile && { page: tile.p, tileId: tile.id }
  })
  watch(() => shownTileId.value !== undefined && !shown.value, gone => gone && (shownTileId.value = undefined))

  /** Puts the app after the last tile, unless it is kept already, and says where its tile is. `page` is where it is, counted from 0. */
  function keep(app: { url: string, name: string }, source: 'keep_toast' | 'catalog_tile' | 'catalog_menu'): { page: number } {
    const appUrl = appUrlFor(app.url, keptAppUrls.value)
    const kept = editable()?.tiles.find(tile => tile.kind === 'app' && tile.appUrl === appUrl)
    if (kept) {
      tellWhere(kept.id, false)
      return { page: kept.p }
    }
    endHold()
    const layout = editable()
    if (!layout)
      return { page: 0 }
    const id = tileIdForApp(appUrl)
    const { p, r, c, w, h } = placeNew(toGridItems(layout), id, ICON, layout.rows, widgets.active)
    store({ ...layout, tiles: [...layout.tiles, { kind: 'app', id, appUrl, name: app.name, p, r, c, w, h }] })
    trackMyAppKept(appUrl, source)
    settle()
    tellWhere(id, true)
    return { page: p }
  }

  const offered = new Set<string>()
  const removed = new Set<string>()

  /** Offers a toast to keep a Mini App that just closed, once per launch and never for one the user removed this launch. Shows nothing while My Apps is off, before it is ready or while the app is in the background. */
  function offerKeep(app: { url: string, name: string }): void {
    if (!isMiniAppsEnabled || !enabled.value || !ready.value || locks.isAppInBackground || isKept(app.url))
      return
    const appUrl = appUrlFor(app.url, [...offered, ...removed])
    if (offered.has(appUrl) || removed.has(appUrl))
      return
    offered.add(appUrl)
    const name = catalogName(app.url) ?? app.name
    void setToast({
      message: i18n.t('Keep {name} close?', { name }),
      duration: MY_APPS_TOAST_MS,
      ...MY_APPS_TOAST,
      action: { label: i18n.t('Add'), run: () => keep({ url: app.url, name }, 'keep_toast') },
    })
  }

  function moved(layout: StoredLayout, id: string, to: { p: number, r: number, c: number }): GridItem[] | null {
    const items = toGridItems(layout)
    const item = items.find(it => it.id === id)
    if (!item || !isCount(to.p, 0) || !isCount(to.r, 0) || !isCount(to.c, 0) || to.p > pageCount(items) || to.r + item.h > layout.rows || to.c + item.w > GRID_COLS)
      return null
    return reflowPage(items, { ...item, ...to }, layout.rows)
  }

  /** Where every tile would go if this one were dropped there; null when they don't fit. */
  function previewMove(id: string, to: { p: number, r: number, c: number }): GridItem[] | null {
    const layout = editable()
    return layout ? moved(layout, id, to) : null
  }

  function moveTile(id: string, to: { p: number, r: number, c: number }): boolean {
    if (!previewMove(id, to))
      return false
    endHold()
    const layout = editable()
    const items = layout && moved(layout, id, to)
    if (!layout || !items)
      return false
    store(arranged(layout, items))
    settle()
    return true
  }

  function toIcon(id: string): number | undefined {
    endHold()
    const layout = editable()
    const tile = layout?.tiles.find(it => it.id === id)
    const items = layout && sizeOut(toGridItems(layout), id, ICON, layout.rows, widgets.active)
    if (!layout || tile?.kind !== 'app' || !tile.widget || !items)
      return undefined
    const token = takeSnapshot()
    held.add(keyOf(tile.widget))
    store(arranged(layout, items, it => it.id === id ? withoutWidget(tile) : it))
    settle()
    return token
  }

  /**
   * Applies a drag of a tile's handle. An app tile's widget shrunk below 2 wide becomes its icon, with Undo: the token returned is that Undo's.
   * Growing an icon is not done here.
   */
  function resizeTile(id: string, result: ResizeResult): number | undefined {
    const layout = editable()
    const tile = layout?.tiles.find(it => it.id === id)
    if (!layout || !tile || result.item.id !== id || !sameItems(layout, result.items))
      return undefined
    if (tile.kind === 'app' && tile.widget && result.item.w < 2)
      return toIcon(id)
    if (tile.kind === 'app' && !tile.widget)
      return undefined
    endHold()
    const now = editable()
    if (!now || !sameItems(now, result.items))
      return undefined
    store(arranged(now, result.items))
    const size = shapeOf(result.item)
    if (tile.kind !== 'catalog' && tile.widget && size)
      widgets.setSize(tile.widget.scope, tile.widget.widgetId, size)
    settle()
    return undefined
  }

  /**
   * A choice in the Widgets sheet: a shape for the tile's widget or the catalog, an icon (no `widget`), or a widget at a shape for an app tile that shows none; other widgets go through `addWidgetTile`.
   * Async, as a widget that asks for addresses asks the user first. Not `done` when nothing changed; `undoToken` is the change's Undo.
   */
  async function setTileShape(id: string, { widget, shape }: { widget?: WidgetRef, shape: Shape }): Promise<{ done: boolean, undoToken?: number }> {
    const layout = editable()
    const tile = layout?.tiles.find(it => it.id === id)
    if (!layout || !tile)
      return { done: false }
    if (tile.kind === 'catalog')
      return outcome(tile.w === shape.w && tile.h === shape.h ? undefined : reshape(id, shape))
    if (!widget)
      return outcome(tile.kind === 'app' && tile.widget ? toIcon(id) : undefined)
    const shown = widgetOf(tile)
    const key = keyOf(widget)
    if (shown)
      return keyOf(shown) === key ? outcome(reshape(id, shape)) : { done: false }
    const size = shapeOf(shape)
    const record = widgets.widgets.find(it => it.scope === widget.scope && it.widgetId === widget.widgetId)
    let now: StoredLayout | undefined
    let items: GridItem[] | null | undefined
    let token: number | undefined
    if (record && held.has(key)) {
      if (!size || !record.definition.sizes.includes(size) || factOf(key)?.appUrl !== tile.appUrl || !sizeOut(toGridItems(layout), id, shape, layout.rows, widgets.active))
        return { done: false }
      held.delete(key)
      endHold()
      now = editable()
      const target = now?.tiles.find(it => it.id === id)
      items = now && sizeOut(toGridItems(now), id, shape, now.rows, widgets.active)
      if (!now || target?.kind !== 'app' || target.widget || !items)
        return { done: false }
      token = takeSnapshot({ added: widget })
      widgets.setSize(widget.scope, widget.widgetId, size)
    }
    else {
      const file = widgets.widgetFiles.get(widget.scope)
      const definition = file?.widgets.find(it => it.id === widget.widgetId)
      if (!file || !definition || !size || !definition.sizes.includes(size) || record || !sizeOut(toGridItems(layout), id, shape, layout.rows, widgets.active) || widgets.addRefusal(widget.scope))
        return { done: false }
      if (definition.permissions?.length && !await requestUserConfirmation({ url: widget.scope, type: 'widget', ...widgets.consentFor(widget.scope, definition) }))
        return { done: false }
      endHold()
      now = editable()
      const target = now?.tiles.find(it => it.id === id)
      items = now && sizeOut(toGridItems(now), id, shape, now.rows, widgets.active)
      if (!now || target?.kind !== 'app' || target.widget || !items || factOf(key))
        return { done: false }
      token = takeSnapshot({ added: widget })
      if (widgets.add(widget.scope, definition, definition.permissions ?? [], 'widgets_sheet', { appUrl: tile.appUrl, isDefault: file.widgets[0]?.id === widget.widgetId, shape: size })) {
        snapshot.value = undefined
        return { done: false }
      }
    }
    store(arranged(now, items, it => it.id === id && it.kind === 'app' ? { ...it, widget } : it))
    settle()
    return outcome(token)
  }

  function reshape(id: string, shape: Shape): number | undefined {
    const tile = editable()?.tiles.find(it => it.id === id)
    const shown = tile && widgetOf(tile)
    const size = shapeOf(shape)
    if (shown && (!size || !widgets.widgets.some(record => record.scope === shown.scope && record.widgetId === shown.widgetId && record.definition.sizes.includes(size))))
      return undefined
    endHold()
    const layout = editable()
    const items = layout && sizeOut(toGridItems(layout), id, shape, layout.rows, widgets.active)
    if (!layout || !items)
      return undefined
    const token = takeSnapshot()
    store(arranged(layout, items))
    if (shown && size)
      widgets.setSize(shown.scope, shown.widgetId, size)
    settle()
    return token
  }

  /** Adds a widget of a kept app from the Widgets sheet as its own card; reconcile puts it after the last tile. A widget that asks for addresses asks the user first. One removed a moment ago is added fresh, which ends that removal's Undo. */
  async function addWidgetTile(appUrl: string, scope: string, definition: WidgetDefinition, shape?: Shape): Promise<{ added: boolean, refusal?: WidgetRefusal }> {
    if (widgets.isOnHome(scope, definition.id) && !held.has(widgetKey(scope, definition.id)))
      return { added: false }
    const refusal = widgets.addRefusal(scope)
    if (refusal)
      return { added: false, refusal }
    if (definition.permissions?.length && !await requestUserConfirmation({ url: scope, type: 'widget', ...widgets.consentFor(scope, definition) }))
      return { added: false }
    if (held.has(widgetKey(scope, definition.id)))
      endHold()
    if (widgets.isOnHome(scope, definition.id))
      return { added: false }
    const lateRefusal = widgets.add(scope, definition, definition.permissions ?? [], 'widgets_sheet', { appUrl, isDefault: false, shape: shape && shapeOf(shape) })
    if (lateRefusal)
      return { added: false, refusal: lateRefusal }
    showWidget({ scope, widgetId: definition.id })
    return { added: true }
  }

  /**
   * An app tile goes with all its widgets, an extra tile with its widget. The widgets are removed once Undo is no longer offered.
   * Returns that Undo's token; undefined when nothing was removed.
   */
  function removeTile(id: string): number | undefined {
    const tile = editable()?.tiles.find(it => it.id === id)
    if (!tile || tile.kind === 'catalog')
      return undefined
    endHold()
    const layout = editable()
    if (!layout || !layout.tiles.some(it => it.id === id))
      return undefined
    const token = takeSnapshot(tile.kind === 'app' ? { removedApp: tile.appUrl } : {})
    if (tile.kind === 'app') {
      const keys = [...facts.value.filter(fact => fact.appUrl === tile.appUrl).map(fact => fact.key), ...layout.tiles.flatMap(it => it.kind !== 'catalog' && it.appUrl === tile.appUrl && it.widget ? [keyOf(it.widget)] : [])]
      keys.forEach(key => held.add(key))
      const { [tile.appUrl]: _, ...hidden } = layout.hidden
      store({ ...layout, hidden, tiles: layout.tiles.filter(it => it.kind === 'catalog' || it.appUrl !== tile.appUrl) })
      removed.add(tile.appUrl)
    }
    else {
      held.add(keyOf(tile.widget))
      store({ ...layout, tiles: layout.tiles.filter(it => it.id !== id) })
    }
    settle()
    return token
  }

  /** Puts back the layout, widget sizes and held widgets from before the change `token` names, while Undo is still offered for it. */
  function undo(token: number) {
    const last = snapshot.value
    if (!last || last.token !== token)
      return
    snapshot.value = undefined
    if (last.added)
      widgets.remove(last.added.scope, last.added.widgetId)
    held.clear()
    last.held.forEach(key => held.add(key))
    for (const record of widgets.widgets) {
      const size = last.sizes[widgetKey(record.scope, record.widgetId)]
      if (size && size !== record.size)
        widgets.setSize(record.scope, record.widgetId, size)
    }
    store(last.layout)
    settle()
  }

  /** Removes the widgets the change `token` names held, for good, when its Undo is no longer offered. Does nothing once another change or Undo has ended it. */
  function flushHeld(token: number) {
    if (snapshot.value && snapshot.value.token === token)
      endHold()
  }

  function endHold() {
    const removedApp = snapshot.value?.removedApp
    snapshot.value = undefined
    if (removedApp)
      trackMyAppRemoved(removedApp)
    if (!held.size)
      return
    for (const key of [...held]) {
      const fact = factOf(key)
      if (!fact || widgets.remove(fact.scope, fact.widgetId) !== 'unreadable')
        held.delete(key)
    }
    settle()
  }
  App.addListener('pause', endHold).catch(error => logger.warn('Could not listen to the app pausing', error))

  watch(currentMyAppsKey, (key, before) => {
    // The setup flow can unlock another wallet without a reload: it starts from its own layout.
    if (before !== undefined && key !== before) {
      savedAs.value = undefined
      shownTileId.value = undefined
      held.clear()
      offered.clear()
      removed.clear()
      endHold()
      layouts.value = { [network]: defaultLayout(rows.value, SWAP_SPACE) }
      settle()
    }
  })

  /** Reads the widgets, and a layout that could not be read, again each time `isShown` turns true, and ticks the widgets while `isShown` and `showsWidget` both hold. Stops with the caller's scope. */
  function startTicking(isShown: Ref<boolean>, showsWidget: Ref<boolean>) {
    const isActive = computed(() => widgets.active && isShown.value && showsWidget.value)
    watch(isShown, (shown) => {
      if (!shown)
        return
      void widgets.readAgain()
      void readLayoutAgain()
    })
    watch(isActive, (on) => {
      if (on)
        void widgets.tick()
    }, { immediate: true })
    useIntervalFn(() => {
      if (isActive.value)
        void widgets.tick()
    }, TICK_MS)
  }

  /** Checks every widget on its tiles now, as a pull to refresh asks. Reaches nothing while widgets are off or no tile shows one. */
  function refreshWidgets(): Promise<void> {
    return widgets.active && tiles.value.some(tile => tile.kind !== 'catalog' && tile.widget) ? widgets.tick({ force: true }) : Promise.resolve()
  }

  return {
    enabled,
    ready,
    rows,
    measuredRows,
    setRows,
    tiles,
    pages,
    appTiles,
    nameFor,
    iconFor,
    isKept,
    keep,
    offerKeep,
    shownTileId,
    shown,
    showWidget,
    moveTile,
    previewMove,
    resizeTile,
    setTileShape,
    addWidgetTile,
    removeTile,
    undo,
    canUndo,
    undoToken,
    flushHeld,
    startTicking,
    refreshWidgets,
  }
})

import type { Listing } from './mini-app-catalog'
import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { Preferences } from '@capacitor/preferences'
import { useEventListener, useIntervalFn } from '@vueuse/core'
import { defineStore } from 'pinia'
import * as v from 'valibot'
import { computed, onScopeDispose, ref, shallowRef, watchEffect } from 'vue'
import { i18n, withoutContext } from '@/i18n/i18n-setup'
import { isTestnet } from '@/lib'
import { trackMyAppsMetric } from '@/lib/analytics'
import { sha256Hex } from '@/lib/crypto'
import { getDeviceIdentifier } from '@/lib/device-identifier'
import { kv } from './app'
import { useFeatureFlags } from './feature-flags'
import { competitionCycleNumber, useMiniAppCatalog } from './mini-app-catalog'

export const groups = ['Pay', 'Save', 'Earn', 'Other apps'] as const
export type Group = typeof groups[number]

export function groupFor(app: Listing): Group {
  if (app.category === 'Games')
    return 'Other apps'
  if (app.id === 'nimiq/swapspace')
    return 'Save'
  const theme = app.submissions[0]?.category
  if (theme === 'Pay' || theme === 'Save' || theme === 'Earn')
    return theme
  if (app.category === 'Shopping & deals')
    return 'Pay'
  return app.category === 'Earning' ? 'Earn' : 'Other apps'
}

const API = 'https://stats.nimpay.app/v1/mini-apps/'
const DAY = 86_400_000
const WEEK = 7 * DAY
const KEY = 'myAppsV1'
const STATS_KEY = 'myAppsStatsV1'
const DEFAULT_APP = 'nimiq/swapspace'
export const dimensions = { icon: [1, 1], compact: [2, 1], strip: [3, 1], banner: [4, 1], featured: [2, 2], panel: [3, 2], large: [4, 2], portrait: [2, 3], board: [3, 3], showcase: [4, 3], tall: [2, 4], poster: [3, 4], expanded: [4, 4] } as const
export type TileSize = keyof typeof dimensions
export const CATALOG = 'catalog'
export const COLUMNS = 4
export const ROWS = 6
export type Source = 'my_apps' | 'catalog_tile' | 'hero' | 'rail' | 'search' | 'see_all' | 'detail' | 'recent' | 'keep_close'
export type MyAppsEntryPoint = 'swipe' | 'footer' | 'catalog'
export type MyAppsMetric
  = | { event: 'open' | 'add' | 'remove', appId: string, source: Source }
    | { event: 'search', hasResults: boolean }
    | { event: 'impression' | 'tap', appId: string, railId: 'hero' | 'trending' | 'play_earn' | 'new', position: number }
    | { event: 'try', appId: string, step: 'opened' | 'shown' | 'saved' | 'dismissed' }
    | { event: 'catalog_view', tab: string }
    | { event: 'first_session_end', added: boolean, firstAddSource?: Source }

interface Shortcut {
  id: string
  breakBefore?: boolean
  savedAt?: number
  refreshedAt?: number
  scope?: string
  size?: TileSize
}
interface Change {
  appId: string
  action: 'save' | 'remove' | 'refresh'
  changedAt: number
  rejected?: boolean
  scope?: string
}
export interface Entry {
  id: string
  app?: Listing
  size: TileSize
  page: number
  column: number
  row: number
  columns: number
  rows: number
}
interface Library {
  shortcuts: Shortcut[]
  size: TileSize
  pending: Change[]
  lastChanged?: number
  firstSessionDone?: boolean
  firstAddSource?: Source
  defaults?: string[]
}

const id = v.pipe(v.string(), v.maxLength(128), v.regex(/^(?:nimiq|evm|competition\/cycle[1-9]\d*)\/[a-z0-9-]+$/))
const count = v.optional(v.pipe(v.number(), v.integer(), v.minValue(10), v.multipleOf(10)))
const schema = v.object({
  version: v.literal(1),
  generatedAt: v.pipe(v.string(), v.isoTimestamp()),
  apps: v.array(v.object({ id, scope: id, activeSaves: count, uniqueOpens7d: count, opens7d: count })),
})
type Stats = v.InferOutput<typeof schema>['apps'][number]
export function parseSnapshot(data: unknown, now: number) {
  const result = v.safeParse(schema, data)
  if (!result.success)
    return
  const generated = Date.parse(result.output.generatedAt)
  const apps = new Map(result.output.apps.map(app => [app.id, app]))
  if (!Number.isFinite(generated) || generated > now + 600_000 || generated + 2 * DAY <= now
    || apps.size !== result.output.apps.length || new Set(result.output.apps.map(app => app.scope)).size !== apps.size) {
    return
  }
  return { apps, expires: generated + 2 * DAY }
}

function layout(shortcuts: Shortcut[], size: TileSize, apps: Map<string, Listing>) {
  const pages: Entry[][] = []
  const adds: (Pick<Entry, 'column' | 'row'> | undefined)[] = []
  let taken: boolean[] = []
  let cursor = 0
  const place = (columns: number, rows: number) => {
    for (let cell = cursor; cell < COLUMNS * ROWS; cell++) {
      const column = cell % COLUMNS
      const row = Math.floor(cell / COLUMNS)
      const cells = Array.from({ length: columns * rows }, (_, index) => (row + Math.floor(index / columns)) * COLUMNS + column + index % columns)
      if (column + columns > COLUMNS || row + rows > ROWS || cells.some(index => taken[index]))
        continue
      cells.forEach(index => taken[index] = true)
      cursor = cell + columns
      return { column, row }
    }
  }
  const nextPage = () => {
    if (pages.length)
      adds.push(place(1, 1))
    pages.push([])
    taken = []
    cursor = 0
  }
  nextPage()
  for (const shortcut of shortcuts) {
    const app = apps.get(shortcut.id)
    if (!app && shortcut.id !== CATALOG)
      continue
    const tileSize = app ? shortcut.size ?? 'icon' : size
    const [columns, rows] = dimensions[tileSize]
    if (shortcut.breakBefore && pages.at(-1)!.length)
      nextPage()
    let spot = place(columns, rows)
    if (!spot) {
      nextPage()
      spot = place(columns, rows)!
    }
    pages.at(-1)!.push({ id: shortcut.id, app, size: tileSize, page: pages.length - 1, ...spot, columns, rows })
  }
  const last = place(1, 1)
  if (!last)
    nextPage()
  adds.push(last ?? place(1, 1))
  return { pages, adds }
}

export const useMyApps = defineStore('my-apps', () => {
  const catalog = useMiniAppCatalog()
  const groupLabels = computed(() => ({
    'Pay': i18n.t('Pay'),
    'Save': withoutContext(i18n.t('Save (Mini App category)')),
    'Earn': i18n.t('Earn'),
    'Other apps': i18n.t('Other apps'),
  }))
  const tabLabels = computed(() => ({ ...groupLabels.value, 'Other apps': i18n.t('Other') }))
  const library = ref<Library>({ shortcuts: [{ id: CATALOG }, { id: DEFAULT_APP }], size: 'large', pending: [], defaults: [DEFAULT_APP] })
  const ready = ref(false)
  const page = ref(0)
  const arrival = shallowRef<{ id: string }>()
  const storageError = ref(false)
  const storage = kv()
  const snapshot = shallowRef<ReturnType<typeof parseSnapshot>>()
  const stats = computed(() => snapshot.value?.apps ?? new Map<string, Stats>())
  const listings = computed(() => new Map(catalog.listings.map(app => [app.id, app])))
  const money = computed(() => [...listings.value.values()].filter(item => groupFor(item) !== 'Other apps'))
  function topOpened(items: Listing[], limit = 10) {
    return items.filter(item => stats.value.get(item.id)?.uniqueOpens7d || stats.value.get(item.id)?.activeSaves)
      .sort((a, b) => (stats.value.get(b.id)!.uniqueOpens7d ?? 0) - (stats.value.get(a.id)!.uniqueOpens7d ?? 0)
        || (stats.value.get(b.id)!.activeSaves ?? 0) - (stats.value.get(a.id)!.activeSaves ?? 0)
        || a.name.localeCompare(b.name))
      .slice(0, limit)
  }
  const winners = computed(() => [...listings.value.values()]
    .flatMap(app => app.submissions.filter(submission => submission.award).map(submission => ({ app, cycle: competitionCycleNumber(submission.cycle) })))
    .sort((a, b) => b.cycle - a.cycle)
    .map(({ app }) => app))
  const featured = computed(() => money.value.filter(app => app.featured))
  const opened = computed(() => topOpened(money.value))
  const trending = computed(() => opened.value.length ? opened.value : [...new Set([...featured.value, ...winners.value.filter(app => money.value.includes(app))])].slice(0, 10))
  const grid = computed(() => layout(library.value.shortcuts, library.value.size, listings.value))
  const pages = computed(() => grid.value.pages)
  const entries = computed(() => pages.value.flat())
  function pageOf(id: string) {
    return (entries.value.find(entry => entry.id === id)?.page ?? -1) + 1
  }
  function kind(app: Listing) {
    return [groupLabels.value[groupFor(app)], app.category].filter(Boolean).join(' · ')
  }
  const saved = computed(() => entries.value.flatMap(entry => entry.app ?? []))
  const picks = computed(() => [...new Set([
    ...featured.value,
    ...opened.value,
    ...winners.value,
  ])])
  const unsaved = computed(() => picks.value.filter(app => !saved.value.includes(app)))
  const promos = computed(() => unsaved.value.slice(0, 4))
  const popular = computed(() => [...unsaved.value.slice(4), ...promos.value].slice(0, dimensions[library.value.size][0] === 4 ? 4 : 3))
  const preloaded = new Set<string>()
  watchEffect(() => {
    for (const url of [...promos.value.map(artwork), ...[...promos.value, ...popular.value, ...saved.value].map(app => app.logo)]) {
      if (!url || preloaded.has(url))
        continue
      preloaded.add(url)
      const image = new Image()
      image.referrerPolicy = 'no-referrer'
      image.src = url
    }
  })
  let writes = Promise.resolve()
  let disposed = false
  let reporting = false
  let sending = false
  let loading = false
  let etag = ''
  let retryDelay = 10000
  let retry: ReturnType<typeof setTimeout> | undefined
  let expiry: ReturnType<typeof setTimeout> | undefined

  function persist() {
    const data = JSON.stringify(library.value)
    writes = writes.then(async () => {
      try {
        await storage.setItem(KEY, data)
        storageError.value = false
      }
      catch {
        storageError.value = true
      }
    })
    return writes
  }

  async function post(path: 'metrics' | 'saves', body: object) {
    return fetch(API + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
      credentials: 'omit',
      redirect: 'error',
    })
  }

  async function scopedId(scope: string) {
    const identifier = await getDeviceIdentifier()
    if (!identifier)
      throw new Error('Missing device identifier')
    return sha256Hex(`mini-app-stats:${identifier}:${scope}`)
  }

  async function flush() {
    if (!reporting || sending || !ready.value || disposed || storageError.value)
      return
    sending = true
    let sent = false
    try {
      const now = Date.now()
      const state = library.value
      const count = state.pending.length
      state.pending = state.pending.filter(change => change.changedAt > now - WEEK)
      let changed = state.pending.length !== count
      for (const item of state.shortcuts) {
        if (!item.savedAt || !listings.value.has(item.id) || state.pending.some(change => change.appId === item.id))
          continue
        if (!item.refreshedAt || now - item.refreshedAt >= WEEK) {
          state.pending.push({ appId: item.id, action: 'refresh', changedAt: Math.max(now, (state.lastChanged ?? 0) + 1) })
          changed = true
        }
      }
      if (!state.pending.length)
        return
      for (const change of state.pending) {
        if (change.rejected && change.changedAt > now) {
          change.changedAt = Math.max(now, (state.lastChanged ?? 0) + 1)
          delete change.rejected
          changed = true
        }
      }
      if (changed)
        await persist()
      sent = true
      for (const change of [...state.pending]) {
        const scope = stats.value.get(change.appId)?.scope ?? change.scope
        if (!scope || !state.pending.includes(change) || disposed || storageError.value)
          continue
        const { appId, action, changedAt } = change
        const response = await post('saves', { appId, action, changedAt, statsId: await scopedId(scope) })
        if (response.status === 204)
          state.lastChanged = Math.max(state.lastChanged ?? 0, changedAt)
        if (!state.pending.includes(change))
          continue
        if (response.status === 400) {
          change.rejected = true
          continue
        }
        if (response.status === 422) {
          if (retryDelay === 10000)
            void refresh()
          continue
        }
        if (response.status === 429 || response.status >= 500)
          break
        const item = state.shortcuts.find(entry => entry.id === appId)
        if (item && response.status === 204 && action !== 'remove') {
          item.refreshedAt = changedAt
          item.scope = scope
        }
        state.pending = state.pending.filter(entry => entry !== change)
      }
    }
    catch {}
    finally {
      if (sent)
        await persist()
      sending = false
      clearTimeout(retry)
      retry = undefined
      if (!disposed && library.value.pending.length) {
        retry = setTimeout(flush, retryDelay)
        retryDelay = Math.min(retryDelay * 2, 3600_000)
      }
      else {
        retryDelay = 10000
      }
    }
  }

  function applySnapshot(next: NonNullable<ReturnType<typeof parseSnapshot>>) {
    snapshot.value = next
    clearTimeout(expiry)
    expiry = setTimeout(() => {
      snapshot.value = undefined
    }, next.expires - Date.now())
  }

  const cachedStats = Preferences.get({ key: STATS_KEY }).then(({ value }) => {
    const cached = value && JSON.parse(value)
    const next = cached && parseSnapshot(cached.data, Date.now())
    if (next && !snapshot.value && !disposed) {
      applySnapshot(next)
      etag = typeof cached.etag === 'string' ? cached.etag : ''
    }
  }).catch(() => {})

  async function refresh() {
    if (loading || disposed)
      return
    loading = true
    try {
      await cachedStats
      const response = await fetch(`${API}stats.json`, {
        headers: etag && snapshot.value ? { 'If-None-Match': etag } : {},
        signal: AbortSignal.timeout(10000),
        credentials: 'omit',
        redirect: 'error',
      })
      if (response.status !== 200)
        return
      const data = await response.json()
      const next = parseSnapshot(data, Date.now())
      if (!next || disposed)
        return
      applySnapshot(next)
      etag = response.headers.get('etag') ?? ''
      void Preferences.set({ key: STATS_KEY, value: JSON.stringify({ etag, data }) }).catch(() => {})
    }
    catch {}
    finally {
      loading = false
      if (!retry)
        void flush()
    }
  }

  function metric(event: MyAppsMetric) {
    trackMyAppsMetric(event)
    if (!reporting)
      return
    const scope = 'appId' in event ? stats.value.get(event.appId)?.scope : undefined
    if ('appId' in event && !scope)
      return
    const send = async () => {
      const data = { ...event, eventId: crypto.randomUUID(), day: new Date().toISOString().slice(0, 10) }
      const statsId = event.event === 'open' && scope ? await scopedId(scope) : undefined
      await post('metrics', { ...data, statsId })
    }
    void send().catch(() => {})
  }

  function vote(appId: string, action: 'save' | 'remove', source: Source, scope?: string) {
    const state = library.value
    const previous = state.pending.find(entry => entry.appId === appId)
    const changedAt = Math.max(Date.now(), (state.lastChanged ?? 0) + 1, previous && !previous.rejected ? previous.changedAt + 1 : 0)
    if (reporting) {
      state.pending = state.pending.filter(item => item.appId !== appId)
      state.pending.push({ appId, changedAt, action, scope: scope ?? previous?.scope ?? stats.value.get(appId)?.scope })
    }
    metric({ event: action === 'remove' ? 'remove' : 'add', appId, source })
    return changedAt
  }

  function insert(shortcut: Shortcut) {
    const items = library.value.shortcuts
    const current = pages.value.map(page => page.map(entry => entry.id).join())
    const index = pages.value.map(page => items.findIndex(item => item.id === page.at(-1)?.id) + 1).find((at, page) => {
      const next = layout([...items.slice(0, at), shortcut, ...items.slice(at)], library.value.size, listings.value).pages
      return next.length === current.length && next[page].some(entry => entry.id === shortcut.id)
        && next.every((entries, i) => entries.filter(entry => entry.id !== shortcut.id).map(entry => entry.id).join() === current[i])
    })
    items.splice(index ?? items.length, 0, shortcut)
  }

  function toggle(appId: string, source: Source) {
    if (!ready.value || !listings.value.has(appId))
      return
    const state = library.value
    const index = state.shortcuts.findIndex(item => item.id === appId)
    const removed = index < 0 ? undefined : state.shortcuts.splice(index, 1)[0]
    if (removed?.breakBefore && state.shortcuts[index])
      state.shortcuts[index].breakBefore = true
    if (removed?.savedAt)
      vote(appId, 'remove', source, removed.scope)
    if (!removed) {
      insert({ id: appId, savedAt: vote(appId, 'save', source) })
      arrival.value = { id: appId }
      if (!state.firstSessionDone)
        state.firstAddSource ??= source
    }
    void persist().then(flush)
  }

  function move(appId: string, targetId?: string, newPage = false) {
    const items = library.value.shortcuts
    const from = items.findIndex(item => item.id === appId)
    const to = targetId ? items.findIndex(item => item.id === targetId) : newPage ? items.length : 0
    if (from < 0 || to < 0 || (targetId && from === to))
      return
    const [item] = items.splice(from, 1)
    if (item.breakBefore && items[from])
      items[from].breakBefore = true
    const index = newPage && from < to ? to - 1 : to
    item.breakBefore = newPage || (!!targetId && from > to && items[index]?.breakBefore)
    if (item.breakBefore && items[index])
      items[index].breakBefore = false
    items.splice(index, 0, item)
  }

  function moveNear(appId: string, column: number, row: number) {
    const start = entries.value.find(entry => entry.id === appId)
    if (!start)
      return
    const before = library.value.shortcuts
    const pageStart = start.page ? pages.value[start.page][0].id : undefined
    const distance = () => {
      const entry = entries.value.find(item => item.id === appId)
      return entry?.page === start.page ? Math.hypot(entry.column - column, entry.row - row) : Infinity
    }
    const current = distance()
    let best = { order: before, distance: current }
    for (const target of pages.value[start.page]) {
      library.value.shortcuts = before.map(item => item.id === pageStart ? { ...item, breakBefore: true } : { ...item })
      move(appId, target.id)
      const next = distance()
      if (next < current && next <= best.distance)
        best = { order: library.value.shortcuts, distance: next }
    }
    library.value.shortcuts = best.order
  }

  function shift(appId: string, step: number) {
    const from = entries.value.find(entry => entry.id === appId)?.page
    const target = from === undefined ? undefined : pages.value[from + step]
    if (from === undefined || from + step < 0 || (!target && pages.value[from].length <= 1))
      return
    const before = library.value.shortcuts
    library.value.shortcuts = before.map(item => ({ ...item }))
    const neighbour = target?.at(step < 0 ? -1 : 0)?.id
    move(appId, neighbour, step > 0)
    const pageIndex = (id?: string) => entries.value.find(entry => entry.id === id)?.page
    if (neighbour && step < 0 && pageIndex(neighbour) !== from + step) {
      const order = library.value.shortcuts
      library.value.shortcuts = order.map(item => ({ ...item }))
      move(neighbour, appId)
      if (pageIndex(appId) !== from + step)
        library.value.shortcuts = order
    }
    const landed = pageIndex(appId)
    if (landed === undefined || (target?.length ? pageIndex(target[0].id) !== landed : landed === from)) {
      library.value.shortcuts = before
      return
    }
    return landed
  }

  function show(target: number, entry: MyAppsEntryPoint) {
    if (target && !page.value) {
      trackMyAppsMetric({
        event: 'viewed',
        entry,
        appCount: saved.value.length,
        pageCount: pages.value.filter(page => page.length).length,
        bigCount: entries.value.filter(({ app, size }) => app && size !== 'icon').length,
        catalogSize: library.value.size,
      })
    }
    page.value = target
  }

  function arrangement() {
    return library.value.shortcuts.map(item => ({ ...item }))
  }

  function restore(order: Shortcut[]) {
    if (!ready.value)
      return
    const rest = new Map(library.value.shortcuts.map(item => [item.id, item]))
    for (const item of order) {
      if (rest.has(item.id) || !listings.value.has(item.id))
        continue
      rest.set(item.id, item)
      if (item.savedAt)
        vote(item.id, 'save', 'my_apps', item.scope)
    }
    const known = order.flatMap(({ id, breakBefore }) => {
      const item = rest.get(id)
      if (!item)
        return []
      rest.delete(id)
      return [{ ...item, breakBefore }]
    })
    library.value.shortcuts = [...known, ...rest.values()]
    void persist().then(flush)
  }

  function pinnedPages() {
    const starts = new Set(pages.value.slice(1).map(page => page[0]?.id))
    return library.value.shortcuts.map(item => starts.has(item.id) ? { ...item, breakBefore: true } : item)
  }

  function pageWith(result: Entry[][], id: string) {
    return result.find(page => page.some(entry => entry.id === id))?.map(entry => entry.id).join()
  }

  function resized(size: TileSize, id: string) {
    const shortcuts = pinnedPages().map(item => item.id === id && id !== CATALOG ? { ...item, size } : item)
    return { shortcuts, size: id === CATALOG ? size : library.value.size }
  }

  function fits(size: TileSize, id = CATALOG) {
    const next = resized(size, id)
    return pageWith(layout(next.shortcuts, next.size, listings.value).pages, id) === pageWith(pages.value, id)
  }

  function resize(size: TileSize, id = CATALOG) {
    if (size === entries.value.find(entry => entry.id === id)?.size || !fits(size, id))
      return
    Object.assign(library.value, resized(size, id))
    void persist()
  }

  function endSession() {
    if (!ready.value || library.value.firstSessionDone)
      return
    const firstAddSource = library.value.firstAddSource
    metric({ event: 'first_session_end', firstAddSource, added: !!firstAddSource })
    library.value.firstSessionDone = true
    void persist()
  }

  async function load() {
    try {
      const reportable = import.meta.env.PROD && !isTestnet && Capacitor.DEBUG === false
      const [raw, info] = await Promise.all([storage.getItem(KEY), reportable ? App.getInfo().catch(() => undefined) : undefined])
      if (raw)
        library.value = JSON.parse(raw)
      if (!library.value.shortcuts.some(item => item.id === CATALOG))
        library.value.shortcuts.unshift({ id: CATALOG })
      if (!(library.value.size in dimensions))
        library.value.size = 'large'
      for (const item of library.value.shortcuts) {
        if (item.size && !(item.size in dimensions))
          delete item.size
      }
      library.value.defaults ??= [DEFAULT_APP]
      reporting = reportable && info?.id === 'com.nimiq.pay'
      ready.value = true
      storageError.value = false
    }
    catch {
      storageError.value = true
      return
    }
    void flush()
  }

  function retryStorage() {
    if (ready.value)
      void persist().then(flush)
    else
      void load()
  }

  const flags = useFeatureFlags()
  watchEffect(() => {
    if (!ready.value)
      return
    const offered = library.value.defaults ?? []
    const added = [...new Set(flags.myAppsDefaults)].filter(app => v.is(id, app) && !offered.includes(app))
    if (!added.length)
      return
    added.filter(app => !library.value.shortcuts.some(item => item.id === app)).forEach(app => insert({ id: app }))
    library.value.defaults = [...offered, ...added]
    void persist()
  })

  void load()
  void refresh()
  onScopeDispose(() => {
    disposed = true
    clearTimeout(retry)
    clearTimeout(expiry)
  })
  useIntervalFn(refresh, 3600_000)
  useEventListener(window, 'online', () => {
    void refresh()
    void flush()
  })

  return { groupLabels, tabLabels, money, opened, trending, topOpened, page, arrival, pages, entries, pageOf, kind, adds: computed(() => grid.value.adds), fits, storageError, retryStorage, ready, saved, picks, promos, popular, stats, listings, size: computed(() => library.value.size), toggle, resize, move, moveNear, shift, show, arrangement, restore, persist, metric, endSession }
})

export function sizeLabel(size: TileSize) {
  return dimensions[size].join(' × ')
}

export function tagline(app: Listing) {
  return app.submissions[0]?.tagline || app.description
}

export function artwork(app: Listing) {
  return app.media?.wide ?? app.media?.cover ?? app.submissions[0]?.thumbnail ?? app.submissions[0]?.screenshots[0] ?? app.logo
}

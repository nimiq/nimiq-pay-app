import type { Listing } from './mini-app-catalog'
import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { Device } from '@capacitor/device'
import { useEventListener, useIntervalFn } from '@vueuse/core'
import { defineStore } from 'pinia'
import * as v from 'valibot'
import { computed, onScopeDispose, ref, shallowRef } from 'vue'
import { i18n } from '@/i18n/i18n-setup'
import { isTestnet } from '@/lib'
import { sha256Hex } from '@/lib/crypto'
import { kv } from './app'
import { useMiniAppCatalog } from './mini-app-catalog'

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
export const dimensions = { icon: [1, 1], featured: [2, 2], banner: [4, 1], large: [4, 2], tall: [2, 4], expanded: [4, 4] } as const
export type TileSize = keyof typeof dimensions
export type Source = 'my_apps' | 'catalog_tile' | 'hero' | 'rail' | 'search' | 'see_all' | 'detail' | 'recent' | 'starter' | 'keep_close'
type Metric
  = | { event: 'open' | 'add' | 'remove', appId: string, source: Source }
    | { event: 'search', hasResults: boolean }
    | { event: 'impression' | 'tap', appId: string, railId: 'hero' | 'trending' | 'play_earn' | 'collections' | 'new' | 'starter' | 'category', position: number }
    | { event: 'try', appId: string, step: 'opened' | 'shown' | 'saved' | 'dismissed' }
    | { event: 'catalog_view', tab: string }
    | { event: 'first_session_end', added: boolean, firstAddSource?: Source }

interface Shortcut {
  id: string
  breakBefore?: boolean
  savedAt?: number
  refreshedAt?: number
  scope?: string
}
interface Change {
  appId: string
  action: 'save' | 'remove' | 'refresh'
  changedAt: number
  rejected?: boolean
  scope?: string
}
interface Library {
  shortcuts: Shortcut[]
  size: TileSize
  pending: Change[]
  lastChanged?: number
  firstSessionDone?: boolean
  firstAddSource?: Source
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

export const useMyApps = defineStore('my-apps', () => {
  const catalog = useMiniAppCatalog()
  const groupLabels = computed(() => ({
    'Pay': i18n.t('Pay'),
    'Save': i18n.t('Save'),
    'Earn': i18n.t('Earn'),
    'Other apps': i18n.t('Other apps'),
  }))
  const library = ref<Library>({ shortcuts: [{ id: 'nimiq/swapspace' }], size: 'large', pending: [] })
  const ready = ref(false)
  const page = ref(0)
  const storageError = ref(false)
  const storage = kv()
  const snapshot = shallowRef<ReturnType<typeof parseSnapshot>>()
  const stats = computed(() => snapshot.value?.apps ?? new Map<string, Stats>())
  const listings = computed(() => new Map(catalog.listings.map(app => [app.id, app])))
  const money = computed(() => [...listings.value.values()].filter(item => groupFor(item) !== 'Other apps'))
  const trending = computed(() => money.value.filter(item => stats.value.get(item.id)?.uniqueOpens7d)
    .sort((a, b) => stats.value.get(b.id)!.uniqueOpens7d! - stats.value.get(a.id)!.uniqueOpens7d! || a.name.localeCompare(b.name))
    .slice(0, 10))
  const pages = computed(() => {
    const [columns, rows] = dimensions[library.value.size]
    const result: Listing[][] = [[]]
    let remaining = 24 - columns * rows
    for (const shortcut of library.value.shortcuts) {
      const item = listings.value.get(shortcut.id)
      if (!item)
        continue
      if (!remaining || shortcut.breakBefore) {
        result.push([])
        remaining = 24
      }
      result[result.length - 1].push(item)
      remaining--
    }
    if (!remaining)
      result.push([])
    return result
  })
  const saved = computed(() => pages.value.flat())
  const picks = computed(() => {
    const ids = new Set(['nimiq/nimshop', 'nimiq/swapspace', 'nimiq/cedinest', 'nimiq/abapay', 'nimiq/dibs', 'nimiq/nimbooks', 'nimiq/nimstamp', 'nimiq/kuza', ...catalog.listings.filter(app => app.featured).map(app => app.id)])
    return Array.from(ids).flatMap(key => listings.value.get(key) ?? []).filter(app => groupFor(app) !== 'Other apps')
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
    const { identifier } = await Device.getId()
    if (!identifier)
      throw new Error('Missing device identifier')
    return sha256Hex(`mini-app-stats:${identifier}:${scope}`)
  }

  async function flush() {
    if (!reporting || sending || !ready.value || disposed || storageError.value)
      return
    sending = true
    try {
      const now = Date.now()
      const state = library.value
      state.pending = state.pending.filter(change => change.changedAt > now - WEEK)
      for (const item of state.shortcuts) {
        if (!item.savedAt || !listings.value.has(item.id) || state.pending.some(change => change.appId === item.id))
          continue
        if (!item.refreshedAt || now - item.refreshedAt >= WEEK)
          state.pending.push({ appId: item.id, action: 'refresh', changedAt: Math.max(now, (state.lastChanged ?? 0) + 1) })
      }
      if (!state.pending.length)
        return
      for (const change of state.pending) {
        if (change.rejected && change.changedAt > now) {
          change.changedAt = Math.max(now, (state.lastChanged ?? 0) + 1)
          delete change.rejected
        }
      }
      await persist()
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
          await persist()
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
        await persist()
      }
    }
    catch {}
    finally {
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

  async function refresh() {
    if (loading || disposed || !import.meta.env.PROD)
      return
    loading = true
    try {
      const response = await fetch(`${API}stats.json`, {
        headers: etag && snapshot.value ? { 'If-None-Match': etag } : {},
        signal: AbortSignal.timeout(10000),
        credentials: 'omit',
        redirect: 'error',
      })
      if (response.status !== 200)
        return
      const next = parseSnapshot(await response.json(), Date.now())
      if (!next || disposed)
        return
      snapshot.value = next
      etag = response.headers.get('etag') ?? ''
      clearTimeout(expiry)
      expiry = setTimeout(() => {
        snapshot.value = undefined
      }, next.expires - Date.now())
    }
    catch {}
    finally {
      loading = false
      if (!retry)
        void flush()
    }
  }

  function metric(event: Metric) {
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

  function toggle(appId: string, source: Source) {
    if (!ready.value || !listings.value.has(appId))
      return
    const state = library.value
    const index = state.shortcuts.findIndex(item => item.id === appId)
    const previous = state.pending.find(entry => entry.appId === appId)
    const changedAt = Math.max(Date.now(), (state.lastChanged ?? 0) + 1, previous && !previous.rejected ? previous.changedAt + 1 : 0)
    const removed = index < 0 ? undefined : state.shortcuts.splice(index, 1)[0]
    if (removed?.breakBefore && state.shortcuts[index])
      state.shortcuts[index].breakBefore = true
    if (!removed) {
      state.shortcuts.push({ id: appId, savedAt: changedAt })
      if (!state.firstSessionDone)
        state.firstAddSource ??= source
    }
    if (reporting && (!removed || removed.savedAt)) {
      state.pending = state.pending.filter(item => item.appId !== appId)
      state.pending.push({ appId, changedAt, action: removed ? 'remove' : 'save', scope: removed?.scope ?? previous?.scope ?? stats.value.get(appId)?.scope })
      metric({ event: removed ? 'remove' : 'add', appId, source })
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
    void persist()
  }

  function resize(size: TileSize) {
    library.value.size = size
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
      const raw = await storage.getItem(KEY)
      if (raw)
        library.value = JSON.parse(raw)
      reporting = import.meta.env.PROD && !isTestnet && Capacitor.DEBUG === false && (await App.getInfo().catch(() => undefined))?.id === 'com.nimiq.pay'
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

  return { groupLabels, money, trending, page, pages, storageError, retryStorage, ready, saved, picks, stats, listings, size: computed(() => library.value.size), toggle, resize, move, metric, endSession }
})

export function artwork(app: Listing) {
  return app.media?.wide ?? app.media?.cover ?? app.submissions[0]?.thumbnail ?? app.submissions[0]?.screenshots[0] ?? app.logo
}

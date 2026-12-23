import { CapacitorHttp } from '@capacitor/core'
import { Preferences } from '@capacitor/preferences'
import { defineStore } from 'pinia'
import * as v from 'valibot'
import { computed, ref, shallowRef } from 'vue'
import { trackMiniAppCatalogLoadFailed } from '@/lib/analytics'

const CATALOG_URL = 'https://raw.githubusercontent.com/nimiq/awesome/main/src/data/dist/nimiq-mini-app-catalog.json'
const CACHE_KEY = 'miniAppsCatalogV1'

export interface CompetitionMiniApp {
  cycle: string
  name: string
  category: string
  tagline: string
  description: string
  url: string
  thumbnail?: string
  screenshots: string[]
  githubLogin?: string
  xAccount?: string
  submittedAt?: string
  award?: string
}

const catalogSchema = v.object({ version: v.literal(1), apps: v.array(v.unknown()), collections: v.fallback(v.array(v.unknown()), []) })
const collectionSchema = v.object({
  id: v.pipe(v.string(), v.nonEmpty()),
  title: v.pipe(v.string(), v.trim(), v.nonEmpty()),
  description: v.string(),
  apps: v.array(v.string()),
})
const httpsUrl = v.pipe(v.string(), v.url(), v.startsWith('https://'))
const catalogEntry = v.object({
  id: v.pipe(v.string(), v.nonEmpty()),
  slug: v.pipe(v.string(), v.nonEmpty()),
  type: v.nullable(v.picklist(['nimiq', 'evm'])),
  availability: v.picklist(['listed', 'reachable', 'unavailable', 'unconfirmed']),
  name: v.pipe(v.string(), v.trim(), v.nonEmpty()),
  url: v.string(),
  category: v.nullable(v.string()),
  description: v.string(),
  logo: v.union([httpsUrl, v.literal('')]),
  source: v.nullable(v.string()),
  developer: v.nullable(v.string()),
  featured: v.boolean(),
  media: v.optional(v.object({
    description: v.optional(v.string()),
    cover: v.optional(httpsUrl),
    wide: v.optional(httpsUrl),
    screenshots: v.optional(v.array(httpsUrl)),
  })),
  submissions: v.array(v.unknown()),
})

export type Listing = Omit<v.InferOutput<typeof catalogEntry>, 'submissions'> & {
  submissions: CompetitionMiniApp[]
}

export type Collection = v.InferOutput<typeof collectionSchema>

interface MiniAppCatalog {
  listings: Listing[]
  collections: Collection[]
}

const CYCLE_RE = /^cycle(\d+)$/

function stringValue(value: unknown): string | undefined {
  if (typeof value !== 'string')
    return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

function httpUrl(value: unknown): string | undefined {
  const raw = stringValue(value)
  if (!raw)
    return undefined
  try {
    const url = new URL(raw)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : undefined
  }
  catch {
    return undefined
  }
}

function isoDate(value: unknown): string | undefined {
  const raw = stringValue(value)
  return raw && !Number.isNaN(Date.parse(raw)) ? raw : undefined
}

function urlArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(httpUrl).filter((item): item is string => !!item) : []
}

function parseCompetitionApp(value: unknown): CompetitionMiniApp | undefined {
  if (!value || typeof value !== 'object')
    return undefined

  const item = value as Record<string, unknown>
  const cycle = stringValue(item.cycle)
  const name = stringValue(item.name)
  const category = stringValue(item.category)
  const tagline = stringValue(item.tagline)
  const description = stringValue(item.description)
  const url = httpUrl(item.url)

  if (!cycle || !CYCLE_RE.test(cycle) || !name || !category || !tagline || !description || !url?.startsWith('https:'))
    return undefined

  return {
    cycle,
    name,
    category,
    tagline,
    description,
    url,
    thumbnail: httpUrl(item.thumbnail),
    screenshots: urlArray(item.screenshots),
    githubLogin: stringValue(item.login),
    xAccount: stringValue(item.xAccount),
    submittedAt: isoDate(item.submittedAt),
    award: item.award && typeof item.award === 'object' ? stringValue((item.award as Record<string, unknown>).title) : undefined,
  }
}

export function parseMiniAppCatalog(value: unknown): MiniAppCatalog | undefined {
  const parsed = v.safeParse(catalogSchema, value)
  if (!parsed.success)
    return undefined

  const listings: Listing[] = []
  for (const entry of parsed.output.apps) {
    const result = v.safeParse(catalogEntry, entry)
    if (!result.success)
      continue
    const app = result.output
    const entries = app.submissions.map(parseCompetitionApp).filter(item => item !== undefined)
    if (app.availability !== 'listed' && app.availability !== 'reachable')
      continue
    if (!v.is(httpsUrl, app.url))
      continue
    if (app.availability === 'listed') {
      if (!app.type || app.id !== `${app.type}/${app.slug}`)
        continue
    }
    else if (app.type !== null || !entries.length) {
      continue
    }
    listings.push({ ...app, submissions: entries })
  }

  if (!listings.length)
    return undefined
  const collectionIds = new Set<string>()
  const collections = parsed.output.collections.flatMap((item) => {
    const result = v.safeParse(collectionSchema, item)
    if (!result.success || collectionIds.has(result.output.id))
      return []
    collectionIds.add(result.output.id)
    return [result.output]
  })
  return { listings, collections }
}

export function competitionCycleNumber(cycle: string): number {
  return Number(cycle.match(CYCLE_RE)?.[1] ?? -1)
}

export const useMiniAppCatalog = defineStore('mini-app-catalog', () => {
  const cached = shallowRef<MiniAppCatalog>({ listings: [], collections: [] })
  const fresh = shallowRef<MiniAppCatalog>()
  const catalog = computed(() => fresh.value ?? cached.value)
  const isLoading = ref(false)
  const hasRefreshError = ref(false)
  let loadingPromise: Promise<void> | undefined

  void Preferences.get({ key: CACHE_KEY }).then(async ({ value }) => {
    if (fresh.value)
      return
    const parsed = value && parseMiniAppCatalog(JSON.parse(value))
    if (parsed) {
      cached.value = parsed
      return
    }

    const list = await Preferences.get({ key: 'miniAppsRemoteList' })
    const legacy = list.value ? JSON.parse(list.value) : []
    cached.value = {
      listings: legacy.map((app: Listing) => ({ ...app, id: `${app.type}/${app.slug}`, availability: 'listed', submissions: [] })),
      collections: [],
    }
  }).catch(() => {})

  const listings = computed(() => catalog.value.listings)
  const collections = computed(() => catalog.value.collections)

  async function load() {
    if (fresh.value)
      return
    if (loadingPromise)
      return loadingPromise

    loadingPromise = (async () => {
      isLoading.value = true
      hasRefreshError.value = false
      let status: number | undefined
      try {
        const response = await CapacitorHttp.get({
          url: CATALOG_URL,
          headers: { Accept: 'application/json' },
          readTimeout: 10000,
          connectTimeout: 5000,
          responseType: 'json',
        })
        status = response.status
        const parsed = response.status >= 200 && response.status < 300
          ? parseMiniAppCatalog(response.data)
          : undefined
        if (!parsed)
          throw new Error(`Mini Apps catalog returned status ${response.status}`)

        fresh.value = parsed
        void Preferences.set({ key: CACHE_KEY, value: JSON.stringify(response.data) }).catch(() => {})
      }
      catch {
        hasRefreshError.value = true
        trackMiniAppCatalogLoadFailed({ status, has_saved_catalog: listings.value.length > 0 })
      }
      finally {
        isLoading.value = false
      }
    })()

    try {
      await loadingPromise
    }
    finally {
      loadingPromise = undefined
    }
  }

  return {
    listings,
    collections,
    isLoading,
    hasRefreshError,
    load,
  }
})

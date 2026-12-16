import { CapacitorHttp } from '@capacitor/core'
import { Preferences } from '@capacitor/preferences'
import { defineStore } from 'pinia'
import * as v from 'valibot'
import { computed, ref, shallowRef } from 'vue'
import { getFaviconUrl } from '@/lib/site-metadata'

const CATALOG_URL = 'https://raw.githubusercontent.com/nimiq/awesome/main/src/data/dist/nimiq-mini-app-catalog.json'
const CACHE_KEY = 'miniAppsCatalogV1'

export type CompetitionPricing = 'Free' | 'Freemium' | 'Paid'

export interface CompetitionMiniApp {
  cycle: string
  name: string
  category: string
  tagline: string
  description: string
  pricing?: CompetitionPricing
  url: string
  repositoryUrl?: string
  videoUrl?: string
  icon: string
  thumbnail?: string
  screenshots: string[]
  githubLogin?: string
  xAccount?: string
  teamName?: string
  teamMembers: string[]
  submittedAt?: string
  award?: string
}

const catalogSchema = v.object({ version: v.literal(1), apps: v.array(v.unknown()) })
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

interface MiniAppCatalog {
  listings: Listing[]
  submissions: CompetitionMiniApp[]
}

const CYCLE_RE = /^cycle(\d+)$/
const PRICING = new Set<CompetitionPricing>(['Free', 'Freemium', 'Paid'])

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

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(stringValue).filter((item): item is string => !!item) : []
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

  const pricing = stringValue(item.pricing)
  const icon = httpUrl(item.icon) ?? getFaviconUrl(url)

  return {
    cycle,
    name,
    category,
    tagline,
    description,
    pricing: pricing && PRICING.has(pricing as CompetitionPricing) ? pricing as CompetitionPricing : undefined,
    url,
    repositoryUrl: httpUrl(item.source),
    videoUrl: httpUrl(item.video),
    icon,
    thumbnail: httpUrl(item.thumbnail),
    screenshots: urlArray(item.screenshots),
    githubLogin: stringValue(item.login),
    teamName: stringValue(item.teamName),
    teamMembers: stringArray(item.teamMembers),
    submittedAt: isoDate(item.submittedAt),
    award: item.award && typeof item.award === 'object' ? stringValue((item.award as Record<string, unknown>).title) : undefined,
  }
}

export function parseMiniAppCatalog(value: unknown): MiniAppCatalog | undefined {
  const parsed = v.safeParse(catalogSchema, value)
  if (!parsed.success)
    return undefined

  const listings: Listing[] = []
  const submissions: CompetitionMiniApp[] = []
  for (const entry of parsed.output.apps) {
    const result = v.safeParse(catalogEntry, entry)
    if (!result.success)
      continue
    const app = result.output
    const entries = app.submissions.map(parseCompetitionApp).filter(item => item !== undefined)
    submissions.push(...entries)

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

  if (!listings.length && !submissions.length)
    return undefined
  return { listings, submissions }
}

export function competitionCycleNumber(cycle: string): number {
  return Number(cycle.match(CYCLE_RE)?.[1] ?? -1)
}

export const useMiniAppCatalog = defineStore('mini-app-catalog', () => {
  const cached = shallowRef<MiniAppCatalog>({ listings: [], submissions: [] })
  const fresh = shallowRef<MiniAppCatalog>()
  const catalog = computed(() => fresh.value ?? cached.value)
  const isLoading = ref(false)
  const hasLoaded = ref(false)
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

    const [list, competition] = await Promise.all([
      Preferences.get({ key: 'miniAppsRemoteList' }),
      Preferences.get({ key: 'miniAppsCompetitionFeed' }),
    ])
    const legacy = list.value ? JSON.parse(list.value) : []
    const submissions = competition.value ? JSON.parse(competition.value).apps : []
    cached.value = {
      listings: legacy.map((app: Listing) => ({ ...app, id: `${app.type}/${app.slug}`, availability: 'listed', submissions: [] })),
      submissions: Array.isArray(submissions) ? submissions : [],
    }
  }).catch(() => {})

  const listings = computed(() => catalog.value.listings)
  const submissions = computed(() => catalog.value.submissions)
  const cycles = computed(() => [...new Set(submissions.value.map(app => app.cycle))]
    .sort((a, b) => competitionCycleNumber(b) - competitionCycleNumber(a)))
  const newestCycle = computed(() => cycles.value[0])
  const newestCycleApps = computed(() => newestCycle.value
    ? submissions.value.filter(app => app.cycle === newestCycle.value)
    : [])

  async function load() {
    if (fresh.value)
      return
    if (loadingPromise)
      return loadingPromise

    loadingPromise = (async () => {
      isLoading.value = true
      hasRefreshError.value = false
      try {
        const response = await CapacitorHttp.get({
          url: CATALOG_URL,
          headers: { Accept: 'application/json' },
          readTimeout: 10000,
          connectTimeout: 5000,
          responseType: 'json',
        })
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
      }
      finally {
        isLoading.value = false
        hasLoaded.value = true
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
    submissions,
    cycles,
    newestCycle,
    newestCycleApps,
    isLoading,
    hasLoaded,
    hasRefreshError,
    load,
  }
})

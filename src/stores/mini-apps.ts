import { computedAsync, useStorageAsync } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, reactive } from 'vue'
import { isDev } from '@/lib'
import { isMockEnabled } from '@/lib/mock-mode'
import { fetchBestIcon, fetchPageDescription, getFaviconUrl } from '@/lib/site-metadata'
import { safeHostname, safeOrigin } from '@/lib/url-safety'
import { kv, kvPreferences } from '@/stores/app'
import { useMiniAppCatalog } from '@/stores/mini-app-catalog'

const REPORT_BASE = 'https://nimpay.app/miniapps'
const ABUSE_REPORT_FORM = 'https://github.com/nimiq/awesome/issues/new'

const BEST_ICON_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

export type MiniAppType = 'nimiq' | 'evm'

export interface DApp {
  id?: string
  name: string
  url: string
  icon: string
  description?: string
  featured: boolean
  type?: MiniAppType
}

export interface RowDApp {
  url: string
  name: string
  icon: string
  description?: string
  type?: MiniAppType
}

export type MiniAppMenuApp = Pick<RowDApp, 'name' | 'url' | 'icon'>

export interface MiniAppMenuContext {
  app: MiniAppMenuApp
  anchor: DOMRect
}

type SearchedDescriptionState = 'loading' | 'done'

interface RecentDApp {
  name: string
  url: string
  icon: string
  description?: string
  type?: MiniAppType
}

const MAX_RECENT = 20
const MAX_RECENT_DISPLAY = 5
const TRAILING_SLASH_RE = /\/$/

export function stripTrailingSlash(url: string): string {
  return url.replace(TRAILING_SLASH_RE, '')
}

function safePathname(url: string): string {
  try {
    return new URL(url).pathname
  }
  catch {
    return url
  }
}

export const useMiniApps = defineStore('mini-apps', () => {
  const catalog = useMiniAppCatalog()
  void catalog.load()

  const bestIcons = useStorageAsync<Record<string, { url: string, checkedAt: number }>>(
    'miniAppsBestIconsV2',
    {},
    kvPreferences(),
    { writeDefaults: false },
  )
  const bestIconInFlight = new Set<string>()

  const curatedApps = computed(() => catalog.listings.filter(app => app.availability === 'listed'))
  const baseDApps = computed(() => {
    const apps = catalog.listings.map(({ id, name, url, featured, type, logo, description }) => ({
      id,
      name,
      url,
      featured,
      type: type ?? undefined,
      logo,
      description,
    }))
    if (isDev && !isMockEnabled) {
      apps.unshift({
        id: '',
        name: 'Demo App',
        url: `http://${__VITE_SERVER_IP__}:5174/`,
        featured: false,
        type: 'nimiq',
        logo: '',
        description: '',
      })
    }
    return apps
  })

  const isLoading = computed(() => baseDApps.value.length === 0 && catalog.isLoading)
  const hasLoadError = computed(() => baseDApps.value.length === 0 && !catalog.isLoading && catalog.hasRefreshError)

  const recentlyViewedDApps = useStorageAsync<RecentDApp[]>(
    'recentlyViewedDApps',
    [],
    kv(),
    { writeDefaults: false },
  )

  const recentSearches = useStorageAsync<string[]>(
    'miniAppRecentSearches',
    [],
    kv(),
    { writeDefaults: false },
  )

  function addRecentSearch(term: string) {
    const value = term.trim()
    if (value)
      recentSearches.value = [value, ...recentSearches.value.filter(item => item.toLowerCase() !== value.toLowerCase())].slice(0, MAX_RECENT_DISPLAY)
  }

  const deviceIdConsent = useStorageAsync<Record<string, true>>(
    'miniAppDeviceIdConsent',
    {},
    kv(),
    { writeDefaults: false },
  )

  function hasDeviceIdConsent(origin: string): boolean {
    return deviceIdConsent.value[origin] === true
  }

  function grantDeviceIdConsent(origin: string) {
    if (deviceIdConsent.value[origin])
      return
    deviceIdConsent.value = { ...deviceIdConsent.value, [origin]: true }
  }

  function revokeDeviceIdConsent(origin: string) {
    const { [origin]: _, ...rest } = deviceIdConsent.value
    deviceIdConsent.value = rest
  }

  const recentDescriptionCache = new Map<string, string | undefined>()

  function addRecentlyViewed(dapp: RecentDApp) {
    const current = recentlyViewedDApps.value
    const root = safeOrigin(dapp.url)
    const host = safeHostname(dapp.url)
    if (current[0]?.url === root)
      return
    const filtered = current.filter(d => safeHostname(d.url) !== host)
    filtered.unshift({ ...dapp, url: root })
    const next = filtered.slice(0, MAX_RECENT)
    for (const evicted of filtered.slice(MAX_RECENT))
      recentDescriptionCache.delete(evicted.url)
    recentlyViewedDApps.value = next
  }

  function removeRecentlyViewed(url: string) {
    const target = stripTrailingSlash(url)
    const current = recentlyViewedDApps.value
    const filtered: RecentDApp[] = []
    for (const d of current) {
      if (stripTrailingSlash(d.url) === target)
        recentDescriptionCache.delete(d.url)
      else
        filtered.push(d)
    }
    if (filtered.length === current.length)
      return
    recentlyViewedDApps.value = filtered
  }

  function clearRecentlyViewed() {
    recentDescriptionCache.clear()
    recentlyViewedDApps.value = []
  }

  const trustedUrls = computed(() => {
    const set = new Set<string>()
    for (const r of curatedApps.value)
      set.add(stripTrailingSlash(r.url))
    for (const r of recentlyViewedDApps.value)
      set.add(stripTrailingSlash(r.url))
    return set
  })

  function isTrustedMiniAppUrl(url: string): boolean {
    if (!url)
      return false
    return trustedUrls.value.has(stripTrailingSlash(url))
  }

  const catalogLogos = computed(() => catalog.listings
    .filter(app => app.logo)
    .map(app => ({ origin: safeOrigin(app.url), path: stripTrailingSlash(safePathname(app.url)), logo: app.logo })))

  function iconForUrl(url: string): string {
    const origin = safeOrigin(url)
    const path = stripTrailingSlash(safePathname(url))
    let logo: string | undefined
    let longestPrefix = -1
    for (const entry of catalogLogos.value) {
      if (entry.origin !== origin || entry.path.length <= longestPrefix)
        continue
      if (path === entry.path || path.startsWith(`${entry.path}/`)) {
        longestPrefix = entry.path.length
        logo = entry.logo
      }
    }
    return logo || bestIcons.value[origin]?.url || getFaviconUrl(url)
  }

  function logoFor(app: { logo: string, url: string }): string {
    return app.logo || iconForUrl(app.url)
  }

  async function ensureBestIcon(url: string) {
    const origin = safeOrigin(url)
    const checkedAt = bestIcons.value[origin]?.checkedAt ?? 0
    if (!origin.startsWith('http') || Date.now() - checkedAt < BEST_ICON_MAX_AGE_MS || bestIconInFlight.has(origin))
      return
    if (catalogLogos.value.some(entry => entry.origin === origin))
      return

    bestIconInFlight.add(origin)
    try {
      const icon = await fetchBestIcon(url)
      if (icon)
        bestIcons.value = { ...bestIcons.value, [origin]: { url: icon, checkedAt: Date.now() } }
    }
    finally {
      bestIconInFlight.delete(origin)
    }
  }

  function getMiniAppReportUrl(url: string): string {
    const target = stripTrailingSlash(url)
    const remote = curatedApps.value.find(r => stripTrailingSlash(r.url) === target)
    if (remote)
      return `${REPORT_BASE}/${remote.type}/${remote.slug}/report`
    return `${ABUSE_REPORT_FORM}?${new URLSearchParams({ template: 'report-abuse.yml', listing_type: 'Mini app', target: url })}`
  }

  const recentDAppsForDisplay = computed(() => recentlyViewedDApps.value.slice(0, MAX_RECENT_DISPLAY))

  const descriptions = computed(() => baseDApps.value.map(dapp =>
    dapp.description ? undefined : computedAsync(() => fetchPageDescription(dapp.url), undefined),
  ))

  const allDApps = computed<DApp[]>(() =>
    baseDApps.value.map(({ logo, ...dapp }, i) => ({
      ...dapp,
      icon: logo || iconForUrl(dapp.url),
      description: dapp.description || descriptions.value[i]?.value || undefined,
    })),
  )

  const featuredDApps = computed<DApp[]>(() =>
    allDApps.value.filter(d => d.featured),
  )

  const nonFeaturedDApps = computed<DApp[]>(() =>
    allDApps.value.filter(d => !d.featured),
  )

  const popularDApps = allDApps

  const searchedDescriptions = reactive<Record<string, { status: SearchedDescriptionState, text?: string }>>({})

  async function ensureDescription(url: string) {
    if (!url || searchedDescriptions[url])
      return
    if (baseDApps.value.some(d => d.url === url))
      return

    searchedDescriptions[url] = { status: 'loading' }
    const desc = await fetchPageDescription(url)
    searchedDescriptions[url] = { status: 'done', text: desc || undefined }
  }

  const recentDAppsWithDescriptions = computedAsync<RecentDApp[]>(async () => {
    const recentDApps = recentDAppsForDisplay.value ?? []
    return Promise.all(recentDApps.map(async (dapp): Promise<RecentDApp> => {
      const popular = allDApps.value.find(p =>
        p.url === dapp.url || stripTrailingSlash(p.url) === stripTrailingSlash(dapp.url),
      )
      if (popular)
        return { ...dapp, icon: popular.icon, description: popular.description, type: popular.type }
      if (!recentDescriptionCache.has(dapp.url))
        recentDescriptionCache.set(dapp.url, (await fetchPageDescription(dapp.url)) ?? undefined)
      return { ...dapp, icon: iconForUrl(dapp.url), description: recentDescriptionCache.get(dapp.url) }
    }))
  }, recentlyViewedDApps.value ?? [])

  const descriptionTexts = computed(() => {
    const texts: Record<string, string> = {}
    for (const dapp of allDApps.value) {
      if (dapp.description)
        texts[dapp.url] = dapp.description
    }
    for (const [url, state] of Object.entries(searchedDescriptions)) {
      if (state.text)
        texts[url] = state.text
    }
    return texts
  })

  return {
    allDApps,
    featuredDApps,
    nonFeaturedDApps,
    popularDApps,
    isLoading,
    hasLoadError,
    loadRemoteApps: catalog.load,
    searchedDescriptions,
    descriptionTexts,
    ensureDescription,
    recentlyViewedDApps,
    recentDAppsWithDescriptions,
    addRecentlyViewed,
    removeRecentlyViewed,
    clearRecentlyViewed,
    recentSearches,
    addRecentSearch,
    isTrustedMiniAppUrl,
    iconForUrl,
    logoFor,
    ensureBestIcon,
    getMiniAppReportUrl,
    deviceIdConsent,
    hasDeviceIdConsent,
    grantDeviceIdConsent,
    revokeDeviceIdConsent,
  }
})

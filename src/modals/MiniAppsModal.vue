<script setup lang="ts">
import type { TypeFilterValue } from '@/components/MiniAppTypeFilter.vue'
import type { DAppOpenSource } from '@/lib/analytics'
import type { Listing } from '@/stores/mini-app-catalog'
import type { DApp, MiniAppMenuContext, MiniAppType } from '@/stores/mini-apps'
import type { Group, Source } from '@/stores/my-apps'
import { SystemBars, SystemBarsStyle, SystemBarType } from '@capacitor/core'
import { StatusBar, Style } from '@capacitor/status-bar'
import { EdgeToEdge } from '@capawesome/capacitor-android-edge-to-edge-support'
import { IonButton, IonContent, IonIcon, IonSearchbar, IonSkeletonText, useBackButton } from '@ionic/vue'
import { useElementSize, useEventListener, useIntervalFn, useScroll, useTimeoutFn } from '@vueuse/core'
import { chevronBack, chevronForward, closeCircle, gridOutline, heart, heartOutline, informationCircleOutline, play, searchOutline, shareOutline, timeOutline } from 'ionicons/icons'
import { animate, AnimatePresence, motion, stagger } from 'motion-v'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import MiniAppActionsSheet from '@/components/MiniAppActionsSheet.vue'
import MiniAppRow from '@/components/MiniAppRow.vue'
import MiniAppTypeFilter from '@/components/MiniAppTypeFilter.vue'
import { useDevice } from '@/composables/useDevice'
import { isMiniAppActive } from '@/composables/useMiniAppHost'
import { useModal } from '@/composables/useModal'
import { i18n } from '@/i18n/i18n-setup'
import { trackMyAppsDetailViewed, trackMyAppsMetric } from '@/lib/analytics'
import { shareMiniApp } from '@/lib/mini-app-deeplink'
import { applyIconFallback } from '@/lib/mini-app-icons'
import { launchMiniApp, openingMiniAppUrl, warmUpWeb3ProviderScript } from '@/lib/mini-app-launcher'
import { useApp } from '@/stores/app'
import { useMiniApps } from '@/stores/mini-apps'
import { artwork, groupFor, groups, useMyApps } from '@/stores/my-apps'
import { normalizeMiniAppUrl, useMiniAppSearch } from './mini-app-search'

type InAppDAppSource = Exclude<DAppOpenSource, 'deeplink'>

const props = defineProps<{ initialCategory?: Group, view?: 'discover' | 'all' | 'search' | 'saved', detailId?: string }>()
const store = useMiniApps()
const { popularDApps, featuredDApps, nonFeaturedDApps, isLoading, hasLoadError, descriptionTexts, recentDAppsWithDescriptions, recentSearches } = storeToRefs(store)
const { searchedDescriptions, ensureDescription, loadRemoteApps } = store

const recentDAppsWithTestIds = computed(() =>
  (recentDAppsWithDescriptions.value ?? []).map(dapp => ({ ...dapp, testId: toUrlTestId(dapp.url) })),
)
const appStore = useApp()
const { language, selectedFiat, showAnimations } = storeToRefs(appStore)
const flowTransition = computed(() => ({ duration: showAnimations.value ? 0.22 : 0, ease: 'easeOut' as const }))

const menuOpen = ref(false)

const searchQuery = ref('')
const isSearching = computed(() => !!searchQuery.value.trim())
const typeFilter = ref<TypeFilterValue>('all')
function matchesType<T extends { type?: MiniAppType }>(dapp: T): boolean {
  return typeFilter.value === 'all' || dapp.type === typeFilter.value
}
const { filteredApps: searchHits } = useMiniAppSearch(searchQuery, popularDApps, descriptionTexts)
const filteredFeatured = computed(() => featuredDApps.value.filter(matchesType))
const filteredNonFeatured = computed(() => nonFeaturedDApps.value.filter(matchesType))
const filteredRecent = computed(() => recentDAppsWithTestIds.value.filter(matchesType))
const isFilterActive = computed(() => typeFilter.value !== 'all')
const isOpeningAny = computed(() => openingMiniAppUrl.value !== null)

const library = useMyApps()
const savedOnly = ref(props.view === 'saved')
const normalizedSearchUrl = computed(() => savedOnly.value ? undefined : normalizeMiniAppUrl(searchQuery.value))
const detailHistory: string[] = []
const detailOffset = ref(0)
const detailId = ref(props.detailId)
const onEntryDetail = ref(!!props.detailId)
const detail = computed(() => detailId.value ? library.listings.get(detailId.value) : undefined)
const keep = ref<Listing>()
const category = ref<Group | ''>(props.initialCategory ?? '')
const searching = ref(props.view === 'search')
const selectedType = ref('')
const filtersOpen = ref(false)
const { closeModal } = useModal()
const toast = ref<{ item: Listing, order?: ReturnType<typeof library.arrangement> }>()
const { start: hideToast } = useTimeoutFn(() => {
  toast.value = undefined
}, 4000, { immediate: false })
const { start: hideKeep } = useTimeoutFn(() => {
  if (keep.value)
    library.metric({ event: 'try', appId: keep.value.id, step: 'dismissed' })
  keep.value = undefined
}, 6000, { immediate: false })
const heroIndex = ref(0)
const sort = ref<'default' | 'name' | 'new' | 'opens7d'>(props.view === 'all' ? 'name' : 'default')
const limit = ref(20)
const searchbar = ref()
const catalogScroll = ref<HTMLElement>()
const { pause: stopHero } = useIntervalFn(() => {
  if (showAnimations.value && !document.hidden && !detail.value && !isMiniAppActive.value)
    heroIndex.value++
}, 6000)
const selectedIds = computed(() => new Set(library.saved.map(app => app.id)))
const collectionTerm = ref('')
const collections = computed(() => [
  { title: i18n.t('Pay your bills with NIM'), blurb: i18n.t('Airtime, power and TV'), term: 'bills' },
  { title: i18n.t('Gift cards & travel'), blurb: i18n.t('eSIMs, vouchers and top-ups'), term: 'gift cards' },
  { title: i18n.t('Grow your NIM'), blurb: i18n.t('Staking, cashback and rewards'), term: 'staking' },
].flatMap(({ title, blurb, term }) => {
  const apps = library.money.filter(item => [item.name, item.description, item.submissions[0]?.tagline].join(' ').toLowerCase().includes(term))
  return apps.length ? [{ title, blurb, term, ids: new Set(apps.map(item => item.id)), art: artwork(apps[0]!) }] : []
}))
const inCatalog = computed(() => {
  const collection = collections.value.find(item => item.term === collectionTerm.value)
  const apps = collection ? popularDApps.value.filter(item => item.id && collection.ids.has(item.id)) : searchHits.value
  return apps.filter(item => matchesType(item) && (!savedOnly.value || (item.id && selectedIds.value.has(item.id))))
})
const grouped = computed(() => {
  const result = new Map<Group, DApp[]>(groups.map(key => [key, []]))
  for (const app of inCatalog.value) {
    const item = app.id && library.listings.get(app.id)
    result.get(item ? groupFor(item) : 'Other apps')!.push(app)
  }
  return result
})
const current = computed(() => category.value ? grouped.value.get(category.value)! : inCatalog.value)
const types = computed(() => [...new Set(current.value.flatMap(app => (app.id && library.listings.get(app.id)?.category) || []))].sort())
const matching = computed(() => selectedType.value ? current.value.filter(item => item.id && library.listings.get(item.id)?.category === selectedType.value) : current.value)
const browse = computed(() => !searching.value && !isSearching.value && !savedOnly.value)
const discover = computed(() => browse.value && !category.value && !isFilterActive.value && sort.value === 'default')
const topPicks = computed(() => {
  if (!category.value)
    return library.picks.slice(0, 5)
  return current.value.flatMap(app => app.id ? library.listings.get(app.id) ?? [] : []).slice(0, 5)
})
const heroPosition = computed(() => heroIndex.value % topPicks.value.length)
const hero = computed(() => topPicks.value[heroPosition.value])
const showHero = computed(() => browse.value && !!hero.value && !isFilterActive.value && !selectedType.value)
const browsing = computed(() => browse.value && !detail.value)
const bar = ref<HTMLElement>()
const tabsNav = ref<HTMLElement>()
const tabX = ref<number>()
const { width: tabsWidth } = useElementSize(tabsNav)
watch([tabsNav, tabsWidth, category, language], () => {
  const button = tabsNav.value?.querySelector<HTMLElement>('[aria-pressed=true]')
  tabX.value = button?.offsetWidth ? button.offsetLeft + button.offsetWidth / 2 - 11 : undefined
}, { flush: 'post' })
const heroCard = ref<HTMLElement>()
const { height: barHeight } = useElementSize(bar, undefined, { box: 'border-box' })
const { height: heroHeight } = useElementSize(heroCard, undefined, { box: 'border-box' })
const { y: scrolled } = useScroll(catalogScroll)
const solid = computed(() => !showHero.value || scrolled.value > heroHeight.value - barHeight.value - 24)
const frosted = computed(() => scrolled.value > 0)
const compact = computed(() => new Intl.NumberFormat(language.value, { notation: 'compact', maximumFractionDigits: 1 }))
const curated = computed(() => !category.value && !library.topOpened(library.money).length)
const ranks = computed(() => category.value ? library.topOpened(current.value.flatMap(app => app.id ? library.listings.get(app.id) ?? [] : [])) : library.trending)
const tiles = computed(() => [...grouped.value].map(([group, items]) => {
  const top = items.find(app => app.id && library.listings.has(app.id))
  return { group, count: items.length, art: top?.id ? artwork(library.listings.get(top.id)!) : undefined }
}))
const blurbs = computed<Record<Group, string>>(() => ({
  'Pay': i18n.t('Shop, pay bills, send money and get refunds'),
  'Save': i18n.t('Set money aside and watch it grow'),
  'Earn': i18n.t('Earn rewards and cashback with NIM'),
  'Other apps': i18n.t('Games, social, tools and entertainment'),
}))
const modal = shallowRef<HTMLElement | null>()
const presented = ref(false)
useEventListener(modal, 'ionModalDidPresent', () => {
  presented.value = true
  if (searching.value)
    searchbar.value?.$el?.setFocus?.()
})
useEventListener(modal, 'ionModalWillDismiss', () => presented.value = false)
const detailHero = ref<HTMLElement>()
const detailActions = ref<HTMLElement>()
const detailDark = ref(true)
const pinned = ref(false)
const aboutOpen = ref(false)
watch(detailId, () => {
  detailDark.value = true
  pinned.value = false
  aboutOpen.value = false
})
function onDetailScroll(event: Event) {
  const top = (event.target as HTMLElement).getBoundingClientRect().top
  pinned.value = (detailActions.value?.getBoundingClientRect().bottom ?? Infinity) < top
  detailDark.value = (detailHero.value?.getBoundingClientRect().bottom ?? 0) > top + 64
}
const darkBar = computed(() => presented.value && !isMiniAppActive.value && (detail.value ? detailDark.value : browsing.value && showHero.value && !solid.value))
async function paintStatusBar(dark: boolean) {
  if (useDevice().isWeb)
    return
  try {
    await StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light })
    await SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light, bar: SystemBarType.StatusBar })
    await EdgeToEdge.setStatusBarColor({ color: dark ? '#1F2348' : '#F8F8F8' })
  }
  catch {}
}
watch(darkBar, dark => void paintStatusBar(dark), { immediate: true })
onBeforeUnmount(() => void paintStatusBar(false))
function saves(id: string) {
  return library.stats.get(id)?.activeSaves
}
function logo(app: Listing) {
  return app.logo || store.iconForUrl(app.url)
}
function pageOf(id: string) {
  return (library.entries.find(entry => entry.id === id)?.page ?? -1) + 1
}
function host(url: string) {
  try {
    return new URL(url).host
  }
  catch {
    return url
  }
}
const typeCounts = computed(() => new Map(types.value.map(type => [type, current.value.filter(app => app.id && library.listings.get(app.id)?.category === type).length])))
const dates = computed(() => {
  const result = new Map<string, number>()
  for (const app of library.listings.values()) {
    const dates = app.submissions.flatMap(entry => entry.submittedAt ? [Date.parse(entry.submittedAt)] : [])
    if (dates.length)
      result.set(app.id, Math.min(...dates))
  }
  return result
})
const growing = computed(() => library.money.filter(app => ['Save', 'Earn'].includes(groupFor(app))).slice(0, 10))
const newest = computed(() => library.money.filter(app => dates.value.has(app.id)).sort((a, b) => dates.value.get(b.id)! - dates.value.get(a.id)!))
const thisWeek = computed(() => newest.value.filter(app => dates.value.get(app.id)! >= Date.now() - 7 * 86400_000))
const fresh = computed(() => {
  const apps = (thisWeek.value.length ? thisWeek.value : newest.value).slice(0, 12).map(app => ({
    ...app,
    row: { name: app.name, url: app.url, icon: app.logo || store.iconForUrl(app.url), description: app.submissions[0]?.tagline || app.description, type: app.type ?? undefined },
  }))
  return Array.from({ length: Math.ceil(apps.length / 3) }, (_, i) => apps.slice(i * 3, i * 3 + 3))
})
// Keep native webview and action sheet navigation ahead of Ionic's modal dismissal.
const { unregister: unregisterHardwareBack } = useBackButton(101, (processNextHandler) => {
  if (isMiniAppActive.value)
    return
  if (menuOpen.value)
    menuOpen.value = false
  else if (keep.value)
    keep.value = undefined
  else if (detailId.value || category.value || searching.value || savedOnly.value)
    back()
  else if (sort.value !== 'default')
    back()
  else
    processNextHandler()
})
onBeforeUnmount(unregisterHardwareBack)

onMounted(() => {
  modal.value = catalogScroll.value?.closest('ion-modal')
  if (props.view === 'search')
    search()
  warmUpWeb3ProviderScript()
  void loadRemoteApps()
})

const sorts = computed(() => ({
  new: matching.value.some(item => item.id && dates.value.has(item.id)),
  opens7d: matching.value.some(item => item.id && library.stats.get(item.id)?.opens7d),
}))
const popularDefault = computed(() => browse.value && !!category.value && sorts.value.opens7d)
const sortKey = computed({
  get: () => sort.value === 'default' && popularDefault.value ? 'opens7d' : sort.value,
  set: (value) => {
    sort.value = value === 'opens7d' && popularDefault.value ? 'default' : value
  },
})
const ranked = computed(() => {
  const key = sortKey.value
  const apps = [...matching.value]
  if (key === 'default' && !savedOnly.value)
    return apps
  if (key === 'name' || key === 'default' || savedOnly.value)
    return apps.sort((a, b) => a.name.localeCompare(b.name))
  const score = (app: DApp) => app.id ? (key === 'new' ? dates.value.get(app.id) : library.stats.get(app.id)?.opens7d) : undefined
  return apps.sort((a, b) => (score(b) ?? -1) - (score(a) ?? -1) || a.name.localeCompare(b.name))
})
const impressions = new Set<string>()
const observer = typeof IntersectionObserver === 'undefined'
  ? undefined
  : new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.intersectionRatio < 0.5)
          continue
        const { appId, railId, position } = (entry.target as HTMLElement).dataset
        const key = `${railId}/${appId}`
        if (!appId || impressions.has(key) || (railId !== 'hero' && railId !== 'trending' && railId !== 'play_earn' && railId !== 'new'))
          continue
        impressions.add(key)
        library.metric({ event: 'impression', appId, railId, position: Number(position) })
      }
    }, { threshold: 0.5 })
onBeforeUnmount(() => observer?.disconnect())

const more = typeof IntersectionObserver === 'undefined'
  ? undefined
  : new IntersectionObserver((entries) => {
      if (entries.some(entry => entry.isIntersecting))
        limit.value += 20
    }, { rootMargin: '240px' })
onBeforeUnmount(() => more?.disconnect())
const vMore = {
  mounted(element: HTMLElement) {
    more?.observe(element)
  },
  unmounted(element: HTMLElement) {
    more?.unobserve(element)
  },
}

const vImpression = {
  mounted(element: HTMLElement) {
    observer?.observe(element)
  },
  unmounted(element: HTMLElement) {
    observer?.unobserve(element)
  },
}
const sections = computed(() => {
  if (browse.value && !category.value && !selectedType.value && sort.value === 'default')
    return [{ kind: 'featured', apps: filteredFeatured.value }, { kind: 'all', apps: filteredNonFeatured.value }]
  if (isSearching.value && !savedOnly.value && sort.value === 'default') {
    return [{ kind: 'top', apps: ranked.value.slice(0, 1).map((app) => {
      const listing = app.id ? library.listings.get(app.id) : undefined
      return listing ? { ...app, description: [library.groupLabels[groupFor(listing)], listing.category].filter(Boolean).join(' · ') } : app
    }) }, { kind: 'results', apps: ranked.value.slice(1) }]
  }
  return [{ kind: 'list', apps: ranked.value }]
})
watch(category, (value) => {
  selectedType.value = ''
  heroIndex.value = 0
  if (!value && browse.value)
    library.metric({ event: 'catalog_view', tab: 'discover' })
  else if (value)
    trackMyAppsMetric({ event: 'catalog_view', tab: value })
}, { immediate: true })
watch(detailId, (id) => {
  if (id)
    trackMyAppsDetailViewed(id)
}, { immediate: true })
watch([category, browse], () => {
  sort.value = 'default'
})
watch(typeFilter, () => {
  selectedType.value = ''
})
const listInputs = [selectedType, category, searchQuery, typeFilter, sort, savedOnly]
watch(listInputs, () => {
  limit.value = 20
})
watch(listInputs, () => {
  if (catalogScroll.value)
    catalogScroll.value.scrollTop = 0
}, { flush: 'post' })
const tab = computed(() => category.value ? groups.indexOf(category.value) + 1 : 0)
watch(() => [tab.value, browse.value, searching.value, savedOnly.value, sort.value, selectedType.value, typeFilter.value] as const, (now, before) => {
  const body = catalogScroll.value?.querySelector('.catalog-body')
  if (!showAnimations.value || !body || detail.value)
    return
  const rows = Array.from(body.querySelectorAll(':scope > .rows > *'))
  const listOnly = now.slice(0, 5).every((value, i) => value === before[i])
  const items = listOnly ? rows : [bar.value?.querySelector('h1'), ...Array.from(body.children).flatMap(el => el.classList.contains('rows') ? Array.from(el.children) : [el])]
  const targets = items.filter(el => !!el && el.getBoundingClientRect().top < innerHeight).slice(0, 10) as Element[]
  if (!targets.length)
    return
  const shift = Math.sign(now[0] - before[0]) * 40
  animate(
    targets,
    shift ? { opacity: [0, 1], x: [shift, 0] } : { opacity: [0, 1], y: [14, 0] },
    { duration: 0.38, ease: [0.2, 0, 0, 1], delay: stagger(0.04) },
  )
}, { flush: 'post' })
watch(searchQuery, (query) => {
  if (query !== collectionTerm.value)
    collectionTerm.value = ''
  if (query)
    searching.value = true
  selectedType.value = ''
  category.value = ''
})
watch(sorts, (available) => {
  const key = sort.value
  if (key !== 'default' && key !== 'name' && !available[key])
    sort.value = 'default'
})

function searched(hasResults: boolean) {
  library.metric({ event: 'search', hasResults })
  if (!savedOnly.value && !normalizedSearchUrl.value && !collectionTerm.value)
    store.addRecentSearch(searchQuery.value)
}

function showDetails(id: string) {
  if (isSearching.value && !detailId.value)
    searched(true)
  if (detailId.value)
    detailHistory.push(detailId.value)
  detailOffset.value = 32
  detailId.value = id
}

function toggleSave(item: Listing, source: Source) {
  const order = library.arrangement()
  const kept = selectedIds.value.has(item.id)
  library.toggle(item.id, source)
  if (selectedIds.value.has(item.id) === kept)
    return
  toast.value = { item, order: kept ? order : undefined }
  hideToast()
  if (keep.value?.id === item.id)
    library.metric({ event: 'try', appId: item.id, step: 'saved' })
  keep.value = undefined
}

function undo() {
  if (toast.value?.order)
    library.restore(toast.value.order)
  toast.value = undefined
}

function reportSearch() {
  searchQuery.value = searchbar.value?.$el?.value ?? searchQuery.value
  if (isSearching.value)
    searched(Boolean(normalizedSearchUrl.value || matching.value.length))
  if (normalizedSearchUrl.value)
    void openMiniApp()
}

function reporting(item: Listing | undefined, source: Source) {
  if (!item)
    return {}
  const appId = item.id
  return {
    onPresented() {
      library.metric({ event: 'open', appId, source })
      if (!selectedIds.value.has(appId))
        library.metric({ event: 'try', appId, step: 'opened' })
    },
    onReturn() {
      if (!selectedIds.value.has(appId)) {
        keep.value = item
        hideKeep()
        library.metric({ event: 'try', appId, step: 'shown' })
      }
    },
  }
}

function back() {
  if (detailId.value) {
    if (onEntryDetail.value && !detailHistory.length) {
      void closeModal()
    }
    else {
      detailOffset.value = -24
      detailId.value = detailHistory.pop()
      if (!detailId.value && showAnimations.value && catalogScroll.value)
        animate(catalogScroll.value, { x: [-24, 0], opacity: [0.7, 1] }, flowTransition.value)
    }
  }
  else if ((savedOnly.value || searching.value) && (props.view === 'search' || props.view === 'saved')) {
    void closeModal()
  }
  else if (savedOnly.value || searching.value) {
    savedOnly.value = false
    searching.value = false
    searchQuery.value = ''
    category.value = ''
  }
  else if (category.value) {
    category.value = ''
  }
  else if (sort.value !== 'default') {
    sort.value = 'default'
  }
  else {
    void closeModal()
  }
}

function search() {
  searching.value = true
  category.value = ''
  selectedType.value = ''
  sort.value = 'default'
  typeFilter.value = 'all'
  void nextTick(() => searchbar.value?.$el?.setFocus?.())
}

function viewAdded() {
  library.page = toast.value ? pageOf(toast.value.item.id) : library.page
  void closeModal()
}

async function showGroup(group: Group, type = '') {
  onEntryDetail.value = false
  detailHistory.length = 0
  detailId.value = undefined
  searching.value = false
  savedOnly.value = false
  searchQuery.value = ''
  await nextTick()
  category.value = group
  await nextTick()
  selectedType.value = type
}

const screens = computed(() => detail.value?.media?.screenshots ?? detail.value?.submissions[0]?.screenshots ?? [])
const about = computed(() => detail.value ? detail.value.media?.description || detail.value.submissions[0]?.description || detail.value.description || detail.value.url : '')
const facts = computed(() => {
  const item = detail.value
  if (!item)
    return []
  const network = item.type ? [[i18n.t('Pay with'), item.type === 'nimiq' ? 'NIM' : 'USDT'], [i18n.t('Network'), item.type === 'nimiq' ? 'Nimiq' : 'EVM']] : []
  return [[i18n.t('Category'), library.groupLabels[groupFor(item)]], ...network]
})
const related = computed(() => {
  const item = detail.value
  if (!item)
    return []
  return [...library.listings.values()]
    .filter(app => app.id !== item.id && groupFor(app) === groupFor(item))
    .sort((a, b) => Number(b.category === item.category) - Number(a.category === item.category))
    .slice(0, 6)
})
const typeRows = computed(() => {
  const query = searchQuery.value.trim().toLowerCase()
  const rows = new Map<string, { type: string, group: Group, count: number }>()
  if (!query)
    return []
  for (const app of popularDApps.value.filter(matchesType)) {
    const item = app.id ? library.listings.get(app.id) : undefined
    if (!item?.category?.toLowerCase().includes(query))
      continue
    const group = groupFor(item)
    const row = rows.get(`${group}/${item.category}`) ?? { type: item.category, group, count: 0 }
    row.count++
    rows.set(`${group}/${item.category}`, row)
  }
  return [...rows.values()].sort((a, b) => b.count - a.count)
})

const searchedUrlApp = computed(() => {
  const url = normalizedSearchUrl.value
  if (!url)
    return undefined

  const matchedFeaturedApp = popularDApps.value.find(dapp => normalizeMiniAppUrl(dapp.url) === url)
  const fallbackTitle = new URL(url).hostname

  return {
    url,
    title: matchedFeaturedApp?.name || fallbackTitle,
    description: searchedDescriptions[url]?.text || matchedFeaturedApp?.description,
    icon: matchedFeaturedApp?.icon || store.iconForUrl(url),
    type: matchedFeaturedApp?.type,
    isLoading: searchedDescriptions[url]?.status === 'loading',
  }
})

watch(normalizedSearchUrl, (url) => {
  if (url)
    void ensureDescription(url)
}, { immediate: true })

function isOpeningUrl(url: string): boolean {
  const normalizedUrl = normalizeMiniAppUrl(url)
  return !!normalizedUrl && openingMiniAppUrl.value === normalizedUrl
}

function toUrlTestId(url: string): string {
  const normalizedUrl = normalizeMiniAppUrl(url) || url
  return normalizedUrl.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase()
}

async function openMiniApp(url?: string, title?: string, source: InAppDAppSource = 'search', listing?: Listing, placement: Source = 'search') {
  const resolved = searchedUrlApp.value
  const targetUrl = url || resolved?.url || searchQuery.value
  if (source === 'search' && listing)
    searched(true)
  const appTitle = title || (resolved ? resolved.title : undefined)
  await launchMiniApp({
    url: targetUrl,
    title: appTitle,
    source,
    description: listing?.description ?? resolved?.description,
    icon: listing?.logo || undefined,
    ...reporting(listing ?? [...library.listings.values()].find(item => normalizeMiniAppUrl(item.url) === normalizeMiniAppUrl(targetUrl)), source === 'recent' ? 'recent' : placement),
    language: language.value,
    userFiat: selectedFiat.value,
  })
}

const menuContext = ref<MiniAppMenuContext | null>(null)

function openMenu(context: MiniAppMenuContext) {
  menuContext.value = context
  menuOpen.value = true
}
</script>

<template>
  <IonContent :scroll-y="false" class="text-center">
    <div v-show="!detail" class="mini-apps-flow h-full w-full overflow-hidden">
      <section
        ref="catalogScroll" data-testid="mini-apps-flow-apps"
        class="ion-content-scroll-host mini-apps-flow-step h-full overflow-y-auto"
        :class="{ 'bg-[#f8f8f8]': browse }"
      >
        <header v-if="browse" ref="bar" class="catalog-bar" :class="{ solid, frosted }">
          <div class="flex items-center gap-2">
            <button class="round" :aria-label="$t('Back')" @click="back">
              <IonIcon :icon="chevronBack" />
            </button>
            <h1 class="mr-auto truncate text-xl font-bold leading-tight">
              {{ category ? library.groupLabels[category] : $t('Mini App Catalog') }}
            </h1>
            <button class="round" :aria-label="$t('Search')" @click="search">
              <IonIcon :icon="searchOutline" />
            </button>
            <button class="round" :aria-label="$t('All My Apps')" @click="savedOnly = true; category = ''; typeFilter = 'all'; selectedType = ''">
              <IonIcon :icon="heartOutline" />
            </button>
          </div>
          <nav ref="tabsNav" class="tabs">
            <button :aria-pressed="!category" @click="category = ''; sort = 'default'; typeFilter = 'all'">
              {{ $t('Discover') }}
            </button>
            <button v-for="group in groups.slice(0, 3)" :key="group" :aria-pressed="category === group" @click="category = group">
              {{ library.groupLabels[group] }}
            </button>
            <span v-if="tabX !== undefined" class="tab-line" :class="{ animated: showAnimations }" :style="{ transform: `translateX(${tabX}px)` }" />
          </nav>
        </header>
        <div v-if="showHero && hero" ref="heroCard" class="shrink-0" :style="{ marginTop: `-${barHeight}px` }">
          <article
            :key="hero.id" v-impression :data-app-id="hero.id" data-rail-id="hero" :data-position="heroPosition" class="hero" :class="{ animated: showAnimations }"
            @pointerdown="stopHero()" @click="library.metric({ event: 'tap', appId: hero.id, railId: 'hero', position: heroPosition })"
          >
            <img :src="artwork(hero)" alt="" referrerpolicy="no-referrer" @error="applyIconFallback($event, hero.url)">
            <span class="badge">{{ category ? $t('Featured in {group}', { group: library.groupLabels[category] }) : library.groupLabels[groupFor(hero)] }}</span>
            <button class="hero-title" @click="showDetails(hero.id)">
              <strong>{{ hero.name }}</strong>
              <span class="line-clamp-2">{{ hero.submissions[0]?.tagline || hero.description }}</span>
            </button>
            <p class="meta">
              <template v-if="saves(hero.id)">
                <IonIcon :icon="heart" class="text-[#ff6b3d]" />{{ compact.format(saves(hero.id)!) }} ·
              </template>
              {{ library.groupLabels[groupFor(hero)] }}<template v-if="hero.category">
                · {{ hero.category }}
              </template>
            </p>
            <div class="flex gap-3 items-center">
              <button class="primary" :disabled="isOpeningAny" @click="openMiniApp(hero.url, hero.name, 'featured', hero, 'hero')">
                <IonIcon v-if="hero.category === 'Games'" :icon="play" />{{ hero.category === 'Games' ? $t('Play') : $t('Open') }}
              </button>
              <button
                class="round" :class="{ kept: selectedIds.has(hero.id), press: showAnimations }" :aria-pressed="selectedIds.has(hero.id)" :aria-label="$t('My Apps')" :disabled="!library.ready" @click="toggleSave(hero, 'hero')"
              >
                <IonIcon :icon="selectedIds.has(hero.id) ? heart : heartOutline" />
              </button>
              <button class="round" :aria-label="$t('About')" @click="showDetails(hero.id)">
                <IonIcon :icon="informationCircleOutline" />
              </button>
            </div>
            <div class="thumbs" @click.stop>
              <button v-for="(app, i) in topPicks" :key="app.id" :aria-label="app.name" :aria-pressed="hero === app" @click="heroIndex = i">
                <img :src="artwork(app)" alt="" loading="lazy" referrerpolicy="no-referrer" @error="applyIconFallback($event, app.url)">
              </button>
            </div>
          </article>
        </div>
        <div class="catalog-body flex min-h-full w-full flex-col gap-5 px-6 pb-8 text-left" :class="showHero ? 'sheet' : browse ? 'pt-4' : 'top'">
          <div v-if="savedOnly" class="saved-head">
            <button class="round" :aria-label="$t('Back')" @click="back">
              <IonIcon :icon="chevronBack" />
            </button>
            <h1>{{ $t('All My Apps') }}</h1>
          </div>
          <div v-show="searching || savedOnly" class="flex gap-3 items-center">
            <IonSearchbar
              ref="searchbar"
              v-model="searchQuery"
              :placeholder="savedOnly ? $t('Search my apps') : $t('Search or enter App URL')"
              :debounce="150"
              :clear-icon="closeCircle"
              enterkeyhint="search"
              class="mini-app-searchbar p-0 text-left rounded-full"
              :class="savedOnly ? 'filled' : 'border-2 border-space/15'"
              @keydown.enter="reportSearch"
            />
            <button v-if="!savedOnly" class="text-sky font-semibold" @click="back">
              {{ $t('Cancel') }}
            </button>
          </div>
          <p v-if="savedOnly" class="saved-count">
            <IonIcon :icon="heart" class="text-[#ff6b3d]" />{{ $t('{count} apps in My Apps', { count: library.saved.length }) }}
            <span class="ml-auto">{{ $t('A–Z') }}</span>
          </p>
          <template v-if="searching && !isSearching && !savedOnly">
            <section v-if="filteredRecent.length">
              <div class="search-head">
                <small class="search-label">{{ $t('Recently opened') }}</small>
                <button @click="store.clearRecentlyViewed()">
                  {{ $t('Clear') }}
                </button>
              </div>
              <div class="rail recent">
                <button
                  v-for="dapp in filteredRecent" :key="dapp.url" :data-testid="`recent-dapp-button-${dapp.testId}`"
                  :disabled="isOpeningAny" @click="openMiniApp(dapp.url, dapp.name, 'recent')"
                >
                  <img :src="dapp.icon" alt="" referrerpolicy="no-referrer" @error="applyIconFallback($event, dapp.url)">
                  <span>{{ dapp.name }}</span>
                </button>
              </div>
            </section>
            <section v-if="recentSearches.length">
              <div class="search-head">
                <small class="search-label">{{ $t('Recent searches') }}</small>
                <button @click="recentSearches = []">
                  {{ $t('Clear') }}
                </button>
              </div>
              <div class="chips past">
                <button v-for="term in recentSearches" :key="term" @click="searchQuery = term">
                  <IonIcon :icon="timeOutline" />{{ term }}
                </button>
              </div>
            </section>
            <div v-if="!filteredRecent.length && !recentSearches.length">
              <small class="search-label">{{ $t('Try searching') }}</small>
              <div class="chips mt-3">
                <button v-for="(label, term) in { 'gift cards': $t('gift cards'), 'staking': $t('staking'), 'bills': $t('bills'), 'swap': $t('swap') }" :key="term" @click="searchQuery = term">
                  {{ label }}
                </button>
              </div>
            </div>
          </template>
          <template v-if="isSearching && !savedOnly && !normalizedSearchUrl">
            <div v-if="typeRows.length">
              <small class="search-label">{{ $t('Types of apps') }}</small>
              <button v-for="row in typeRows" :key="`${row.group}/${row.type}`" class="type-row" @click="showGroup(row.group, row.type)">
                <span class="type-icon"><IonIcon :icon="gridOutline" /></span>
                <span class="min-w-0 mr-auto">
                  <strong>{{ row.type }}</strong>
                  <small>{{ $t('in {group} · {count} apps', { group: library.groupLabels[row.group], count: row.count }) }}</small>
                </span>
                <IonIcon :icon="chevronForward" class="text-space/40" />
              </button>
            </div>
            <div class="chips">
              <button :aria-pressed="!category" @click="category = ''">
                {{ $t('All') }} · {{ inCatalog.length }}
              </button>
              <template v-for="[group, items] in grouped" :key="group">
                <button v-if="items.length" :aria-pressed="group === category" @click="category = group">
                  {{ library.groupLabels[group] }} · {{ items.length }}
                </button>
              </template>
            </div>
          </template>
          <section v-if="browse && !isFilterActive && !selectedType && sort === 'default' && ranks.length">
            <div class="section-head">
              <h2>{{ category ? $t('Top 10 in {group}', { group: library.groupLabels[category] }) : curated ? $t('Top picks') : $t('Trending now') }}</h2>
              <button v-if="!category && sorts.opens7d" @click="sort = 'opens7d'">
                {{ $t('See all') }}
              </button>
            </div>
            <p class="section-sub">
              {{ category ? $t('Most opened this week') : curated ? $t('Hand-picked to pay, save and earn') : $t('Most opened to pay, save and earn') }}
            </p>
            <div class="rail">
              <button v-for="(app, i) in ranks" :key="app.id" v-impression :data-app-id="app.id" data-rail-id="trending" :data-position="i" class="rank" @click="library.metric({ event: 'tap', appId: app.id, railId: 'trending', position: i }); showDetails(app.id)">
                <span class="rank-number" aria-hidden="true">{{ i + 1 }}</span>
                <img :src="artwork(app)" alt="" loading="lazy" referrerpolicy="no-referrer" :class="{ contain: artwork(app) === app.logo }" @error="applyIconFallback($event, app.url)">
                <strong>{{ app.name }}</strong>
                <small>
                  <template v-if="saves(app.id)"><IonIcon :icon="selectedIds.has(app.id) ? heart : heartOutline" :class="{ 'text-[#ff6b3d]': selectedIds.has(app.id) }" />{{ compact.format(saves(app.id)!) }} · </template>{{ app.submissions[0]?.tagline || app.description }}
                </small>
              </button>
            </div>
          </section>
          <template v-if="discover">
            <section v-if="growing.length">
              <div class="section-head">
                <h2>{{ $t('Make your money work') }}</h2>
                <button @click="category = 'Earn'">
                  {{ $t('See {group}', { group: library.groupLabels.Earn }) }}
                </button>
              </div>
              <p class="section-sub">
                {{ $t('Earn rewards and save with NIM') }}
              </p>
              <div class="rail">
                <article v-for="(app, i) in growing" :key="app.id" v-impression :data-app-id="app.id" data-rail-id="play_earn" :data-position="i" class="wide">
                  <img :src="artwork(app)" alt="" loading="lazy" referrerpolicy="no-referrer" @error="applyIconFallback($event, app.url)">
                  <button class="wide-title" @click="library.metric({ event: 'tap', appId: app.id, railId: 'play_earn', position: i }); showDetails(app.id)">
                    <img :src="app.logo || store.iconForUrl(app.url)" alt="" referrerpolicy="no-referrer" @error="applyIconFallback($event, app.url)">
                    <span class="min-w-0">
                      <strong>{{ app.name }}</strong>
                      <small>{{ app.submissions[0]?.tagline || app.description }}</small>
                    </span>
                  </button>
                  <button class="open" :disabled="isOpeningAny" @click="openMiniApp(app.url, app.name, 'featured', app, 'rail')">
                    {{ $t('Open') }}
                  </button>
                </article>
              </div>
            </section>
            <section v-if="collections.length">
              <div class="section-head">
                <h2>{{ $t('Collections') }}</h2>
              </div>
              <p class="section-sub">
                {{ $t('Hand-picked by the Nimiq team') }}
              </p>
              <div class="flex flex-col gap-3">
                <button v-for="collection in collections" :key="collection.term" class="collection" @click="collectionTerm = collection.term; searchQuery = collection.term">
                  <img :src="collection.art" alt="" loading="lazy" referrerpolicy="no-referrer">
                  <small>{{ $t('Collection') }}</small>
                  <strong>{{ collection.title }}</strong>
                  <span>{{ collection.ids.size }} {{ collection.ids.size === 1 ? $t('app') : $t('apps') }} · {{ collection.blurb }}</span>
                </button>
              </div>
            </section>
            <section v-if="fresh.length">
              <div class="section-head">
                <h2>{{ thisWeek.length ? $t('New this week') : $t('Recently added') }}</h2>
                <button v-if="sorts.new" @click="sort = 'new'">
                  {{ $t('See all') }}
                </button>
              </div>
              <div class="rail">
                <div v-for="(column, c) in fresh" :key="c" class="fresh">
                  <div v-for="(app, i) in column" :key="app.id" v-impression :data-app-id="app.id" data-rail-id="new" :data-position="c * 3 + i">
                    <MiniAppRow
                      :dapp="app.row"
                      :catalog="true"
                      :opening="isOpeningUrl(app.url)"
                      :disabled="isOpeningAny"
                      @open="openMiniApp(app.url, app.name, 'featured', app, 'rail')"
                      @details="library.metric({ event: 'tap', appId: app.id, railId: 'new', position: c * 3 + i }); showDetails(app.id)"
                      @menu="openMenu"
                    />
                  </div>
                </div>
              </div>
            </section>
            <section>
              <div class="section-head">
                <h2>{{ $t('Browse by category') }}</h2>
              </div>
              <div class="tiles">
                <button v-for="tile in tiles" :key="tile.group" @click="category = tile.group">
                  <span class="min-w-0">
                    <strong>{{ library.groupLabels[tile.group] }}</strong>
                    <small>{{ tile.count }} {{ $t('apps') }}</small>
                  </span>
                  <img v-if="tile.art" :src="tile.art" alt="" loading="lazy" referrerpolicy="no-referrer">
                </button>
              </div>
            </section>
          </template>

          <div v-if="category && browse && !isFilterActive" class="-mb-2">
            <h2 class="text-xl font-bold">
              {{ category === 'Other apps' ? $t('All other apps') : $t('All {group} apps', { group: library.groupLabels[category] }) }}
              <span class="ml-1 text-sm font-semibold text-space/50">{{ current.length }}</span>
            </h2>
            <p class="section-sub">
              {{ blurbs[category] }}
            </p>
          </div>
          <div v-if="(category || selectedType) && types.length" class="chips">
            <button :aria-pressed="!selectedType" @click="selectedType = ''">
              {{ $t('All') }} <span>{{ current.length }}</span>
            </button>
            <button v-for="type in types" :key="type" :aria-pressed="type === selectedType" @click="selectedType = type">
              {{ type }} <span>{{ typeCounts.get(type) }}</span>
            </button>
          </div>
          <div v-if="browse && !discover" class="list-bar">
            <h2 class="mr-auto" :class="category ? 'text-sm text-space/50' : 'font-bold'">
              <template v-if="category">
                {{ matching.length }} {{ $t('apps') }}
              </template>
              <template v-else>
                {{ $t('All Apps') }} · {{ matching.length }}
              </template>
            </h2>
            <label class="pill">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 2.45v11.1M2.45 11 5 13.55 7.55 11M11 13.55V2.45M8.45 5 11 2.45 13.55 5" /></svg>
              <select v-model="sortKey" :aria-label="$t('Sort')">
                <option v-if="!popularDefault && !(browse && !category && !isFilterActive)" value="default">
                  {{ $t('Featured') }}
                </option>
                <option v-if="sorts.opens7d" value="opens7d">
                  {{ $t('Popular') }}
                </option>
                <option v-if="sorts.new" value="new">
                  {{ $t('Newest') }}
                </option>
                <option value="name">
                  {{ $t('A to Z') }}
                </option>
              </select>
            </label>
            <button class="pill" :aria-expanded="filtersOpen" @click="filtersOpen = !filtersOpen">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.45 4.45h11.1M4.42 8h7.16M6.4 11.55h3.2" /></svg>{{ $t('Filter') }}
            </button>
          </div>
          <MiniAppTypeFilter v-show="browse && !discover && (filtersOpen || isFilterActive)" v-model="typeFilter" data-testid="mini-app-type-filter" />

          <MiniAppRow
            v-if="!savedOnly && searchedUrlApp"
            :key="searchedUrlApp.url"
            :dapp="{ url: searchedUrlApp.url, name: searchedUrlApp.title, icon: searchedUrlApp.icon, description: searchedUrlApp.description, type: searchedUrlApp.type }"
            :opening="isOpeningUrl(searchedUrlApp.url)"
            :disabled="isOpeningAny"
            :description-loading="searchedUrlApp.isLoading"
            button-testid="searched-dapp-button"
            :icon-loading-testid="`dapp-icon-loading-${toUrlTestId(searchedUrlApp.url)}`"
            @open="openMiniApp(searchedUrlApp.url, searchedUrlApp.title, 'search')"
            @menu="openMenu"
          />

          <template v-if="isLoading">
            <p class="text-lg font-bold text-space text-left">
              Featured Apps
            </p>
            <div class="flex flex-col gap-4">
              <div v-for="i in 3" :key="i" class="flex items-center gap-3">
                <IonSkeletonText :animated="true" class="w-14 h-14 rounded-full shrink-0" />
                <div class="flex flex-col gap-1 flex-1">
                  <IonSkeletonText :animated="true" class="h-4 w-1/3 rounded" />
                  <IonSkeletonText :animated="true" class="h-3 w-2/3 rounded" />
                </div>
              </div>
            </div>
          </template>

          <template v-else-if="hasLoadError && !isSearching">
            <div data-testid="mini-apps-load-error" class="flex flex-col items-center py-6 text-center">
              <p class="text-sm text-space/60">
                {{ $t('Check your connection and try again.') }}
              </p>
              <IonButton class="mt-4" @click="loadRemoteApps()">
                {{ $t('Try again') }}
              </IonButton>
            </div>
          </template>

          <template v-else-if="!discover && (browse || savedOnly || isSearching)">
            <template v-for="section in sections" :key="section.kind">
              <template v-if="section.apps.length">
                <p v-if="section.kind !== 'list'" class="text-lg font-bold text-space text-left">
                  {{ section.kind === 'top' ? $t('Top result') : section.kind === 'results' ? $t('Apps') : section.kind === 'featured' ? $t('Featured Apps') : $t('All Apps') }}
                </p>
                <div class="rows flex flex-col gap-4 text-left" :class="{ 'top-result': section.kind === 'top' }">
                  <MiniAppRow
                    v-for="dapp in section.apps.slice(0, limit)"
                    :key="dapp.id || dapp.url"
                    :dapp="dapp"
                    :catalog="!!dapp.id"
                    :play="!!dapp.id && library.listings.get(dapp.id)?.category === 'Games'"
                    :featured="section.kind === 'top'"
                    :saves="dapp.id && section.kind !== 'top' ? library.stats.get(dapp.id)?.activeSaves : undefined"
                    :highlight="searchQuery.trim()"
                    :opening="isOpeningUrl(dapp.url)"
                    :disabled="isOpeningAny"
                    :button-testid="`${['all', 'list'].includes(section.kind) ? '' : 'featured-'}dapp-button-${toUrlTestId(dapp.url)}`"
                    :subtitle-testid="`featured-dapp-subtitle-${toUrlTestId(dapp.url)}`"
                    :icon-loading-testid="`dapp-icon-loading-${toUrlTestId(dapp.url)}`"
                    @open="openMiniApp(dapp.url, dapp.name, isSearching ? 'search' : 'featured', dapp.id ? library.listings.get(dapp.id) : undefined, isSearching ? 'search' : 'see_all')"
                    @details="dapp.id && showDetails(dapp.id)"
                    @menu="openMenu"
                  />
                </div>
                <p v-if="section.apps.length > limit" :key="limit" v-more class="loading-more">
                  <svg class="animate-spin text-sky" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" pathLength="100" stroke-dasharray="75 100" /></svg>{{ $t('Loading more · {shown} of {total}', { shown: limit, total: section.apps.length }) }}
                </p>
              </template>
            </template>
            <p v-if="!matching.length && !normalizedSearchUrl" class="text-sm text-space/60 text-center py-6">
              {{ savedOnly && !isSearching ? $t('Add apps with the heart in the catalog.') : $t('No apps found.') }}
            </p>
          </template>
          <button v-if="discover" class="footer" @click="search">
            <strong>{{ $t('Looking for something else?') }}</strong>
            <span>{{ $t('Search, or paste any web app link to open it inside Nimiq Pay.') }}</span>
          </button>
        </div>
      </section>
    </div>

    <AnimatePresence>
      <motion.section
        v-if="detail" :key="detail.id" class="detail ion-content-scroll-host" :class="{ animated: showAnimations }"
        :initial="showAnimations && detailOffset ? { x: detailOffset, opacity: 0.65 } : false"
        :animate="{ x: 0, opacity: 1 }" :exit="showAnimations ? { opacity: 0, scale: 0.97 } : undefined" :transition="flowTransition"
        @scroll.passive="onDetailScroll"
      >
        <div class="scrim" :class="{ show: !detailDark }" />
        <article ref="detailHero" class="detail-hero">
          <img class="art" :src="artwork(detail)" alt="" referrerpolicy="no-referrer" @error="applyIconFallback($event, detail.url)">
          <div class="detail-top">
            <button class="round glass" :aria-label="$t('Back')" @click="back">
              <IonIcon :icon="chevronBack" />
            </button>
            <button class="round glass" :aria-label="$t('Share')" @click="shareMiniApp(detail)">
              <IonIcon :icon="shareOutline" />
            </button>
          </div>
          <div class="identity">
            <img :src="logo(detail)" alt="" referrerpolicy="no-referrer" @error="applyIconFallback($event, detail.url)">
            <span class="min-w-0">
              <strong>{{ detail.name }}</strong>
              <small>{{ library.groupLabels[groupFor(detail)] }}<template v-if="detail.category"> · {{ detail.category }}</template></small>
            </span>
          </div>
          <div ref="detailActions" class="actions">
            <button class="open" :disabled="isOpeningAny" @click="openMiniApp(detail.url, detail.name, 'featured', detail, 'detail')">
              <IonIcon v-if="detail.category === 'Games'" :icon="play" />{{ detail.category === 'Games' ? $t('Play') : $t('Open') }}
            </button>
            <button
              class="round heart" :class="{ kept: selectedIds.has(detail.id), press: showAnimations }" data-testid="detail-heart" :aria-label="$t('My Apps')" :aria-pressed="selectedIds.has(detail.id)" :disabled="!library.ready" @click="toggleSave(detail, 'detail')"
            >
              <IonIcon :icon="selectedIds.has(detail.id) ? heart : heartOutline" />
            </button>
          </div>
          <p v-if="selectedIds.has(detail.id)" class="hint">
            <IonIcon :icon="heart" class="text-[#ff6b3d]" />{{ $t('In your My Apps, page {page}', { page: pageOf(detail.id) }) }}
          </p>
          <p v-else-if="saves(detail.id)" class="hint">
            <IonIcon :icon="heartOutline" />{{ $t('{count} people keep it in My Apps', { count: compact.format(saves(detail.id)!) }) }}
          </p>
        </article>
        <div class="detail-body">
          <dl class="facts">
            <div v-for="[label, value] in facts" :key="label">
              <dt>{{ label }}</dt><dd>{{ value }}</dd>
            </div>
          </dl>
          <div v-if="screens.length" class="rail shots">
            <img v-for="url in screens" :key="url" :src="url" :alt="detail.name" referrerpolicy="no-referrer" loading="lazy" @error="($event.target as HTMLImageElement).hidden = true">
          </div>
          <h2>{{ $t('About') }}</h2>
          <p class="about" :class="{ open: aboutOpen }">
            {{ about }}
          </p>
          <button v-if="!aboutOpen && about.length > 140" class="more" @click="aboutOpen = true">
            {{ $t('Read more') }}
          </button>
          <template v-if="related.length">
            <div class="section-head">
              <h2>{{ $t('You might also like') }}</h2>
              <button @click="showGroup(groupFor(detail))">
                {{ $t('See all') }}
              </button>
            </div>
            <div class="rail">
              <button v-for="app in related" :key="app.id" class="like" @click="showDetails(app.id)">
                <img :src="artwork(app)" alt="" loading="lazy" referrerpolicy="no-referrer" :class="{ contain: artwork(app) === app.logo }" @error="applyIconFallback($event, app.url)">
                <span class="like-title">
                  <img :src="logo(app)" alt="" loading="lazy" referrerpolicy="no-referrer" @error="applyIconFallback($event, app.url)">
                  <span class="min-w-0">
                    <strong>{{ app.name }}</strong>
                    <small>{{ library.groupLabels[groupFor(app)] }}<template v-if="app.category"> · {{ app.category }}</template></small>
                  </span>
                </span>
              </button>
            </div>
          </template>
          <h2>{{ $t('Information') }}</h2>
          <dl class="info">
            <div v-if="detail.developer || detail.submissions[0]?.githubLogin">
              <dt>{{ $t('Developer') }}</dt><dd>{{ detail.developer || detail.submissions[0]?.githubLogin }}</dd>
            </div>
            <div><dt>{{ $t('Website') }}</dt><dd>{{ host(detail.url) }}</dd></div>
            <div v-if="detail.type">
              <dt>{{ $t('Network') }}</dt><dd>{{ detail.type === 'nimiq' ? 'Nimiq' : 'EVM' }}</dd>
            </div>
            <div><dt>{{ $t('Category') }}</dt><dd>{{ library.groupLabels[groupFor(detail)] }}</dd></div>
          </dl>
        </div>
      </motion.section>
    </AnimatePresence>
    <AnimatePresence mode="wait">
      <motion.aside
        v-if="detail && pinned" key="detail-bar" class="detail-bar"
        :initial="showAnimations ? { y: '100%' } : false" :animate="{ y: 0 }" :exit="showAnimations ? { y: '100%' } : undefined" :transition="flowTransition"
      >
        <img :src="logo(detail)" alt="" referrerpolicy="no-referrer" @error="applyIconFallback($event, detail.url)">
        <span class="min-w-0 mr-auto">
          <strong>{{ detail.name }}</strong>
          <small>{{ detail.category || library.groupLabels[groupFor(detail)] }}</small>
        </span>
        <button class="round heart" :class="{ kept: selectedIds.has(detail.id) }" :aria-label="$t('My Apps')" :aria-pressed="selectedIds.has(detail.id)" :disabled="!library.ready" @click="toggleSave(detail, 'detail')">
          <IonIcon :icon="selectedIds.has(detail.id) ? heart : heartOutline" />
        </button>
        <button class="open" :disabled="isOpeningAny" @click="openMiniApp(detail.url, detail.name, 'featured', detail, 'detail')">
          {{ detail.category === 'Games' ? $t('Play') : $t('Open') }}
        </button>
      </motion.aside>
    </AnimatePresence>
    <AnimatePresence>
      <motion.aside
        v-if="keep || toast" :key="keep ? `keep-${keep.id}` : `${toast?.order ? 'removed' : 'added'}-${toast?.item.id}`" class="notice" :class="{ raised: detail && pinned }" role="status"
        :initial="showAnimations ? { y: 16, opacity: 0 } : false"
        :animate="{ y: 0, opacity: 1 }" :exit="showAnimations ? { y: 16, opacity: 0 } : undefined" :transition="flowTransition"
      >
        <template v-if="keep">
          <img :src="logo(keep)" alt="" referrerpolicy="no-referrer" @error="applyIconFallback($event, keep.url)">
          <span class="min-w-0 mr-auto">
            <strong>{{ $t('Keep {name} close', { name: keep.name }) }}</strong>
            <small>{{ $t('Add it to My Apps') }}</small>
          </span>
          <button class="add" :disabled="!library.ready" @click="toggleSave(keep, 'keep_close')">
            <IonIcon :icon="heartOutline" />{{ $t('Add') }}
          </button>
        </template>
        <template v-else-if="toast">
          <img :src="logo(toast.item)" alt="" referrerpolicy="no-referrer" @error="applyIconFallback($event, toast.item.url)">
          <span class="min-w-0 mr-auto">
            <strong>{{ toast.order ? $t('Removed from My Apps') : $t('Added to My Apps') }}</strong>
            <small>{{ toast.order ? $t('{name} is no longer in My Apps', { name: toast.item.name }) : $t('{name} is on page {page} of My Apps', { name: toast.item.name, page: pageOf(toast.item.id) }) }}</small>
          </span>
          <button class="action" @click="toast.order ? undo() : viewAdded()">
            {{ toast.order ? $t('Undo') : $t('View') }}
          </button>
        </template>
      </motion.aside>
    </AnimatePresence>
    <MiniAppActionsSheet
      v-model:open="menuOpen"
      :context="menuContext"
    />
  </IonContent>
</template>

<style scoped>
.mini-app-searchbar {
  --background: transparent;
  --border-radius: 9999px;
  --box-shadow: none;
  --placeholder-color: theme('colors.space.DEFAULT / 60%');
  --icon-color: theme('colors.space.DEFAULT / 40%');
  --clear-button-color: theme('colors.space.DEFAULT / 40%');
}

.mini-app-searchbar :deep(.searchbar-input) { padding-inline: 42px 40px; }

.mini-apps-flow, .detail, .detail-bar, .notice { --ionicon-stroke-width: 48px; }

.mini-apps-flow-step {
  scrollbar-width: none;
}

.mini-apps-flow-step::-webkit-scrollbar {
  display: none;
}
.chips, .rail { display: flex; align-items: center; gap: 10px; }
.catalog-bar { position: sticky; top: 0; z-index: 5; padding: calc(var(--ion-safe-area-top, 0px) + 12px) 16px 0; color: white; text-align: left; transition: background-color .2s ease-out, color .2s ease-out, box-shadow .2s ease-out; }
.catalog-bar.frosted { background: #1f2348e0; -webkit-backdrop-filter: blur(16px); backdrop-filter: blur(16px); }
.catalog-bar.solid { background: #f8f8f8; color: #1f2348; box-shadow: 0 1px 0 #1f234814; }
.catalog-bar h1 { color: inherit; }
.catalog-bar .round { width: 34px; height: 34px; font-size: 18px; background: #ffffff26; }
.catalog-bar.solid .round { background: #1f23480f; }
.tabs { position: relative; display: flex; gap: 24px; padding: 8px 8px 0; }
.tabs button { position: relative; font-size: 16px; font-weight: 700; padding: 6px 0 10px; color: #ffffff99; transition: color .2s ease-out; }
.tabs button[aria-pressed=true] { color: white; }
.solid .tabs button { color: #1f23487a; }
.solid .tabs button[aria-pressed=true] { color: #1f2348; }
.tab-line { position: absolute; left: 0; bottom: 2px; width: 22px; height: 3px; border-radius: 2px; background: white; }
.tab-line.animated { transition: transform .22s ease-out; }
.solid .tab-line { background: #0582ca; }
.chips, .rail { overflow-x: auto; scrollbar-width: none; align-items: stretch; scroll-snap-type: x proximity; }
.rail { margin: 0 -24px; padding: 0 24px; scroll-padding: 0 24px; gap: 14px; }
.rail > * { scroll-snap-align: start; }
.chips button, .secondary, .primary, .pill { flex: none; border-radius: 30px; background: #1f23480c; font-weight: 700; padding: 8px 16px; font-size: 14px; }
.chips button span { margin-left: 2px; font-weight: 600; opacity: .55; }
.chips button[aria-pressed=true] { background: #1f2348; color: white; }
.primary { display: inline-flex; align-items: center; gap: 6px; background: #0582ca; color: white; padding: 12px 28px; font-size: 17px; }
.round { display: grid; place-items: center; flex: none; background: #1f23480c; border-radius: 50%; width: 40px; height: 40px; font-size: 20px; }
.hero { position: relative; overflow: hidden; display: flex; flex-direction: column; align-items: flex-start; justify-content: flex-end; gap: 12px; flex-shrink: 0; min-height: min(660px, 88dvh); padding: 0 24px 60px; background: #1f2348; color: white; text-align: left; }
.hero > img { position: absolute; inset: 0 0 auto; width: 100%; height: 68%; object-fit: cover; }
.hero.animated > img { animation: hero-art .22s ease-out; }
@keyframes hero-art { from { opacity: .5; transform: scale(1.035); } }
.hero::after { content: ''; position: absolute; inset: 0; pointer-events: none; background: linear-gradient(180deg, #1f2348 0, #1f234866 14%, #1f234800 30%, #1f234800 42%, #1f2348d9 62%, #1f2348 72%); }
.hero > :not(img) { position: relative; z-index: 1; }
.badge { font-size: 11px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; padding: 4px 8px; border-radius: 6px; background: #0582ca; }
.hero-title { display: flex; flex-direction: column; gap: 6px; text-align: left; font-size: 16px; color: #ffffffd9; }
.hero-title strong { font-size: 44px; line-height: 1.05; letter-spacing: -0.02em; color: white; overflow-wrap: anywhere; }
.meta { display: flex; align-items: center; gap: 4px; font-size: 14px; color: #ffffffa6; }
.hero .round { width: 48px; height: 48px; font-size: 22px; background: #ffffff24; color: white; }
.hero .round.kept { background: white; color: #ff6b3d; }
.thumbs { display: flex; gap: 12px; margin-top: 8px; }
.thumbs button { width: 56px; height: 56px; padding: 0; border-radius: 14px; overflow: hidden; opacity: .7; transition: opacity .2s ease-out, box-shadow .2s ease-out, transform .35s cubic-bezier(0.2,0,0,1); }
.thumbs button[aria-pressed=true] { opacity: 1; box-shadow: 0 0 0 2px #1f2348, 0 0 0 4px white; transform: scale(1.08); }
.hero.animated :is(.badge, .hero-title, .meta) { animation: rise .5s cubic-bezier(0.2,0,0,1) both; }
.hero.animated .hero-title { animation-delay: 60ms; }
.hero.animated .meta { animation-delay: 120ms; }
@keyframes rise { from { opacity: 0; transform: translateY(14px); } }
.detail.animated :is(.identity, .actions, .hint, .facts, .shots) { animation: rise .45s cubic-bezier(0.2,0,0,1) both; }
.detail.animated .actions { animation-delay: 50ms; }
.detail.animated .hint { animation-delay: 100ms; }
.detail.animated .facts { animation-delay: 150ms; }
.detail.animated .shots { animation-delay: 200ms; }
.thumbs img, .rank img, .tiles img { background: white; outline: 1px solid #1f23480f; outline-offset: -1px; }
.thumbs img { width: 100%; height: 100%; object-fit: cover; }
.sheet { position: relative; z-index: 2; margin-top: -28px; padding-top: 28px; border-radius: 28px 28px 0 0; background: #f8f8f8; }
.catalog-body > section { margin-bottom: 12px; }
.section-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
.section-head h2 { font-size: 20px; font-weight: 800; }
.section-head button { font-size: 15px; font-weight: 700; color: #0582ca; }
.section-sub { margin: 2px 0 14px; font-size: 14px; color: #1f234885; }
.rank { position: relative; flex: none; width: 180px; padding-left: 52px; text-align: left; }
.rank-number { position: absolute; left: -4px; top: 36px; font-size: 148px; font-weight: 800; line-height: 1; letter-spacing: -0.04em; color: #f8f8f8; -webkit-text-stroke: 2px #1f234840; }
.rank img { position: relative; width: 128px; height: 176px; border-radius: 16px; object-fit: cover; margin-bottom: 10px; box-shadow: 0 1.5px 3px #1f23480d, 0 6px 18px #1f234814; }
.rank img.contain { object-fit: contain; padding: 24px 16px; }
.rank strong, .rank small { position: relative; display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.rank small { display: flex; align-items: center; gap: 3px; font-size: 13px; color: #1f234885; }
.wide { position: relative; flex: none; width: 290px; height: 172px; overflow: hidden; border-radius: 18px; display: flex; align-items: flex-end; gap: 10px; padding: 14px; color: white; background: #1f2348; }
.wide > img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.wide::after { content: ''; position: absolute; inset: 0; background: linear-gradient(180deg, #1f234800 35%, #1f2348e6 100%); }
.wide > :not(img) { position: relative; z-index: 1; }
.wide-title { display: flex; flex: 1; min-width: 0; align-items: center; gap: 10px; text-align: left; }
.wide-title img { width: 40px; height: 40px; flex: none; border-radius: 10px; background: white; object-fit: contain; }
.wide-title strong, .wide-title small { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.wide-title small { font-size: 13px; color: #ffffffb3; }
.wide .open { flex: none; padding: 7px 16px; border-radius: 30px; background: white; color: #0582ca; font-weight: 700; font-size: 14px; }
.collection { position: relative; overflow: hidden; display: grid; gap: 4px; min-height: 146px; align-content: end; padding: 20px; border-radius: 18px; background: #1f2348; color: white; text-align: left; }
.collection img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.collection::after { content: ''; position: absolute; inset: 0; background: linear-gradient(90deg, #1f2348f2 0%, #1f2348b3 55%, #1f234833 100%); }
.collection > :not(img) { position: relative; z-index: 1; }
.collection small { font-size: 11px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; color: #ffffffb3; }
.collection strong, .detail h2 { font-size: 20px; font-weight: 800; }
.collection span { font-size: 14px; color: #ffffffbf; }
.fresh { flex: none; width: 86%; display: flex; flex-direction: column; gap: 12px; }
.tiles { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.tiles button { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 12px 12px 12px 16px; border-radius: 16px; background: white; text-align: left; box-shadow: 0 0.34px 2px rgba(0,0,0,0.03), 0 1.5px 3px rgba(0,0,0,0.05), 0 4px 16px rgba(0,0,0,0.07); }
.tiles strong, .tiles small { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tiles small { font-size: 13px; color: #1f234885; }
.tiles img { width: 48px; height: 48px; flex: none; border-radius: 12px; object-fit: cover; }
.list-bar { display: flex; align-items: center; gap: 8px; }
.list-bar .pill { position: relative; display: inline-flex; align-items: center; gap: 7px; height: 34px; padding: 0 16px 0 14px; }
.list-bar .pill svg { width: 16px; height: 16px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.list-bar select { appearance: none; background: transparent; font-weight: 700; outline: none; }
.loading-more { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 12px 0; font-size: 14px; color: #1f234885; }
.loading-more svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; }
.footer { display: grid; gap: 4px; padding: 24px 12px 8px; text-align: center; }
.footer strong { font-size: 16px; color: #1f2348b3; }
.footer span { font-size: 14px; color: #1f234885; }
.text-red { color: #ec4664; }
.top-result { background: white; border-radius: 16px; box-shadow: 0 3px 14px #1f234815; padding: 14px; }
.top { padding-top: calc(var(--ion-safe-area-top, 0px) + 16px); }
.detail { position: absolute; inset: 0; z-index: 3; background: #f8f8f8; overflow-y: auto; text-align: left; scrollbar-width: none; }
.detail::-webkit-scrollbar { display: none; }
.scrim { position: sticky; top: 0; z-index: 4; height: var(--ion-safe-area-top, 0px); margin-bottom: calc(-1 * var(--ion-safe-area-top, 0px)); background: #f8f8f8; opacity: 0; transition: opacity .2s ease-out; }
.scrim.show { opacity: 1; box-shadow: 0 1px 0 #1f234814; }
.detail-hero { position: relative; overflow: hidden; display: flex; flex-direction: column; justify-content: flex-end; gap: 22px; min-height: min(540px, 66dvh); padding: calc(var(--ion-safe-area-top, 0px) + 72px) 24px 60px; background: #1f2348; color: white; }
.detail-hero > .art { position: absolute; inset: 0 0 auto; width: 100%; height: 64%; object-fit: cover; }
.detail-hero::after { content: ''; position: absolute; inset: 0; pointer-events: none; background: linear-gradient(180deg, #1f234899 0, #1f234800 20%, #1f234800 34%, #1f2348e0 54%, #1f2348 64%); }
.detail-hero > :not(.art) { position: relative; z-index: 1; }
.detail-hero > .detail-top { position: absolute; top: calc(var(--ion-safe-area-top, 0px) + 12px); left: 16px; right: 16px; display: flex; justify-content: space-between; }
.glass { width: 40px; height: 40px; font-size: 20px; background: #ffffff2e; color: white; }
.identity { display: flex; align-items: center; gap: 12px; }
.identity > img { width: 70px; height: 70px; flex: none; border-radius: 18px; background: white; object-fit: contain; }
.identity strong { display: block; font-size: 36px; font-weight: 800; line-height: 1.1; letter-spacing: -0.02em; overflow-wrap: anywhere; }
.identity small { display: block; margin-top: 2px; font-size: 15px; color: #ffffffb3; }
.actions { display: flex; align-items: center; gap: 12px; }
.open { display: inline-flex; flex: 1; align-items: center; justify-content: center; gap: 6px; height: 52px; padding: 0 24px; border-radius: 999px; background: var(--radial-gradient-light-blue); color: white; font-size: 17px; font-weight: 700; }
.open:disabled { opacity: .6; }
.heart { width: 52px; height: 52px; font-size: 22px; background: #ffffff24; color: white; transition: background-color .2s ease-out, color .2s ease-out; }
.press { transition: transform .22s ease-out, background-color .2s ease-out, color .2s ease-out; }
.press:active:not(:disabled) { transform: scale(.82); }
.heart.kept ion-icon { animation: pop .35s cubic-bezier(0.175,0.885,0.32,1.275); }
@keyframes pop { from { transform: scale(.4); } }
.heart.kept { background: white; color: #ff6b3d; }
.hint { display: flex; align-items: center; gap: 6px; margin-top: -10px; font-size: 14px; color: #ffffffb3; }
.detail-body { position: relative; z-index: 2; display: flex; flex-direction: column; gap: 12px; margin-top: -28px; padding: 24px 24px calc(var(--ion-safe-area-bottom, 0px) + 112px); border-radius: 28px 28px 0 0; background: #f8f8f8; }
.detail-body > * { flex: none; }
.detail-body h2 { margin-top: 20px; font-size: 18px; font-weight: 800; }
.detail-body .section-head { margin-top: 20px; }
.detail-body .section-head h2 { margin-top: 0; }
.facts { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; padding: 10px 0; border-radius: 16px; background: white; text-align: center; box-shadow: 0 0.34px 2px rgba(0,0,0,0.03), 0 1.5px 3px rgba(0,0,0,0.05), 0 4px 16px rgba(0,0,0,0.07); }
.facts div + div { border-left: 1px solid #1f234814; }
.facts dt { font-size: 11px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: #1f234880; }
.facts dd { margin-top: 2px; font-size: 16px; font-weight: 700; }
.shots { margin-top: 18px; }
.shots img { flex: none; height: 288px; max-width: 80%; border-radius: 16px; object-fit: contain; }
.about { font-size: 15px; color: #1f2348b3; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.about.open { display: block; }
.more { align-self: flex-start; margin-top: -6px; font-size: 15px; font-weight: 700; color: #0582ca; }
.like { flex: none; width: 220px; text-align: left; }
.like > img { width: 100%; height: 124px; border-radius: 16px; object-fit: cover; background: white; outline: 1px solid #1f23480f; outline-offset: -1px; }
.like > img.contain { object-fit: contain; padding: 24px; }
.like-title { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
.like-title img { width: 22px; height: 22px; flex: none; border-radius: 6px; background: white; object-fit: contain; }
.like-title strong, .like-title small { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.like-title small { font-size: 13px; color: #1f234885; }
.info div { display: flex; justify-content: space-between; gap: 16px; padding: 10px 0; border-bottom: 1px solid #1f234814; }
.info dt { color: #1f234880; }
.info dd { font-weight: 700; text-align: right; overflow-wrap: anywhere; }
.detail-bar { position: absolute; left: 0; right: 0; bottom: 0; z-index: 5; display: flex; align-items: center; gap: 12px; padding: 14px 20px calc(var(--ion-safe-area-bottom, 0px) + 14px); border-radius: 24px 24px 0 0; background: white; text-align: left; box-shadow: 0 0 4px rgba(31,35,72,0.03), 0 0 12px rgba(31,35,72,0.05), 0 0 32px rgba(31,35,72,0.06), 0 0 80px rgba(31,35,72,0.07); }
.detail-bar > img { width: 32px; height: 32px; flex: none; border-radius: 8px; object-fit: contain; }
.detail-bar strong, .detail-bar small { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.detail-bar small { font-size: 13px; color: #1f234885; }
.detail-bar .heart { width: 46px; height: 46px; font-size: 20px; background: #1f23480c; color: #1f2348; }
.detail-bar .heart.kept { color: #ff6b3d; }
.detail-bar .open { flex: none; height: 42px; font-size: 16px; }
.notice { position: absolute; left: 16px; right: 16px; bottom: calc(var(--ion-safe-area-bottom, 0px) + 24px); transition: bottom .3s cubic-bezier(0.2,0,0,1); z-index: 6; display: flex; align-items: center; gap: 12px; padding: 12px 12px 12px 14px; border-radius: 18px; background: #1f2348; color: white; text-align: left; box-shadow: 0 18px 38px rgba(31,35,72,0.07), 0 7px 8.5px rgba(31,35,72,0.04), 0 2px 2.5px rgba(31,35,72,0.02); }
.notice.raised { bottom: calc(var(--ion-safe-area-bottom, 0px) + 96px); }
.notice > img { width: 44px; height: 44px; flex: none; border-radius: 12px; background: white; object-fit: contain; }
.notice strong, .notice small { display: block; }
.notice small { font-size: 14px; color: #ffffffb3; }
.notice .action { flex: none; padding: 8px 16px; border-radius: 999px; background: #ffffff26; font-weight: 700; }
.notice button:focus-visible { outline: 2px solid #ffffff80; outline-offset: 2px; }
.notice .add { display: inline-flex; flex: none; align-items: center; gap: 6px; padding: 8px 16px; border-radius: 999px; background: white; color: #0582ca; font-weight: 700; }
.saved-head { display: flex; flex-direction: column; align-items: flex-start; gap: 14px; }
.saved-head .round { width: 36px; height: 36px; font-size: 18px; }
.saved-head h1 { font-size: 24px; font-weight: 800; line-height: 1.2; }
.saved-count { display: flex; align-items: center; gap: 6px; margin-bottom: -4px; font-size: 14px; font-weight: 600; color: #1f234885; }
.mini-app-searchbar.filled { background: #1f23480c; }
.mini-app-searchbar.searchbar-has-focus:not(.filled) { border-color: #0582ca; }
.search-label { display: block; font-size: 12px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; color: #1f234880; }
.search-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
.search-head button { font-size: 14px; font-weight: 700; color: #0582ca; }
.recent { gap: 16px; }
.recent button { display: grid; flex: none; justify-items: center; gap: 8px; width: 64px; font-size: 11px; font-weight: 700; }
.recent img { width: 48px; height: 48px; border-radius: 12px; object-fit: contain; }
.recent span { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.past button { padding: 5px 12px; }
.chips button ion-icon { margin-right: 4px; vertical-align: -2px; color: #1f234880; }
.type-row { display: flex; align-items: center; gap: 12px; width: 100%; padding: 10px 0; text-align: left; }
.type-icon { display: grid; flex: none; place-items: center; width: 36px; height: 36px; border-radius: 10px; background: var(--radial-gradient-light-blue); color: white; font-size: 18px; }
.type-row strong, .type-row small { display: block; }
.type-row small { font-size: 13px; color: #1f234885; }
.rows > * + * { position: relative; }
.rows > * + *::before { content: ''; position: absolute; top: -8.5px; left: 0; right: 68px; height: 1px; background: #1f234814; }
</style>

<script setup lang="ts">
import type { TypeFilterValue } from '@/components/MiniAppTypeFilter.vue'
import type { DAppOpenSource } from '@/lib/analytics'
import type { Listing } from '@/stores/mini-app-catalog'
import type { DApp, MiniAppMenuApp, MiniAppMenuContext, MiniAppType } from '@/stores/mini-apps'
import type { Group, MyAppsMetric, Source } from '@/stores/my-apps'
import { Capacitor, SystemBars, SystemBarsStyle, SystemBarType } from '@capacitor/core'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { StatusBar, Style } from '@capacitor/status-bar'
import { IonButton, IonContent, IonIcon, IonSearchbar, IonSkeletonText, useBackButton } from '@ionic/vue'
import { createReusableTemplate, useElementSize, useEventListener, useTimeoutFn } from '@vueuse/core'
import { chevronBack, chevronDown, chevronForward, closeCircle, gridOutline, heart, heartOutline, searchOutline, timeOutline } from 'ionicons/icons'
import { animate, AnimatePresence, motion, stagger } from 'motion-v'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, TransitionGroup, watch } from 'vue'
import CatalogHero from '@/components/CatalogHero.vue'
import LoadingSpinnerIcon from '@/components/icons/loading-spinner.vue'
import MiniAppDetail from '@/components/MiniAppDetail.vue'
import MiniAppHeartButton from '@/components/MiniAppHeartButton.vue'
import MiniAppIcon from '@/components/MiniAppIcon.vue'
import MiniAppLaunchSplash from '@/components/MiniAppLaunchSplash.vue'
import MiniAppMenu from '@/components/MiniAppMenu.vue'
import MiniAppRow from '@/components/MiniAppRow.vue'
import MiniAppSaveCount from '@/components/MiniAppSaveCount.vue'
import MiniAppTypeFilter from '@/components/MiniAppTypeFilter.vue'
import RoundIconButton from '@/components/RoundIconButton.vue'
import { vFadeIn } from '@/composables/fade-in'
import { vHold } from '@/composables/hold'
import { useDevice } from '@/composables/useDevice'
import { isMiniAppActive } from '@/composables/useMiniAppHost'
import { useModal } from '@/composables/useModal'
import { useSwipeDismiss } from '@/composables/useSwipeDismiss'
import { withoutContext } from '@/i18n/i18n-setup'
import { trackMyAppsMetric } from '@/lib/analytics'
import { glide, glideTiming } from '@/lib/glide'
import { cancelMiniAppLaunch, launchMiniApp, openingMiniAppUrl, warmUpWeb3ProviderScript } from '@/lib/mini-app-launcher'
import { StatusBarColor } from '@/lib/status-bar-color'
import { safeOrigin } from '@/lib/url-safety'
import { useApp } from '@/stores/app'
import { useMiniAppCatalog } from '@/stores/mini-app-catalog'
import { useMiniApps } from '@/stores/mini-apps'
import { artwork, groupFor, groups, tagline, useMyApps } from '@/stores/my-apps'
import { normalizeMiniAppUrl, useMiniAppSearch } from './mini-app-search'

type InAppDAppSource = Exclude<DAppOpenSource, 'deeplink'>
type RailId = Extract<MyAppsMetric, { railId: unknown }>['railId']

const props = defineProps<{ initialCategory?: Group, view?: 'discover' | 'all' | 'search' | 'saved', detailId?: string }>()
const store = useMiniApps()
const catalog = useMiniAppCatalog()
const { popularDApps, featuredDApps, nonFeaturedDApps, isLoading, hasLoadError, descriptionTexts, recentlyViewedDApps, recentSearches } = storeToRefs(store)
const { searchedDescriptions, ensureDescription, loadRemoteApps } = store

const appStore = useApp()
const { language, selectedFiat, showAnimations } = storeToRefs(appStore)
const flowTransition = computed(() => ({ duration: showAnimations.value ? 0.22 : 0, ease: 'easeOut' as const }))

const menu = ref<{ app: MiniAppMenuApp, listing?: Listing, source: Source, anchor: DOMRect, x?: number }>()
const [DefineSectionHead, ReuseSectionHead] = createReusableTemplate<{ title: string, sub?: string, action?: string, onAction?: () => void }>()

const searchQuery = ref('')
const isSearching = computed(() => !!searchQuery.value.trim())
const typeFilter = ref<TypeFilterValue>('all')
function matchesType<T extends { type?: MiniAppType }>(dapp: T): boolean {
  return typeFilter.value === 'all' || dapp.type === typeFilter.value
}
const { filteredApps: searchHits } = useMiniAppSearch(searchQuery, popularDApps, descriptionTexts)
const filteredFeatured = computed(() => featuredDApps.value.filter(matchesType))
const filteredNonFeatured = computed(() => nonFeaturedDApps.value.filter(matchesType))
const isFilterActive = computed(() => typeFilter.value !== 'all')
const isOpeningAny = computed(() => openingMiniAppUrl.value !== null)

const library = useMyApps()
const savedOnly = ref(props.view === 'saved')
const seeAll = shallowRef<{ list: 'new' | 'trending', from: Group | '' }>()
const normalizedSearchUrl = computed(() => savedOnly.value ? undefined : normalizeMiniAppUrl(searchQuery.value))
const detailHistory: string[] = []
const detailOffset = ref(0)
const detailId = ref(props.detailId)
const onEntryDetail = ref(!!props.detailId)
const detail = computed(() => detailId.value ? library.listings.get(detailId.value) : undefined)
const keep = ref<Listing>()
const category = ref<Group | ''>(props.initialCategory ?? '')
const searching = ref(props.view === 'search')
const searchTapped = shallowRef(false)
const selectedType = ref('')
const filtersOpen = ref(false)
const { closeModal } = useModal()
const toast = ref<{ item: Listing, order?: ReturnType<typeof library.arrangement> }>()
const { start: hideToast } = useTimeoutFn(() => {
  toast.value = undefined
}, 4000, { immediate: false })
function dismissKeep() {
  if (keep.value)
    library.metric({ event: 'try', appId: keep.value.id, step: 'dismissed' })
  keep.value = undefined
}
const { start: hideKeep } = useTimeoutFn(dismissKeep, 6000, { immediate: false })
const noticeSwipe = useSwipeDismiss(() => keep.value ? dismissKeep() : toast.value = undefined)
const sort = ref<'default' | 'name' | 'new' | 'opens7d' | 'activeSaves'>(props.view === 'all' ? 'name' : 'default')
const limit = ref(20)
const searchbar = ref()
const catalogScroll = ref<HTMLElement>()
const selectedIds = computed(() => new Set(library.saved.map(app => app.id)))
const collectionId = ref('')
const dates = computed(() => {
  const result = new Map<string, number>()
  for (const app of library.listings.values()) {
    const dates = app.submissions.flatMap(entry => entry.submittedAt ? [Date.parse(entry.submittedAt)] : [])
    if (dates.length)
      result.set(app.id, Math.min(...dates))
  }
  return result
})
const newest = computed(() => [...library.listings.values()].filter(app => dates.value.has(app.id)).sort((a, b) => dates.value.get(b.id)! - dates.value.get(a.id)!))
const thisWeek = computed(() => newest.value.filter(app => dates.value.get(app.id)! >= Date.now() - 7 * 86400_000))
const freshest = computed(() => thisWeek.value.length ? thisWeek.value : newest.value)
const collections = computed(() => catalog.collections.flatMap(({ id, title, description, apps }) => {
  const items = apps.flatMap(app => library.listings.get(app) ?? [])
  return items.length ? [{ id, title, description, ids: new Set(items.map(item => item.id)), art: artwork(items[0]!) }] : []
}))
const dappsById = computed(() => new Map([...popularDApps.value].reverse().flatMap(app => app.id ? [[app.id, app] as const] : [])))
const trending = computed(() => library.topOpened([...library.listings.values()].filter(app => !category.value || groupFor(app) === category.value), 50))
const inCatalog = computed(() => {
  const collection = collections.value.find(item => item.id === collectionId.value)
  const apps = seeAll.value
    ? (seeAll.value.list === 'new' ? freshest.value : trending.value).flatMap(item => dappsById.value.get(item.id) ?? [])
    : collection ? popularDApps.value.filter(item => item.id && collection.ids.has(item.id)) : searchHits.value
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
const typeCounts = computed(() => {
  const counts = new Map<string, number>()
  for (const app of current.value) {
    const type = app.id && library.listings.get(app.id)?.category
    if (type)
      counts.set(type, (counts.get(type) ?? 0) + 1)
  }
  return new Map([...counts].sort(([a], [b]) => a < b ? -1 : 1))
})
const matching = computed(() => selectedType.value ? current.value.filter(item => item.id && library.listings.get(item.id)?.category === selectedType.value) : current.value)
const browse = computed(() => !searching.value && !isSearching.value && !savedOnly.value && !seeAll.value)
const discover = computed(() => browse.value && !category.value && !isFilterActive.value && sort.value === 'default')
const topPicks = computed(() => {
  if (!category.value)
    return library.picks.slice(0, 5)
  return current.value.flatMap(app => app.id ? library.listings.get(app.id) ?? [] : []).slice(0, 5)
})
const showHero = computed(() => browse.value && !!topPicks.value.length && !isFilterActive.value && !selectedType.value)
const browsing = computed(() => browse.value && !detail.value)
const bar = ref<HTMLElement>()
const tabsNav = ref<HTMLElement>()
const tabX = ref<number>()
const { width: tabsWidth } = useElementSize(tabsNav)
watch([tabsNav, tabsWidth, category, language], () => {
  const button = tabsNav.value?.querySelector<HTMLElement>('[aria-pressed=true]')
  tabX.value = button?.offsetWidth ? button.offsetLeft + button.offsetWidth / 2 - 11 : undefined
  if (button)
    tabsNav.value!.scrollLeft = button.offsetLeft - (tabsWidth.value - button.offsetWidth) / 2
}, { flush: 'post' })
const heroCard = ref<HTMLElement>()
const catalogBody = ref<HTMLElement>()
const tabOrder: (Group | '')[] = ['', ...groups]
let touch: { x: number, y: number, pull?: number } | undefined
let tapped: Element | undefined
const launching = ref<{ app: Pick<Listing, 'name' | 'url' | 'logo'>, icon: DOMRect }>()
const { height: barHeight } = useElementSize(bar, undefined, { box: 'border-box' })
const { height: heroHeight } = useElementSize(heroCard, undefined, { box: 'border-box' })
const scrolled = shallowRef(0)
const solid = computed(() => !showHero.value || scrolled.value > heroHeight.value - barHeight.value - 24)
const frosted = computed(() => scrolled.value > 0)
const curated = computed(() => !category.value && !library.opened.length)
const ranks = computed(() => category.value ? trending.value.slice(0, 10) : library.trending)
const tiles = computed(() => [...grouped.value].map(([group, items]) => {
  const top = items.find(app => app.id && library.listings.has(app.id))
  return { group, count: items.length, art: top?.id ? artwork(library.listings.get(top.id)!) : undefined }
}))
const modal = shallowRef<HTMLElement | null>()
const presented = ref(false)
useEventListener(modal, 'ionModalDidPresent', () => presented.value = true)
useEventListener(modal, 'ionModalWillDismiss', () => presented.value = false)
const detailDark = ref(true)
const pinned = ref(false)
watch(detailId, () => {
  detailDark.value = true
  pinned.value = false
})
const darkBar = computed(() => presented.value && !isMiniAppActive.value && !launching.value && (detail.value ? detailDark.value : browsing.value && showHero.value && !solid.value))
let statusBarPaint = Promise.resolve()
function paintStatusBar(dark: boolean) {
  const { isWeb, isAndroid } = useDevice()
  if (isWeb || (isAndroid && !Capacitor.isPluginAvailable('StatusBarColor')))
    return
  statusBarPaint = statusBarPaint.then(async () => {
    await StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light })
    await SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light, bar: SystemBarType.StatusBar })
    if (isAndroid)
      await StatusBarColor.setColor({ color: dark ? '#1F2348' : '#00000000' })
  }).catch(() => {})
}
watch(darkBar, paintStatusBar, { immediate: true })
onBeforeUnmount(() => paintStatusBar(false))
function saves(id: string) {
  return library.stats.get(id)?.activeSaves ?? 0
}
const mostAdded = computed(() => {
  const apps = [...new Set([...library.picks, ...library.listings.values()])].sort((a, b) => saves(b.id) - saves(a.id))
  const top = (group: Group, count: number) => apps.filter(app => groupFor(app) === group).slice(0, count)
  return category.value ? top(category.value, 8) : groups.flatMap(group => top(group, 2))
})
const recent = computed(() => {
  const listed = new Map([...library.listings.values()].map(app => [safeOrigin(app.url), app]))
  return [...new Map(recentlyViewedDApps.value.map(app => [safeOrigin(app.url), app]))]
    .map(([origin, app]) => ({ app, listing: listed.get(origin) }))
    .filter(({ listing }) => listing ? !selectedIds.value.has(listing.id) && (!category.value || groupFor(listing) === category.value) : !category.value)
    .slice(0, 4)
    .map(({ app, listing }) => {
      const { name, url } = listing ?? app
      return { name, url, icon: store.logoFor({ logo: listing?.logo ?? '', url }), listing }
    })
})
const wide = computed(() => {
  if (category.value === 'Other apps')
    return catalog.collections.find(item => item.id === 'play-and-win')?.apps.flatMap(id => library.listings.get(id) ?? []) ?? []
  return category.value ? [] : library.money.filter(app => ['Save', 'Earn'].includes(groupFor(app))).slice(0, 10)
})
const fresh = computed(() => {
  const apps = freshest.value.slice(0, 12).map(app => ({
    ...app,
    row: { name: app.name, url: app.url, icon: store.logoFor(app), description: tagline(app), type: app.type ?? undefined },
  }))
  return Array.from({ length: Math.ceil(apps.length / 3) }, (_, i) => apps.slice(i * 3, i * 3 + 3))
})
const { unregister: unregisterHardwareBack } = useBackButton(101, (processNextHandler) => {
  if (launching.value && openingMiniAppUrl.value) {
    cancelMiniAppLaunch()
    return
  }
  if (isMiniAppActive.value)
    return
  if (menu.value)
    menu.value = undefined
  else if (keep.value)
    keep.value = undefined
  else if (detailId.value || category.value || searching.value || savedOnly.value || seeAll.value)
    back()
  else if (sort.value !== 'default')
    back()
  else
    processNextHandler()
})
onBeforeUnmount(unregisterHardwareBack)

onMounted(() => {
  modal.value = catalogScroll.value?.closest('ion-modal')
  warmUpWeb3ProviderScript()
  void loadRemoteApps()
})

const sorts = computed(() => ({
  new: matching.value.some(item => item.id && dates.value.has(item.id)),
  opens7d: matching.value.some(item => item.id && library.stats.get(item.id)?.opens7d),
  activeSaves: matching.value.some(item => item.id && library.stats.get(item.id)?.activeSaves),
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
  const score = (app: DApp) => app.id ? (key === 'new' ? dates.value.get(app.id) : library.stats.get(app.id)?.[key]) : undefined
  return apps.sort((a, b) => (score(b) ?? -1) - (score(a) ?? -1) || a.name.localeCompare(b.name))
})
const impressions = new Set<string>()
function seen(appId: string, railId: RailId, position: number) {
  const key = `${railId}/${appId}`
  if (impressions.has(key))
    return
  impressions.add(key)
  library.metric({ event: 'impression', appId, railId, position })
}
const observer = typeof IntersectionObserver === 'undefined'
  ? undefined
  : new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const { appId, railId, position } = (entry.target as HTMLElement).dataset as { appId?: string, railId: RailId, position: string }
        if (appId && entry.intersectionRatio >= 0.5)
          seen(appId, railId, Number(position))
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
      return listing ? { ...app, description: library.kind(listing) } : app
    }) }, { kind: 'results', apps: ranked.value.slice(1) }]
  }
  return [{ kind: 'list', apps: ranked.value }]
})
watch(category, (value) => {
  selectedType.value = ''
  if (!value && browse.value)
    library.metric({ event: 'catalog_view', tab: 'discover' })
  else if (value && !seeAll.value)
    trackMyAppsMetric({ event: 'catalog_view', tab: value })
}, { immediate: true })
watch(detailId, (id) => {
  if (id)
    trackMyAppsMetric({ event: 'detail_viewed', appId: id })
}, { immediate: true })
watch(category, (value, previous) => {
  if (!showAnimations.value || previous === undefined || !browse.value)
    return
  const from = `translateX(${Math.sign(groups.findIndex(group => group === value) - groups.findIndex(group => group === previous)) * 28}px)`
  for (const element of [heroCard.value, catalogBody.value])
    element?.animate([{ transform: from, opacity: 0.4 }, { transform: 'none', opacity: 1 }], glideTiming)
}, { flush: 'post' })
watch(isLoading, (loading) => {
  releaseTab()
  if (!loading && showAnimations.value)
    catalogBody.value?.animate({ opacity: [0, 1] }, glideTiming)
}, { flush: 'post' })
watch([searching, searchTapped, filtersOpen, recentSearches, recentlyViewedDApps], ([now], [before]) => {
  if (now === before && showAnimations.value && catalogBody.value)
    void glide(catalogBody.value)
})
watch([category, browse], () => {
  if (!seeAll.value)
    sort.value = 'default'
})

function showTab(group: Group | '') {
  category.value = group
  sort.value = 'default'
  if (!group)
    typeFilter.value = 'all'
}

function centerChip(event: MouseEvent) {
  const row = event.currentTarget as HTMLElement
  const chip = (event.target as Element).closest('button')
  if (chip)
    row.scrollLeft = chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2
}

function startSwipe(event: TouchEvent) {
  releaseTab()
  const target = event.target as Element
  touch = browse.value && event.touches.length === 1 && !target.closest('.rail, .chips, .tabs, .hero')
    ? { x: event.touches[0].clientX, y: event.touches[0].clientY }
    : undefined
}

function pullTab(offset: number) {
  for (const element of [heroCard.value, catalogBody.value]) {
    if (element)
      element.style.transform = offset ? `translate3d(${offset}px, 0, 0)` : ''
  }
}

function moveSwipe(event: TouchEvent) {
  if (!touch || !showAnimations.value || menu.value)
    return
  const dx = event.touches[0].clientX - touch.x
  const dy = event.touches[0].clientY - touch.y
  if (touch.pull === undefined && (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.5))
    return
  const isEdge = tabOrder[tabOrder.indexOf(category.value) + (dx < 0 ? 1 : -1)] === undefined
  touch.pull = dx * (isEdge ? 0.1 : 0.35)
  pullTab(touch.pull)
}

function releaseTab() {
  const pull = touch?.pull
  touch = undefined
  if (!pull)
    return
  pullTab(0)
  for (const element of [heroCard.value, catalogBody.value])
    element?.animate({ transform: [`translateX(${pull}px)`, 'none'] }, glideTiming)
}

function endSwipe(event: TouchEvent) {
  if (!touch)
    return
  const dx = event.changedTouches[0].clientX - touch.x
  const dy = event.changedTouches[0].clientY - touch.y
  const next = tabOrder[tabOrder.indexOf(category.value) + (dx < 0 ? 1 : -1)]
  releaseTab()
  if (!menu.value && next !== undefined && Math.abs(dx) >= 48 && Math.abs(dx) >= Math.abs(dy) * 1.5)
    showTab(next)
}
watch(typeFilter, () => {
  selectedType.value = ''
})
const listInputs = [selectedType, category, searchQuery, typeFilter, sort, savedOnly, seeAll]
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
  const items = listOnly ? rows : [bar.value?.querySelector('h1'), ...Array.from(body.children).flatMap(el => el.classList.contains('rows') ? Array.from(el.children) : el.classList.contains('search-top') ? [] : [el])]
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
  if (query !== collections.value.find(item => item.id === collectionId.value)?.title)
    collectionId.value = ''
  if (query)
    searching.value = true
  selectedType.value = ''
})
watch(searching, () => {
  searchTapped.value = false
})
watch(sorts, (available) => {
  const key = sort.value
  if (key !== 'default' && key !== 'name' && !available[key])
    sort.value = 'default'
})

function searched(hasResults: boolean) {
  library.metric({ event: 'search', hasResults })
  if (!savedOnly.value && !normalizedSearchUrl.value && !collectionId.value)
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

async function reportSearch() {
  searchQuery.value = searchbar.value?.$el?.value ?? searchQuery.value
  await nextTick()
  const topResult = isSearching.value && !savedOnly.value && !normalizedSearchUrl.value && ranked.value[0]?.id
  if (topResult)
    showDetails(topResult)
  else if (isSearching.value)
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
  else if (seeAll.value) {
    category.value = seeAll.value.from
    seeAll.value = undefined
  }
  else if (sort.value !== 'default' && !category.value) {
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
}

function viewAdded() {
  if (toast.value)
    library.show(library.pageOf(toast.value.item.id), 'catalog')
  void closeModal()
}

async function showGroup(group: Group, type = '') {
  onEntryDetail.value = false
  detailHistory.length = 0
  detailId.value = undefined
  searching.value = false
  savedOnly.value = false
  seeAll.value = undefined
  searchQuery.value = ''
  await nextTick()
  category.value = group
  await nextTick()
  selectedType.value = type
}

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
    if (category.value && group !== category.value)
      continue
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

  const matchedFeaturedApp = popularDApps.value.find(dapp => urlKey(dapp.url).normalized === url)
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

const urlKeys = new Map<string, { normalized?: string, testId: string }>()
function urlKey(url: string) {
  let key = urlKeys.get(url)
  if (!key) {
    const normalized = normalizeMiniAppUrl(url)
    key = { normalized, testId: (normalized || url).replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase() }
    urlKeys.set(url, key)
  }
  return key
}

function isOpeningUrl(url: string): boolean {
  const { normalized } = urlKey(url)
  return !!normalized && openingMiniAppUrl.value === normalized
}

function toUrlTestId(url: string): string {
  return urlKey(url).testId
}

const listingByUrl = computed(() => new Map([...library.listings.values()].reverse().map(item => [urlKey(item.url).normalized, item] as const)))
function listingFor(url: string) {
  const { normalized } = urlKey(url)
  return normalized ? listingByUrl.value.get(normalized) : undefined
}

async function openMiniApp(url?: string, title?: string, source: InAppDAppSource = 'search', listing?: Listing, placement: Source = 'search') {
  const resolved = searchedUrlApp.value
  const targetUrl = url || resolved?.url || searchQuery.value
  if (source === 'search' && listing)
    searched(true)
  const appTitle = title || (resolved ? resolved.title : undefined)
  const card = tapped?.closest('.recent button, .wide, .detail-hero, .detail-bar, .app-row') ?? tapped?.closest('button')
  const icon = (card?.querySelector('img:not(.art)') ?? card)?.getBoundingClientRect()
  tapped = undefined
  if (showAnimations.value && icon?.width)
    launching.value = { app: listing ?? { name: appTitle ?? '', url: targetUrl, logo: resolved?.icon ?? '' }, icon }
  await launchMiniApp({
    url: targetUrl,
    title: appTitle,
    source,
    description: listing?.description ?? resolved?.description,
    icon: listing?.logo || undefined,
    ...reporting(listing ?? listingFor(targetUrl), placement),
    language: language.value,
    userFiat: selectedFiat.value,
  })
  if (!openingMiniAppUrl.value && !isMiniAppActive.value)
    launching.value = undefined
}

function openMenu({ app, anchor }: MiniAppMenuContext, x?: number, source: Source = savedOnly.value ? 'my_apps' : searching.value || isSearching.value ? 'search' : discover.value ? 'rail' : 'see_all') {
  void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {})
  menu.value = { app, anchor, x, listing: listingFor(app.url), source }
}

function holdMenu(item: Listing | MiniAppMenuApp, { clientX, clientY }: PointerEvent, source?: Source) {
  const icon = 'submissions' in item ? store.logoFor(item) : item.icon
  openMenu({ app: { name: item.name, url: item.url, icon }, anchor: new DOMRect(clientX, clientY - 24, 0, 48) }, clientX, source)
}

function toggleFromMenu(listing: Listing, source: Source) {
  menu.value = undefined
  toggleSave(listing, source)
}
</script>

<template>
  <DefineSectionHead v-slot="{ title, sub, action, onAction }">
    <div class="section-head">
      <h2>{{ title }}</h2>
      <button v-if="action" @click="onAction?.()">
        {{ action }}
      </button>
    </div>
    <p v-if="sub" class="section-sub">
      {{ sub }}
    </p>
  </DefineSectionHead>
  <IonContent :scroll-y="false" class="text-center">
    <div class="absolute inset-0" :class="{ tactile: showAnimations }" @click.capture="tapped = $event.target as Element">
      <div v-show="!detail" class="mini-apps-flow absolute inset-0 overflow-hidden">
        <section
          ref="catalogScroll" data-testid="mini-apps-flow-apps"
          class="ion-content-scroll-host mini-apps-flow-step h-full overflow-y-auto touch-pan-y"
          :class="{ 'bg-[#f8f8f8]': browse }"
          @touchstart.passive="startSwipe" @touchmove.passive="moveSwipe" @touchend="endSwipe" @touchcancel="releaseTab" @scroll.passive="scrolled = ($event.target as HTMLElement).scrollTop"
        >
          <header v-if="browse" ref="bar" class="catalog-bar" :class="{ solid, frosted }">
            <div class="flex items-center gap-2">
              <RoundIconButton :icon="chevronBack" :label="$t('Back')" @click="back" />
              <h1 class="ml-1.5 mr-auto truncate text-xl font-bold leading-tight">
                {{ category ? library.groupLabels[category] : $t('Mini App Catalog') }}
              </h1>
              <RoundIconButton :icon="searchOutline" :label="$t('Search')" @click="search" />
              <RoundIconButton :icon="heartOutline" :label="$t('All My Apps')" @click="savedOnly = true; category = ''; typeFilter = 'all'; selectedType = ''" />
            </div>
            <nav ref="tabsNav" class="tabs">
              <button :aria-pressed="!category" @click="showTab('')">
                {{ $t('Discover') }}
              </button>
              <button v-for="group in groups" :key="group" :aria-pressed="category === group" @click="category = group">
                {{ library.tabLabels[group] }}
              </button>
              <span v-if="tabX !== undefined" class="tab-line" :class="{ animated: showAnimations }" :style="{ transform: `translateX(${tabX}px)` }" />
            </nav>
          </header>
          <div v-show="showHero" ref="heroCard" class="shrink-0" :style="{ marginTop: `-${barHeight}px` }">
            <CatalogHero
              :picks="topPicks" :category="category" :paused="!!detail" :swipeable="!menu"
              @details="showDetails" @open="app => openMiniApp(app.url, app.name, 'featured', app, 'hero')" @toggle="app => toggleSave(app, 'hero')"
              @menu="(app, event) => holdMenu(app, event, 'hero')" @impression="(appId, position) => seen(appId, 'hero', position)"
            />
          </div>
          <div ref="catalogBody" class="catalog-body flex min-h-full w-full flex-col gap-5 px-6 text-left" :class="showHero ? 'sheet' : browse ? 'pt-4' : 'top'">
            <div v-if="savedOnly || seeAll" class="saved-head">
              <RoundIconButton :icon="chevronBack" :label="$t('Back')" @click="back" />
              <h1>{{ savedOnly ? $t('All My Apps') : seeAll?.from ? $t('Trending in {group}', { group: library.groupLabels[seeAll.from] }) : seeAll?.list === 'trending' ? $t('Trending now') : thisWeek.length ? $t('New this week') : $t('Recently added') }}</h1>
            </div>
            <template v-if="seeAll">
              <div v-if="!seeAll.from" class="chips" @click="centerChip">
                <button :aria-pressed="!category" @click="category = ''">
                  {{ withoutContext($t('All (filter)')) }}
                </button>
                <button v-for="group in groups" :key="group" :aria-pressed="group === category" @click="category = group">
                  {{ library.tabLabels[group] }}
                </button>
              </div>
              <div class="fresh-bar">
                <span>{{ matching.length }} {{ matching.length === 1 ? $t('app') : $t('apps') }}</span>
                <label>
                  <select v-model="sort" :aria-label="$t('Sort')">
                    <option value="default">
                      {{ seeAll.list === 'trending' ? $t('Most opened') : $t('Newest') }}
                    </option>
                    <option v-if="seeAll.list === 'new' && sorts.opens7d" value="opens7d">
                      {{ $t('Most opened') }}
                    </option>
                    <option v-if="sorts.activeSaves" value="activeSaves">
                      {{ $t('Most added') }}
                    </option>
                    <option v-if="seeAll.list === 'trending' && sorts.new" value="new">
                      {{ $t('Newest') }}
                    </option>
                    <option value="name">
                      {{ $t('A to Z') }}
                    </option>
                  </select>
                  <IonIcon :icon="chevronDown" aria-hidden="true" />
                </label>
              </div>
            </template>
            <div v-show="searching || savedOnly" :class="{ 'search-top': searching && !savedOnly }">
              <div class="flex gap-3 items-center">
                <IonSearchbar
                  id="mini-apps-search"
                  ref="searchbar"
                  v-model="searchQuery"
                  :placeholder="savedOnly ? $t('Search my apps') : $t('Search or enter App URL')"
                  :debounce="150"
                  :clear-icon="closeCircle"
                  enterkeyhint="search"
                  class="mini-app-searchbar p-0 text-left rounded-full"
                  :class="savedOnly ? 'filled' : 'border-2 border-space/15'"
                  @focusin="searchTapped = true"
                  @keydown.enter="reportSearch"
                />
                <button v-if="!savedOnly" class="text-sky font-semibold" @click="back">
                  {{ $t('Cancel') }}
                </button>
              </div>
              <div v-if="searching && !savedOnly" class="switch">
                <button v-for="group in tabOrder" :key="group" :aria-pressed="group === category" @click="category = group">
                  {{ group ? library.tabLabels[group] : withoutContext($t('All (filter)')) }}
                </button>
              </div>
            </div>
            <p v-if="savedOnly" class="saved-count">
              <IonIcon :icon="heart" class="text-[#ff6b3d]" />{{ $tc('{count} app in My Apps | {count} apps in My Apps', library.saved.length, { count: library.saved.length }) }}
              <span class="ml-auto">{{ $t('A–Z') }}</span>
            </p>
            <template v-if="searching && !isSearching && !savedOnly">
              <section v-if="recent.length">
                <div class="search-head">
                  <small class="search-label">{{ $t('Recently opened') }}</small>
                  <button @click="recentlyViewedDApps = []">
                    {{ $t('Clear') }}
                  </button>
                </div>
                <div class="recent">
                  <button
                    v-for="app in recent" :key="app.url" v-hold="(event: PointerEvent) => holdMenu(app, event, 'recent')" :data-testid="`recent-dapp-button-${toUrlTestId(app.url)}`"
                    :disabled="isOpeningAny" @click="openMiniApp(app.url, app.name, 'recent', app.listing, 'recent')"
                  >
                    <MiniAppIcon :src="app.icon" :url="app.url" />
                    <span>{{ app.name }}</span>
                  </button>
                </div>
              </section>
              <section v-if="searchTapped && recentSearches.length">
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
              <div v-else-if="searchTapped">
                <small class="search-label">{{ $t('Try searching') }}</small>
                <div class="chips mt-3">
                  <button v-for="(label, term) in { 'gift cards': $t('gift cards'), 'staking': $t('staking'), 'bills': $t('bills'), 'swap': $t('swap') }" :key="term" @click="searchQuery = term">
                    {{ label }}
                  </button>
                </div>
              </div>
              <section v-if="mostAdded.length">
                <ReuseSectionHead :title="$t('Popular')" />
                <div class="covers">
                  <button v-for="app in mostAdded" :key="app.id" v-hold="(event: PointerEvent) => holdMenu(app, event)" @click="showDetails(app.id)">
                    <MiniAppIcon :src="artwork(app) || store.logoFor(app)" :url="app.url" loading="lazy" />
                    <span>
                      <MiniAppIcon :src="store.logoFor(app)" :url="app.url" />
                      <strong>{{ app.name }}</strong>
                    </span>
                  </button>
                </div>
              </section>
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
            </template>
            <template v-if="browse && !isFilterActive && !selectedType && sort === 'default'">
              <section v-if="ranks.length">
                <ReuseSectionHead
                  :title="category ? $t('Trending in {group}', { group: library.groupLabels[category] }) : curated ? $t('Top picks') : $t('Trending now')"
                  :action="curated ? undefined : $t('See all')" :on-action="() => seeAll = { list: 'trending', from: category }"
                />
                <div class="rail">
                  <button v-for="(app, i) in ranks" :key="app.id" v-impression v-hold="(event: PointerEvent) => holdMenu(app, event)" :data-app-id="app.id" data-rail-id="trending" :data-position="i" class="rank" @click="library.metric({ event: 'tap', appId: app.id, railId: 'trending', position: i }); showDetails(app.id)">
                    <span class="rank-number" aria-hidden="true">{{ i + 1 }}</span>
                    <MiniAppIcon :src="artwork(app) || store.logoFor(app)" :url="app.url" loading="lazy" :class="{ contain: artwork(app) === app.logo }" />
                    <strong>{{ app.name }}</strong>
                    <small>
                      <MiniAppSaveCount :count="saves(app.id)" :saved="selectedIds.has(app.id)" /> · {{ tagline(app) }}
                    </small>
                  </button>
                </div>
              </section>
              <section v-if="wide.length && !isLoading">
                <ReuseSectionHead v-if="category" :title="$t('Play & earn NIM')" />
                <ReuseSectionHead
                  v-else
                  :title="$t('Make your money work')" :sub="$t('Earn rewards and save with NIM')"
                  :action="$t('See {group}', { group: library.groupLabels.Earn })" :on-action="() => category = 'Earn'"
                />
                <div class="rail">
                  <article v-for="(app, i) in wide" :key="app.id" v-impression v-hold="(event: PointerEvent) => holdMenu(app, event)" :data-app-id="app.id" data-rail-id="play_earn" :data-position="i" class="wide" @click="if (!($event.target as Element).closest('.open')) { library.metric({ event: 'tap', appId: app.id, railId: 'play_earn', position: i }); showDetails(app.id) }">
                    <MiniAppIcon class="art" :src="artwork(app) || store.logoFor(app)" :url="app.url" loading="lazy" />
                    <button class="wide-title">
                      <MiniAppIcon :src="store.logoFor(app)" :url="app.url" />
                      <span class="min-w-0">
                        <strong>{{ app.name }}</strong>
                        <small>{{ tagline(app) }}</small>
                      </span>
                    </button>
                    <button class="open relative" :disabled="isOpeningAny" :aria-busy="isOpeningUrl(app.url)" @click="openMiniApp(app.url, app.name, 'featured', app, 'rail')">
                      <LoadingSpinnerIcon v-if="isOpeningUrl(app.url)" class="absolute inset-0 m-auto size-4" />
                      <span :class="{ 'opacity-0': isOpeningUrl(app.url) }">{{ app.category === 'Games' ? $t('Play') : $t('Open') }}</span>
                    </button>
                  </article>
                </div>
              </section>
            </template>
            <template v-if="discover && !isLoading">
              <section v-if="collections.length">
                <ReuseSectionHead :title="$t('Collections')" :sub="$t('Hand-picked by the Nimiq team')" />
                <div class="flex flex-col gap-3">
                  <button v-for="collection in collections" :key="collection.id" class="collection" @click="collectionId = collection.id; searchQuery = collection.title">
                    <img v-fade-in :src="collection.art" alt="" loading="lazy" referrerpolicy="no-referrer">
                    <small>{{ $t('Collection') }}</small>
                    <strong>{{ collection.title }}</strong>
                    <span>{{ collection.ids.size }} {{ collection.ids.size === 1 ? $t('app') : $t('apps') }} · {{ collection.description }}</span>
                  </button>
                </div>
              </section>
              <section v-if="fresh.length">
                <ReuseSectionHead :title="thisWeek.length ? $t('New this week') : $t('Recently added')" :action="$t('See all')" :on-action="() => seeAll = { list: 'new', from: '' }" />
                <div class="rail snap">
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
                <ReuseSectionHead :title="$t('Browse by category')" />
                <div class="tiles">
                  <button v-for="tile in tiles" :key="tile.group" @click="category = tile.group">
                    <span class="min-w-0">
                      <strong>{{ library.groupLabels[tile.group] }}</strong>
                      <small>{{ tile.count }} {{ $t('apps') }}</small>
                    </span>
                    <img v-if="tile.art" v-fade-in :src="tile.art" alt="" loading="lazy" referrerpolicy="no-referrer">
                  </button>
                </div>
              </section>
            </template>

            <div v-if="category && browse && !isFilterActive" class="-mb-2">
              <h2 class="text-xl font-bold">
                {{ category === 'Other apps' ? $t('All other apps') : $t('All {group} apps', { group: library.groupLabels[category] }) }}
                <span class="ml-1 text-sm font-semibold text-space/50">{{ current.length }}</span>
              </h2>
            </div>
            <div v-if="browse && (category || selectedType) && typeCounts.size" :key="category" class="chips" @click="centerChip">
              <button :aria-pressed="!selectedType" @click="selectedType = ''">
                {{ withoutContext($t('All (filter)')) }} <span>{{ current.length }}</span>
              </button>
              <button v-for="[type, count] in typeCounts" :key="type" :aria-pressed="type === selectedType" @click="selectedType = type">
                {{ type }} <span>{{ count }}</span>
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
              <div v-if="discover" class="flex flex-col gap-4" aria-hidden="true">
                <IonSkeletonText :animated="true" class="m-0 h-[280px] w-full rounded-3xl" />
                <IonSkeletonText :animated="true" class="m-0 mt-2 h-5 w-2/5 rounded" />
                <div class="-mr-6 flex gap-3.5 overflow-hidden">
                  <IonSkeletonText v-for="i in 3" :key="i" :animated="true" class="m-0 h-[176px] w-[136px] shrink-0 rounded-2xl" />
                </div>
                <IonSkeletonText :animated="true" class="m-0 mt-2 h-5 w-1/3 rounded" />
              </div>
              <div class="flex flex-col gap-4" aria-hidden="true">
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

            <template v-else-if="!discover && (browse || savedOnly || seeAll || isSearching)">
              <template v-for="section in sections" :key="section.kind">
                <template v-if="section.apps.length">
                  <p v-if="section.kind !== 'list'" class="text-lg font-bold text-space text-left">
                    {{ section.kind === 'top' ? $t('Top result') : section.kind === 'results' ? $t('Apps') : section.kind === 'featured' ? $t('Featured Apps') : $t('All Apps') }}
                  </p>
                  <component
                    :is="savedOnly && showAnimations ? TransitionGroup : 'div'" v-bind="savedOnly && showAnimations ? { tag: 'div', name: isSearching ? 'none' : 'row', css: !isSearching } : {}"
                    class="rows flex flex-col gap-4 text-left" :class="{ 'top-result': section.kind === 'top', 'ranked': seeAll?.list === 'trending' && ['default', 'activeSaves'].includes(sort) }"
                    @before-leave="(row: HTMLElement) => { row.style.top = `${row.offsetTop}px` }"
                  >
                    <MiniAppRow
                      v-for="dapp in section.apps.slice(0, limit)"
                      :key="dapp.id || dapp.url"
                      :dapp="dapp"
                      :catalog="!!dapp.id"
                      :play="!!dapp.id && library.listings.get(dapp.id)?.category === 'Games'"
                      :featured="section.kind === 'top'"
                      :saves="dapp.id && section.kind !== 'top' ? saves(dapp.id) : undefined"
                      :saved="!!dapp.id && selectedIds.has(dapp.id)"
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
                  </component>
                  <p v-if="section.apps.length > limit" :key="limit" v-more class="loading-more">
                    <svg class="animate-spin text-sky" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" pathLength="100" stroke-dasharray="75 100" /></svg>{{ $t('Loading more · {shown} of {total}', { shown: limit, total: section.apps.length }) }}
                  </p>
                </template>
              </template>
              <div v-if="isSearching && category && inCatalog.length && !matching.length && !normalizedSearchUrl && !typeRows.length" class="elsewhere">
                <IonIcon :icon="searchOutline" />
                <strong>{{ $t('No {group} apps for “{query}”', { group: library.tabLabels[category], query: searchQuery.trim() }) }}</strong>
                <p>{{ $tc('{count} app matches in other categories. | {count} apps match in other categories.', inCatalog.length, { count: inCatalog.length }) }}</p>
                <button @click="category = ''">
                  {{ $t('Show all {count}', { count: inCatalog.length }) }}
                </button>
              </div>
              <p v-else-if="!matching.length && !normalizedSearchUrl && (savedOnly || !typeRows.length)" class="text-sm text-space/60 text-center py-6">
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
        <MiniAppDetail
          v-if="detail" :key="detail.id" v-model:dark="detailDark" v-model:pinned="pinned" :listing="detail" :offset="detailOffset" :transition="flowTransition"
          @back="back" @open="openMiniApp(detail.url, detail.name, 'featured', detail, 'detail')" @toggle="toggleSave(detail, 'detail')"
          @details="showDetails" @show-group="showGroup" @menu="(app, event) => holdMenu(app, event, 'detail')"
        />
      </AnimatePresence>
      <AnimatePresence mode="wait">
        <motion.aside
          v-if="detail && pinned" key="detail-bar" class="detail-bar"
          :initial="showAnimations ? { y: '100%' } : false" :animate="{ y: 0 }" :exit="showAnimations ? { y: '100%' } : undefined" :transition="flowTransition"
        >
          <MiniAppIcon :src="store.logoFor(detail)" :url="detail.url" />
          <span class="min-w-0 mr-auto">
            <strong>{{ detail.name }}</strong>
            <small>{{ detail.category || library.groupLabels[groupFor(detail)] }}</small>
          </span>
          <MiniAppHeartButton class="heart" :kept="selectedIds.has(detail.id)" :disabled="!library.ready" @click="toggleSave(detail, 'detail')" />
          <button class="open relative" :disabled="isOpeningAny" :aria-busy="isOpeningUrl(detail.url)" @click="openMiniApp(detail.url, detail.name, 'featured', detail, 'detail')">
            <LoadingSpinnerIcon v-if="isOpeningUrl(detail.url)" class="absolute inset-0 m-auto size-4" />
            <span :class="{ 'opacity-0': isOpeningUrl(detail.url) }">{{ detail.category === 'Games' ? $t('Play') : $t('Open') }}</span>
          </button>
        </motion.aside>
      </AnimatePresence>
      <AnimatePresence>
        <motion.aside
          v-if="keep || toast" :key="keep ? `keep-${keep.id}` : `${toast?.order ? 'removed' : 'added'}-${toast?.item.id}`" class="notice" :class="{ raised: detail && pinned }" role="status"
          :initial="showAnimations ? { y: 16, opacity: 0 } : false"
          :animate="{ y: 0, opacity: 1 }" :exit="showAnimations ? noticeSwipe.exit({ y: 16, opacity: 0 }) : undefined" :transition="flowTransition"
          drag="x" drag-snap-to-origin @drag-end="noticeSwipe.endSwipe"
        >
          <template v-if="keep">
            <MiniAppIcon :src="store.logoFor(keep)" :url="keep.url" />
            <span class="min-w-0 mr-auto">
              <strong>{{ $t('Keep {name} close', { name: keep.name }) }}</strong>
              <small>{{ $t('Add it to My Apps') }}</small>
            </span>
            <button class="add" :disabled="!library.ready" @click="toggleSave(keep, 'keep_close')">
              <IonIcon :icon="heartOutline" />{{ $t('Add') }}
            </button>
          </template>
          <template v-else-if="toast">
            <MiniAppIcon :src="store.logoFor(toast.item)" :url="toast.item.url" />
            <span class="min-w-0 mr-auto">
              <strong>{{ toast.order ? $t('Removed from My Apps') : $t('Added to My Apps') }}</strong>
              <small>{{ toast.order ? $t('{name} is no longer in My Apps', { name: toast.item.name }) : $t('{name} is on page {page} of My Apps', { name: toast.item.name, page: library.pageOf(toast.item.id) }) }}</small>
            </span>
            <button class="action" @click="toast.order ? undo() : viewAdded()">
              {{ toast.order ? $t('Undo') : $t('View') }}
            </button>
          </template>
        </motion.aside>
      </AnimatePresence>
      <Transition name="dim" :css="showAnimations">
        <div v-if="menu" class="menu-layer" @click="menu = undefined" />
      </Transition>
      <AnimatePresence>
        <MiniAppMenu
          v-if="menu" :key="menu.app.url" :app="menu.app" :anchor="menu.anchor" :x="menu.x"
          :save="menu.listing && (selectedIds.has(menu.listing.id) ? 'remove' : 'add')" :details="!!menu.listing"
          @details="menu.listing && showDetails(menu.listing.id); menu = undefined"
          @toggle="menu.listing && toggleFromMenu(menu.listing, menu.source)"
          @close="menu = undefined"
        />
      </AnimatePresence>
      <MiniAppLaunchSplash v-model="launching" />
    </div>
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

.mini-apps-flow, .detail-bar, .notice { --ionicon-stroke-width: 48px; }

.mini-apps-flow-step {
  scrollbar-width: none;
}

.mini-apps-flow-step::-webkit-scrollbar {
  display: none;
}
.chips, .rail { display: flex; align-items: center; gap: 10px; }
.catalog-bar { position: sticky; top: 0; z-index: 5; padding: calc(var(--ion-safe-area-top, 0px) + 20px) 16px 0; color: white; text-align: left; transition: background-color .2s ease-out, color .2s ease-out, box-shadow .2s ease-out; }
.catalog-bar.frosted { background: #1f2348e0; -webkit-backdrop-filter: blur(16px); backdrop-filter: blur(16px); }
.catalog-bar.solid { background: #f8f8f8; color: #1f2348; box-shadow: 0 1px 0 #1f234814, 0 6px 18px -6px #1f234829; }
.catalog-bar h1 { color: inherit; }
.catalog-bar .round { width: 34px; height: 34px; font-size: 18px; background: #ffffff26; }
.catalog-bar.solid .round { background: #1f23480f; }
.tabs { position: relative; display: flex; gap: 24px; padding: 8px 8px 2px; overflow-x: auto; scrollbar-width: none; scroll-behavior: smooth; }
.tabs button { position: relative; flex: none; font-size: 16px; font-weight: 700; padding: 6px 0 10px; color: #ffffff99; transition: color .2s ease-out, scale .2s ease-out; }
.tabs button[aria-pressed=true] { color: white; }
.solid .tabs button { color: #1f23487a; }
.solid .tabs button[aria-pressed=true] { color: #1f2348; }
.tab-line { position: absolute; left: 0; bottom: 4px; width: 22px; height: 3px; border-radius: 2px; background: white; }
.tab-line.animated { transition: transform .22s ease-out; }
.solid .tab-line { background: #0582ca; }
:is(.tabs, .switch)::-webkit-scrollbar { display: none; }
.chips, .rail { overflow-x: auto; scrollbar-width: none; align-items: stretch; scroll-snap-type: x proximity; }
.chips { position: relative; scroll-snap-type: x mandatory; }
.chips > * { scroll-snap-align: center; }
.rail { margin: 0 -24px; padding: 0 24px; scroll-padding: 0 24px; gap: 14px; }
.rail > * { scroll-snap-align: start; }
.rail.snap { scroll-snap-type: x mandatory; }
.rail.snap > * { scroll-snap-stop: always; }
.chips button, .pill { flex: none; border-radius: 30px; background: #1f23480c; font-weight: 700; padding: 8px 16px; font-size: 14px; }
.tactile .chips { scroll-behavior: smooth; }
.tactile .chips button { transition: background-color .2s ease-out, color .2s ease-out, scale .2s ease-out; }
.chips button span { margin-left: 2px; font-weight: 600; opacity: .55; }
.chips button[aria-pressed=true] { background: #1f2348; color: white; }
.round { background: #1f23480c; }
.rank img, .tiles img { background: white; outline: 1px solid #1f23480f; outline-offset: -1px; }
.sheet { position: relative; z-index: 2; margin-top: -28px; padding-top: 28px; border-radius: 28px 28px 0 0; background: #f8f8f8; }
.catalog-body { padding-bottom: calc(var(--ion-safe-area-bottom, 0px) + 32px); }
.catalog-body > section { margin-bottom: 12px; }
.section-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
.section-head h2 { font-size: 20px; font-weight: 800; }
.section-head button { font-size: 15px; font-weight: 700; color: #0582ca; }
.section-sub { margin: 2px 0 14px; font-size: 14px; color: #1f234885; }
.section-head + :is(.rail, .tiles) { margin-top: 14px; }
.rank { position: relative; flex: none; width: 180px; padding-left: 52px; text-align: left; }
.rank-number { position: absolute; left: -4px; top: 36px; font-size: 148px; font-weight: 800; line-height: 1; letter-spacing: -0.04em; color: #f8f8f8; -webkit-text-stroke: 4px #babbc6; paint-order: stroke fill; }
.rank img { position: relative; width: 128px; height: 176px; border-radius: 16px; object-fit: cover; margin-bottom: 10px; box-shadow: 0 1.5px 3px #1f23480d, 0 6px 18px #1f234814; }
.rank img.contain { object-fit: contain; padding: 24px 16px; }
.rank strong, .rank small { position: relative; display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.rank small { font-size: 13px; color: #1f234885; }
.wide { position: relative; flex: none; width: 290px; height: 172px; overflow: hidden; border-radius: 18px; display: flex; align-items: flex-end; gap: 10px; padding: 14px; color: white; background: #1f2348; }
.tactile .wide { transition: scale .2s ease-out; }
.tactile .wide:active:not(:has(.open:is(:active, :disabled))) { scale: .97; transition-duration: 80ms; }
.tactile .wide-title:active:not(:disabled) { scale: none; }
.wide > img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.wide::after { content: ''; position: absolute; inset: 0; background: linear-gradient(180deg, #1f234800 35%, #1f2348e6 100%); }
.wide > :not(img) { position: relative; z-index: 1; }
.wide-title { display: flex; flex: 1; min-width: 0; align-items: center; gap: 10px; text-align: left; }
.wide-title img { width: 40px; height: 40px; flex: none; border-radius: 10px; background: white; object-fit: contain; }
.wide-title strong, .wide-title small { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.wide-title small { font-size: 13px; color: #ffffffb3; }
.wide .open { flex: none; height: auto; padding: 7px 16px; border-radius: 30px; background: white; color: #0582ca; font-weight: 700; font-size: 14px; }
.collection { position: relative; overflow: hidden; display: grid; gap: 4px; min-height: 146px; align-content: end; padding: 20px; border-radius: 18px; background: #1f2348; color: white; text-align: left; }
.collection img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.collection::after { content: ''; position: absolute; inset: 0; background: linear-gradient(90deg, #1f2348f2 0%, #1f2348b3 55%, #1f234833 100%); }
.collection > :not(img) { position: relative; z-index: 1; }
.collection small { font-size: 11px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; color: #ffffffb3; }
.collection strong { font-size: 20px; font-weight: 800; }
.collection span { font-size: 14px; color: #ffffffbf; }
.fresh { flex: none; width: 86%; display: flex; flex-direction: column; gap: 12px; }
.tiles { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.tiles button { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 12px 12px 12px 16px; border-radius: 16px; background: white; text-align: left; box-shadow: theme('boxShadow.card'); }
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
.top-result { background: white; border-radius: 16px; box-shadow: 0 3px 14px #1f234815; padding: 14px; }
.top { padding-top: calc(var(--ion-safe-area-top, 0px) + 24px); }
.open { display: inline-flex; flex: 1; align-items: center; justify-content: center; gap: 6px; height: 52px; padding: 0 24px; border-radius: 999px; background: var(--radial-gradient-light-blue); color: white; font-size: 17px; font-weight: 700; }
.open:disabled:not([aria-busy=true]) { opacity: .6; }
.round.heart { width: 52px; height: 52px; font-size: 22px; background: #ffffff24; color: white; transition: background-color .2s ease-out, color .2s ease-out, scale .2s ease-out; }
.heart.kept { background: white; color: #ff6b3d; }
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
.saved-head { display: flex; align-items: center; gap: 14px; }
.saved-head .round { width: 36px; height: 36px; font-size: 18px; }
.saved-head h1 { font-size: 22px; font-weight: 700; line-height: 1.2; }
.fresh-bar { display: flex; align-items: center; justify-content: space-between; margin: -6px 0 -4px; font-size: 14px; font-weight: 600; color: #1f234885; }
.fresh-bar label { position: relative; display: inline-flex; align-items: center; gap: 4px; color: #0582ca; font-weight: 700; }
.fresh-bar select { appearance: none; background: transparent; outline: none; text-align: right; }
.fresh-bar ion-icon { font-size: 14px; }
.menu-layer { position: absolute; inset: 0; z-index: 24; background: #1f234826; }
.dim-enter-active, .dim-leave-active { transition: opacity .22s ease-out; }
.dim-enter-from, .dim-leave-to { opacity: 0; }
.dim-leave-active { pointer-events: none; }
.saved-count { display: flex; align-items: center; gap: 6px; margin-bottom: -4px; font-size: 14px; font-weight: 600; color: #1f234885; }
.mini-app-searchbar.filled { background: #1f23480c; }
.mini-app-searchbar.searchbar-has-focus:not(.filled) { border-color: #0582ca; }
.search-label { display: block; font-size: 12px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; color: #1f234880; }
.search-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
.search-head button { font-size: 14px; font-weight: 700; color: #0582ca; }
.search-top { position: sticky; top: 0; z-index: 4; display: grid; gap: 14px; margin: calc(var(--ion-safe-area-top, 0px) * -1 - 24px) -24px -12px; padding: calc(var(--ion-safe-area-top, 0px) + 24px) 24px 12px; background: white; }
.switch { display: flex; overflow-x: auto; scrollbar-width: none; padding: 4px; border-radius: 999px; background: #1f23480f; }
.switch button { flex: 1 0 auto; height: 36px; padding: 0 12px; border-radius: 999px; font-size: 14px; font-weight: 700; color: #1f234899; transition: background-color .2s ease-out, color .2s ease-out, box-shadow .2s ease-out, scale .2s ease-out; }
.switch button[aria-pressed=true] { background: white; color: #1f2348; box-shadow: 0 1px 4px #1f234829; }
.covers { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 14px; }
.covers button { position: relative; overflow: hidden; aspect-ratio: 1; border-radius: 18px; background: #1f2348; color: white; text-align: left; }
.covers button > img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; transform: scale(1.12); }
.covers button::after { content: ''; position: absolute; inset: 0; background: linear-gradient(180deg, #1f234800 45%, #1f2348e6 100%); }
.covers span { position: absolute; inset: auto 12px 12px; z-index: 1; display: flex; align-items: center; gap: 8px; }
.covers span img { width: 30px; height: 30px; flex: none; border-radius: 8px; background: white; object-fit: contain; }
.covers strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 15px; }
.elsewhere { display: grid; justify-items: center; gap: 6px; padding: 40px 0; text-align: center; }
.elsewhere ion-icon { width: 28px; height: 28px; margin-bottom: 12px; padding: 20px; border-radius: 20px; background: #1f23480c; color: #1f234880; }
.elsewhere strong { font-size: 18px; overflow-wrap: anywhere; }
.elsewhere p { font-size: 15px; color: #1f234885; }
.elsewhere button { margin-top: 14px; padding: 10px 22px; border-radius: 999px; background: #1f23480c; color: #0582ca; font-weight: 700; }
.recent { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); }
.recent button { display: grid; justify-items: center; gap: 6px; font-size: 12px; font-weight: 700; }
.recent img { width: 56px; height: 56px; border-radius: 14px; object-fit: contain; }
.recent span { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.past button { padding: 5px 12px; }
.chips button ion-icon { margin-right: 4px; vertical-align: -2px; color: #1f234880; }
.type-row { display: flex; align-items: center; gap: 12px; width: 100%; padding: 10px 0; text-align: left; }
.type-icon { display: grid; flex: none; place-items: center; width: 36px; height: 36px; border-radius: 10px; background: var(--radial-gradient-light-blue); color: white; font-size: 18px; }
.type-row strong, .type-row small { display: block; }
.type-row small { font-size: 13px; color: #1f234885; }
.rows { position: relative; }
.rows > * + * { position: relative; }
.rows > .row-leave-active { position: absolute; left: 0; right: 0; pointer-events: none; }
.row-enter-active, .row-leave-active, .row-move { transition: opacity .24s ease-out, transform .24s cubic-bezier(0.2,0,0,1); }
.row-enter-from, .row-leave-to { opacity: 0 !important; }
.rows > * + *::before { content: ''; position: absolute; top: -8.5px; left: 0; right: 68px; height: 1px; background: #1f234814; }
.ranked { counter-reset: rank; }
.ranked > * { counter-increment: rank; }
.ranked > *::after { content: counter(rank); order: -1; flex: none; width: 24px; text-align: center; font-weight: 800; color: #1f234866; }
.ranked > *:nth-child(-n+3)::after { color: #0582ca; }
</style>

<script setup lang="ts">
import type { TypeFilterValue } from '@/components/MiniAppTypeFilter.vue'
import type { DAppOpenSource } from '@/lib/analytics'
import type { CompetitionMiniApp, Listing } from '@/stores/mini-app-catalog'
import type { DApp, MiniAppMenuContext, MiniAppType } from '@/stores/mini-apps'
import type { Group, Source } from '@/stores/my-apps'
import { Browser } from '@capacitor/browser'
import { IonBackButton, IonButton, IonButtons, IonIcon, IonSearchbar, IonSkeletonText, useBackButton } from '@ionic/vue'
import { useIntervalFn, useTimeoutFn } from '@vueuse/core'
import { heart, heartOutline, informationCircleOutline, searchOutline, shareOutline } from 'ionicons/icons'
import { animate, AnimatePresence, motion } from 'motion-v'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import CompetitionAppDetail from '@/components/competition/CompetitionAppDetail.vue'
import CompetitionSpotlight from '@/components/competition/CompetitionSpotlight.vue'
import MiniAppsCompetitionView from '@/components/competition/MiniAppsCompetitionView.vue'
import MiniAppActionsSheet from '@/components/MiniAppActionsSheet.vue'
import MiniAppRow from '@/components/MiniAppRow.vue'
import MiniAppTypeFilter from '@/components/MiniAppTypeFilter.vue'
import ModalTemplate from '@/components/ModalTemplate.vue'
import SwipeToDeleteRow from '@/components/SwipeToDeleteRow.vue'
import { isMiniAppActive } from '@/composables/useMiniAppHost'
import { useModal } from '@/composables/useModal'
import { i18n } from '@/i18n/i18n-setup'
import { trackFeatureOpened } from '@/lib/analytics'
import { shareMiniApp } from '@/lib/mini-app-deeplink'
import { applyIconFallback } from '@/lib/mini-app-icons'
import { launchMiniApp, openingMiniAppUrl, warmUpWeb3ProviderScript } from '@/lib/mini-app-launcher'
import { useApp } from '@/stores/app'
import { useMiniAppCatalog } from '@/stores/mini-app-catalog'
import { useMiniApps } from '@/stores/mini-apps'
import { artwork, groupFor, groups, useMyApps } from '@/stores/my-apps'
import { normalizeMiniAppUrl, useMiniAppSearch } from './mini-app-search'

type InAppDAppSource = Exclude<DAppOpenSource, 'deeplink' | 'competition'>

const props = defineProps<{ initialCategory?: Group, view?: 'discover' | 'search' | 'saved', detailId?: string }>()
const store = useMiniApps()
const { popularDApps, featuredDApps, nonFeaturedDApps, isLoading, hasLoadError, descriptionTexts, recentDAppsWithDescriptions } = storeToRefs(store)
const { searchedDescriptions, ensureDescription, loadRemoteApps } = store
const {
  newestCycle: competitionNewestCycle,
  newestCycleApps: competitionNewestCycleApps,
  isLoading: isCompetitionLoading,
} = storeToRefs(useMiniAppCatalog())

const recentDAppsWithTestIds = computed(() =>
  (recentDAppsWithDescriptions.value ?? []).map(dapp => ({ ...dapp, testId: toUrlTestId(dapp.url) })),
)
const appStore = useApp()
const { language, selectedFiat, showAnimations } = storeToRefs(appStore)
const flowStep = shallowRef<'apps' | 'competition' | 'competitionDetail'>('apps')
const selectedCompetitionApp = ref<CompetitionMiniApp>()
const flowTransition = computed(() => ({ duration: showAnimations.value ? 0.22 : 0, ease: 'easeOut' as const }))
const flowOffset = computed(() => ({
  apps: '0%',
  competition: '-100%',
  competitionDetail: '-200%',
})[flowStep.value])
const isOpeningSelectedCompetitionApp = computed(() => !!selectedCompetitionApp.value
  && isOpeningUrl(selectedCompetitionApp.value.url))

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
const showCompetitionSpotlight = computed(() => !isSearching.value
  && typeFilter.value !== 'evm'
  && (isCompetitionLoading.value || competitionNewestCycleApps.value.length > 0))
const isOpeningAny = computed(() => openingMiniAppUrl.value !== null)

const library = useMyApps()
const savedOnly = ref(props.view === 'saved')
const normalizedSearchUrl = computed(() => savedOnly.value ? undefined : normalizeMiniAppUrl(searchQuery.value))
const detailHistory: string[] = []
const detailOffset = ref(0)
const detailId = ref(props.detailId)
const detail = computed(() => detailId.value ? library.listings.get(detailId.value) : undefined)
const keep = ref<Listing>()
const category = ref<Group | ''>(props.initialCategory ?? '')
const searching = ref(props.view === 'search')
const selectedType = ref('')
const filtersOpen = ref(false)
const { closeModal } = useModal()
const added = ref<Listing>()
const { start: hideAdded } = useTimeoutFn(() => {
  added.value = undefined
}, 4000, { immediate: false })
const heroIndex = ref(0)
const sort = ref<'default' | 'name' | 'new' | 'activeSaves' | 'opens7d'>('default')
const limit = ref(20)
const searchbar = ref()
const catalogScroll = ref<HTMLElement>()
const { pause: stopHero } = useIntervalFn(() => {
  if (showAnimations.value && !document.hidden && !detail.value && !isMiniAppActive.value && flowStep.value === 'apps')
    heroIndex.value++
}, 6000)
const selectedIds = computed(() => new Set(library.saved.map(app => app.id)))
const collectionTerm = ref('')
const collections = computed(() => [
  { title: i18n.t('Pay bills'), term: 'bills' },
  { title: i18n.t('Gift cards'), term: 'gift cards' },
  { title: i18n.t('Grow your NIM'), term: 'staking' },
].flatMap(({ title, term }) => {
  const ids = new Set(library.money.filter(item => [item.name, item.description, item.submissions[0]?.tagline].join(' ').toLowerCase().includes(term)).map(item => item.id))
  return ids.size ? [{ title, term, ids }] : []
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
const matchingTypes = computed(() => types.value.filter(type => type.toLowerCase().includes(searchQuery.value.toLowerCase())))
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
const dates = computed(() => {
  const result = new Map<string, number>()
  for (const app of library.listings.values()) {
    const dates = app.submissions.flatMap(entry => entry.submittedAt ? [Date.parse(entry.submittedAt)] : [])
    if (dates.length)
      result.set(app.id, Math.min(...dates))
  }
  return result
})
const rails = computed(() => {
  const all = library.money
  const week = Date.now() - 7 * 86400_000
  return [
    { id: 'trending', apps: library.trending },
    { id: 'play_earn', apps: all.filter(app => ['Save', 'Earn'].includes(groupFor(app))).slice(0, 10) },
    { id: 'new', apps: all.filter(app => (dates.value.get(app.id) ?? 0) >= week).slice(0, 10) },
  ] as const
})
// Keep native webview, action sheet and nested competition navigation ahead of Ionic's modal dismissal.
const { unregister: unregisterHardwareBack } = useBackButton(101, (processNextHandler) => {
  if (isMiniAppActive.value)
    return
  if (menuOpen.value)
    menuOpen.value = false
  else if (keep.value)
    keep.value = undefined
  else if (detailId.value || category.value || searching.value || savedOnly.value)
    back()
  else if (flowStep.value !== 'apps')
    backInMiniAppsFlow()
  else
    processNextHandler()
})
onBeforeUnmount(unregisterHardwareBack)

onMounted(() => {
  if (props.view === 'search')
    search()
  warmUpWeb3ProviderScript()
  void loadRemoteApps()
})

const sorts = computed(() => ({
  new: matching.value.some(item => item.id && dates.value.has(item.id)),
  activeSaves: matching.value.some(item => item.id && library.stats.get(item.id)?.activeSaves),
  opens7d: matching.value.some(item => item.id && library.stats.get(item.id)?.opens7d),
}))
const ranked = computed(() => {
  const key = sort.value
  const apps = [...matching.value]
  if (key === 'default' && !savedOnly.value)
    return apps
  if (key === 'name' || key === 'default' || savedOnly.value)
    return apps.sort((a, b) => a.name.localeCompare(b.name))
  const score = (app: DApp) => app.id ? (key === 'new' ? dates.value.get(app.id) : library.stats.get(app.id)?.[key]) : undefined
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
  if (isSearching.value && !savedOnly.value && sort.value === 'default')
    return [{ kind: 'top', apps: ranked.value.slice(0, 1) }, { kind: 'results', apps: ranked.value.slice(1) }]
  return [{ kind: 'list', apps: ranked.value }]
})
watch(category, (value) => {
  selectedType.value = ''
  heroIndex.value = 0
  if (!value && browse.value)
    library.metric({ event: 'catalog_view', tab: 'discover' })
}, { immediate: true })
watch(typeFilter, () => {
  selectedType.value = ''
})
watch([selectedType, category, searchQuery, typeFilter, sort, savedOnly], () => {
  limit.value = 20
  if (catalogScroll.value)
    catalogScroll.value.scrollTop = 0
})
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

function showDetails(id: string) {
  if (isSearching.value && !detailId.value)
    library.metric({ event: 'search', hasResults: true })
  if (detailId.value)
    detailHistory.push(detailId.value)
  detailOffset.value = 32
  detailId.value = id
}

function toggleSave(item: Listing, source: Source) {
  library.toggle(item.id, source)
  added.value = selectedIds.value.has(item.id) ? item : undefined
  hideAdded()
  if (keep.value?.id === item.id) {
    library.metric({ event: 'try', appId: item.id, step: 'saved' })
    keep.value = undefined
  }
}

function reportSearch() {
  if (isSearching.value)
    library.metric({ event: 'search', hasResults: Boolean(normalizedSearchUrl.value || matching.value.length) })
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
        library.metric({ event: 'try', appId, step: 'shown' })
      }
    },
  }
}

function back() {
  if (detailId.value) {
    if (props.detailId && !detailHistory.length) {
      void closeModal()
    }
    else {
      detailOffset.value = -24
      detailId.value = detailHistory.pop()
      if (!detailId.value && showAnimations.value && catalogScroll.value)
        animate(catalogScroll.value, { x: [-24, 0], opacity: [0.7, 1] }, flowTransition.value)
    }
  }
  else if (savedOnly.value || searching.value) {
    savedOnly.value = false
    searching.value = false
    searchQuery.value = ''
    category.value = ''
    if (props.view === 'search' || props.view === 'saved')
      void closeModal()
  }
  else if (category.value) {
    category.value = ''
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
  library.page = (library.entries.find(entry => entry.id === added.value?.id)?.page ?? -1) + 1
  void closeModal()
}

const screens = computed(() => detail.value?.media?.screenshots ?? detail.value?.submissions[0]?.screenshots ?? [])
const related = computed(() => [...library.listings.values()].filter(item => detail.value && item.id !== detail.value.id && groupFor(item) === groupFor(detail.value)).slice(0, 5))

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
    library.metric({ event: 'search', hasResults: true })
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

function openCompetition() {
  trackFeatureOpened({
    featureName: 'mini_apps',
    source: 'competition_spotlight',
    channel: 'flow',
    activeAsset: appStore.activeAsset,
  })
  flowStep.value = 'competition'
}

function openCompetitionApp(app: CompetitionMiniApp) {
  selectedCompetitionApp.value = app
  flowStep.value = 'competitionDetail'
}

function backInMiniAppsFlow() {
  flowStep.value = flowStep.value === 'competitionDetail' ? 'competition' : 'apps'
}

async function launchCompetitionApp(app: CompetitionMiniApp) {
  await launchMiniApp({
    url: app.url,
    title: app.name,
    source: 'competition',
    ...reporting([...library.listings.values()].find(item => item.url === app.url), 'rail'),
    description: app.description,
    icon: app.icon,
    language: language.value,
    userFiat: selectedFiat.value,
  })
}

async function openCompetitionExternal(url: string) {
  try {
    const target = new URL(url)
    if (target.protocol !== 'http:' && target.protocol !== 'https:')
      return
    await Browser.open({ url: target.toString(), toolbarColor: '#0582CA' })
  }
  catch { }
}
</script>

<template>
  <ModalTemplate :close-all="true" :scroll-y="false">
    <template #leftButton>
      <button v-if="detail || searching || savedOnly || category" slot="start" class="p-3 text-sky font-semibold" @click="back">
        ‹ {{ $t('Back') }}
      </button>
      <IonButtons v-else-if="flowStep !== 'apps'" slot="start">
        <IonBackButton
          data-testid="competition-flow-back"
          default-href="/"
          @click.prevent="backInMiniAppsFlow"
        />
      </IonButtons>
    </template>

    <div v-show="!detail" class="mini-apps-flow -mx-6 h-full min-h-0 w-[calc(100%+3rem)] shrink-0 overflow-hidden">
      <motion.div
        class="flex h-full w-[300%]"
        :initial="false"
        :animate="{ marginLeft: flowOffset }"
        :transition="flowTransition"
      >
        <section
          ref="catalogScroll" data-testid="mini-apps-flow-apps"
          class="ion-content-scroll-host mini-apps-flow-step h-full w-1/3 shrink-0 overflow-y-auto"
          :class="{ 'pointer-events-none': flowStep !== 'apps' }"
          :aria-hidden="flowStep !== 'apps'"
          :inert="flowStep !== 'apps'"
        >
          <div class="flex min-h-full w-full flex-col gap-5 px-6 pb-8 text-left">
            <div v-if="!searching || savedOnly" class="catalog-header">
              <h1 class="font-bold text-xl mr-auto">
                {{ savedOnly ? $t('All My Apps') : $t('Mini App Catalog') }}
              </h1>
              <template v-if="!savedOnly">
                <button class="round" :aria-label="$t('Search')" @click="search">
                  <IonIcon :icon="searchOutline" />
                </button>
                <button class="round" :aria-label="$t('All My Apps')" @click="savedOnly = true; category = ''; typeFilter = 'all'; selectedType = ''">
                  <IonIcon :icon="heartOutline" />
                </button>
              </template>
            </div>
            <div v-if="browse" class="tabs">
              <button :aria-pressed="!category" @click="category = ''">
                {{ $t('Discover') }}
                <motion.span v-if="!category" :layout-id="showAnimations ? 'catalog-tab' : undefined" :transition="flowTransition" />
              </button>
              <button v-for="group in groups.slice(0, 3)" :key="group" :aria-pressed="category === group" @click="category = group">
                {{ library.groupLabels[group] }}
                <motion.span v-if="category === group" :layout-id="showAnimations ? 'catalog-tab' : undefined" :transition="flowTransition" />
              </button>
            </div>
            <div v-show="searching || savedOnly" class="flex gap-3 items-center">
              <IonSearchbar
                ref="searchbar"
                v-model="searchQuery"
                :placeholder="savedOnly ? $t('Search my apps') : $t('Search or enter App URL')"
                :debounce="150"
                enterkeyhint="search"
                class="mini-app-searchbar p-0 border-2 text-left border-space/15 rounded-full"
                @keydown.enter="reportSearch"
              />
              <button v-if="!savedOnly" class="text-sky font-semibold" @click="back">
                {{ $t('Cancel') }}
              </button>
            </div>
            <div v-if="searching && !isSearching && !savedOnly">
              <small class="uppercase font-bold text-space/50">{{ $t('Try searching') }}</small>
              <div class="chips mt-2">
                <button v-for="(label, term) in { 'gift cards': $t('gift cards'), 'staking': $t('staking'), 'bills': $t('bills'), 'swap': $t('swap') }" :key="term" @click="searchQuery = term">
                  {{ label }}
                </button>
              </div>
            </div>
            <template v-if="isSearching && !savedOnly && !normalizedSearchUrl">
              <div v-if="matchingTypes.length">
                <small class="uppercase font-bold text-space/50">{{ $t('Types of apps') }}</small>
                <button v-for="type in matchingTypes" :key="type" class="block py-2 font-bold" @click="selectedType = type">
                  {{ type }}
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
            <article v-if="browse && hero && !isFilterActive && !selectedType && category !== 'Other apps'" :key="hero.id" v-impression :data-app-id="hero.id" data-rail-id="hero" :data-position="heroPosition" class="hero" @pointerdown="stopHero()" @click="library.metric({ event: 'tap', appId: hero.id, railId: 'hero', position: heroPosition })">
              <motion.img
                :src="artwork(hero)" alt="" referrerpolicy="no-referrer"
                :initial="showAnimations ? { opacity: 0.5, scale: 1.035 } : false"
                :animate="{ opacity: 1, scale: 1 }" :transition="flowTransition"
                @error="applyIconFallback($event, hero.url)"
              />
              <button class="hero-title" @click="showDetails(hero.id)">
                <small>{{ library.groupLabels[groupFor(hero)] }}</small>
                <strong>{{ hero.name }}</strong>
                <span class="line-clamp-2">{{ hero.submissions[0]?.tagline || hero.description }}</span>
                <span v-if="library.stats.get(hero.id)?.activeSaves">♡ {{ library.stats.get(hero.id)?.activeSaves }}</span>
              </button>
              <div class="flex gap-2 relative items-center">
                <button class="primary" :disabled="isOpeningAny" @click="openMiniApp(hero.url, hero.name, 'featured', hero, 'hero')">
                  {{ $t('Open') }}
                </button>
                <motion.button
                  :while-press="showAnimations ? { scale: 0.82 } : undefined" :transition="flowTransition"
                  class="round" :aria-pressed="selectedIds.has(hero.id)" :aria-label="$t('My Apps')" :disabled="!library.ready" @click="toggleSave(hero, 'hero')"
                >
                  <IonIcon :icon="selectedIds.has(hero.id) ? heart : heartOutline" :class="{ 'text-red': selectedIds.has(hero.id) }" />
                </motion.button>
                <button class="round" :aria-label="$t('About')" @click="showDetails(hero.id)">
                  <IonIcon :icon="informationCircleOutline" />
                </button>
                <div class="ml-auto flex" @click.stop>
                  <button v-for="(app, i) in topPicks" :key="app.id" :aria-label="app.name" class="py-3 px-0.5" @click="heroIndex = i">
                    <span class="block rounded-full h-1.5 bg-white" :class="hero === app ? 'w-4' : 'opacity-50 w-1.5'" />
                  </button>
                </div>
              </div>
            </article>
            <template v-if="discover">
              <template v-for="rail in rails" :key="rail.id">
                <section v-if="rail.apps.length">
                  <h2 class="text-lg font-bold mb-3">
                    {{ rail.id === 'new' ? $t('New this week') : rail.id === 'trending' ? $t('Trending now') : $t('Make your money work') }}
                  </h2>
                  <div class="rail">
                    <button v-for="(app, i) in rail.apps" :key="app.id" v-impression :data-app-id="app.id" :data-rail-id="rail.id" :data-position="i" class="card" @click="library.metric({ event: 'tap', appId: app.id, railId: rail.id, position: i }); showDetails(app.id)">
                      <img :src="artwork(app)" alt="" loading="lazy" referrerpolicy="no-referrer" @error="applyIconFallback($event, app.url)">
                      <strong><span v-if="rail.id === 'trending'" class="mr-1 text-sky">{{ i + 1 }}</span>{{ app.name }}</strong>
                      <small class="line-clamp-2 text-space/60">{{ app.submissions[0]?.tagline || app.description }}</small>
                    </button>
                  </div>
                </section>
                <section v-if="rail.id === 'play_earn' && collections.length">
                  <h2 class="text-lg font-bold mb-3">
                    {{ $t('Collections') }}
                  </h2>
                  <div class="rail">
                    <button v-for="collection in collections" :key="collection.term" class="collection" @click="collectionTerm = collection.term; searchQuery = collection.term">
                      <small>{{ $t('Collection') }}</small>
                      <strong>{{ collection.title }}</strong>
                      <span>{{ collection.ids.size }} {{ collection.ids.size === 1 ? $t('app') : $t('apps') }}</span>
                    </button>
                  </div>
                </section>
              </template>
              <section>
                <h2 class="text-lg font-bold mb-2">
                  {{ $t('Browse by category') }}
                </h2>
                <button v-for="[group, items] in grouped" :key="group" class="flex w-full items-center py-3 border-b border-space/10" @click="category = group">
                  <strong class="mr-auto">{{ library.groupLabels[group] }}</strong><span class="text-space/50">{{ items.length }} {{ $t('apps') }} ›</span>
                </button>
              </section>
            </template>

            <div v-if="!savedOnly && (browse || isSearching)" class="flex justify-between items-center">
              <h2 class="font-bold">
                {{ category ? library.groupLabels[category] : $t('All Apps') }} · {{ matching.length }}
              </h2>
              <select v-model="sort" class="text-sm bg-transparent" :aria-label="$t('Sort')">
                <option value="default">
                  {{ $t('Default') }}
                </option>
                <option value="name">
                  A–Z
                </option>
                <option v-if="sorts.new" value="new">
                  {{ $t('Newest') }}
                </option>
                <option v-if="sorts.activeSaves" value="activeSaves">
                  {{ $t('Most added') }}
                </option>
                <option v-if="sorts.opens7d" value="opens7d">
                  {{ $t('Most opened') }}
                </option>
              </select>
              <button class="text-sky font-bold" :aria-expanded="filtersOpen" @click="filtersOpen = !filtersOpen">
                {{ $t('Filter') }}
              </button>
            </div>
            <div v-if="(category || selectedType) && types.length" class="chips">
              <button :aria-pressed="!selectedType" @click="selectedType = ''">
                {{ $t('All') }}
              </button>
              <button v-for="type in types" :key="type" :aria-pressed="type === selectedType" @click="selectedType = type">
                {{ type }}
              </button>
            </div>
            <MiniAppTypeFilter v-show="!savedOnly && (filtersOpen || isFilterActive)" v-model="typeFilter" data-testid="mini-app-type-filter" />
            <div v-if="browse && !category && showCompetitionSpotlight" class="-mx-6 w-[calc(100%+3rem)]">
              <CompetitionSpotlight
                :cycle="competitionNewestCycle"
                :entry-count="competitionNewestCycleApps.length"
                :preview-apps="competitionNewestCycleApps"
                :loading="isCompetitionLoading && competitionNewestCycleApps.length === 0"
                :show-animations="showAnimations"
                @open="openCompetition"
              />
            </div>

            <MiniAppRow
              v-if="!savedOnly && searchedUrlApp"
              :key="searchedUrlApp.url"
              :dapp="{ url: searchedUrlApp.url, name: searchedUrlApp.title, icon: searchedUrlApp.icon, description: searchedUrlApp.description, type: searchedUrlApp.type }"
              :opening="isOpeningUrl(searchedUrlApp.url)"
              :disabled="isOpeningAny"
              :description-loading="searchedUrlApp.isLoading"
              button-testid="searched-dapp-button"
              :icon-loading-testid="`dapp-icon-loading-${toUrlTestId(searchedUrlApp.url)}`"
              :menu-testid="`searched-dapp-menu-${toUrlTestId(searchedUrlApp.url)}`"
              @open="openMiniApp(searchedUrlApp.url, searchedUrlApp.title, 'search')"
              @menu="openMenu"
            />

            <template v-if="!savedOnly && !category && !isSearching && filteredRecent.length > 0">
              <p class="text-lg font-bold text-space text-left">
                Recently Viewed
              </p>
              <div class="flex flex-col gap-4 text-left">
                <AnimatePresence :initial="false">
                  <SwipeToDeleteRow
                    v-for="dapp in filteredRecent"
                    :key="dapp.url"
                    :disabled="isOpeningAny"
                    :delete-label="`Remove ${dapp.name} from Recently Viewed`"
                    :delete-testid="`recent-dapp-delete-${dapp.testId}`"
                    @launch="openMiniApp(dapp.url, dapp.name, 'recent')"
                    @delete="store.removeRecentlyViewed(dapp.url)"
                  >
                    <MiniAppRow
                      :dapp="dapp"
                      :opening="isOpeningUrl(dapp.url)"
                      :disabled="isOpeningAny"
                      :tappable="false"
                      :removable="true"
                      :button-testid="`recent-dapp-button-${dapp.testId}`"
                      :menu-testid="`recent-dapp-menu-${dapp.testId}`"
                      @menu="openMenu"
                    />
                  </SwipeToDeleteRow>
                </AnimatePresence>
              </div>
            </template>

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

            <template v-else-if="browse || savedOnly || isSearching">
              <template v-for="section in sections" :key="section.kind">
                <template v-if="section.apps.length">
                  <p v-if="section.kind !== 'list'" class="text-lg font-bold text-space text-left">
                    {{ section.kind === 'top' ? $t('Top result') : section.kind === 'results' ? $t('Apps') : section.kind === 'featured' ? $t('Featured Apps') : $t('All Apps') }}
                  </p>
                  <div class="flex flex-col gap-3 text-left" :class="{ 'top-result': section.kind === 'top' }">
                    <MiniAppRow
                      v-for="dapp in section.apps.slice(0, limit)"
                      :key="dapp.id || dapp.url"
                      :dapp="dapp"
                      :catalog="!!dapp.id"
                      :saves="dapp.id ? library.stats.get(dapp.id)?.activeSaves : undefined"
                      :highlight="searchQuery.trim()"
                      :opening="isOpeningUrl(dapp.url)"
                      :disabled="isOpeningAny"
                      :button-testid="`${['all', 'list'].includes(section.kind) ? '' : 'featured-'}dapp-button-${toUrlTestId(dapp.url)}`"
                      :subtitle-testid="`featured-dapp-subtitle-${toUrlTestId(dapp.url)}`"
                      :icon-loading-testid="`dapp-icon-loading-${toUrlTestId(dapp.url)}`"
                      :menu-testid="`${section.kind === 'featured' ? 'featured-' : ''}dapp-menu-${toUrlTestId(dapp.url)}`"
                      @open="openMiniApp(dapp.url, dapp.name, isSearching ? 'search' : 'featured', dapp.id ? library.listings.get(dapp.id) : undefined, isSearching ? 'search' : 'see_all')"
                      @details="dapp.id && showDetails(dapp.id)"
                      @menu="openMenu"
                    />
                  </div>
                  <button v-if="section.apps.length > limit" class="secondary" @click="limit += 20">
                    {{ $t('Show more') }}
                  </button>
                </template>
              </template>
              <p v-if="!matching.length && !normalizedSearchUrl" class="text-sm text-space/60 text-center py-6">
                {{ savedOnly && !isSearching ? $t('Add apps with the heart in the catalog.') : $t('No apps found.') }}
              </p>
            </template>
          </div>
        </section>

        <section
          data-testid="mini-apps-flow-competition"
          class="h-full w-1/3 shrink-0"
          :class="{ 'pointer-events-none': flowStep !== 'competition' }"
          :aria-hidden="flowStep !== 'competition'"
          :inert="flowStep !== 'competition'"
        >
          <MiniAppsCompetitionView @select="openCompetitionApp" />
        </section>

        <section
          data-testid="mini-apps-flow-competition-detail"
          class="h-full w-1/3 min-w-0 shrink-0 overflow-hidden px-6"
          :class="{ 'pointer-events-none': flowStep !== 'competitionDetail' }"
          :aria-hidden="flowStep !== 'competitionDetail'"
          :inert="flowStep !== 'competitionDetail'"
        >
          <CompetitionAppDetail
            v-if="selectedCompetitionApp"
            :key="selectedCompetitionApp.url"
            :app="selectedCompetitionApp"
            :opening="isOpeningSelectedCompetitionApp"
            @open="launchCompetitionApp"
            @open-external="openCompetitionExternal"
          />
        </section>
      </motion.div>
    </div>

    <motion.section
      v-if="detail" :key="detail.id" class="detail ion-content-scroll-host"
      :initial="showAnimations && detailOffset ? { x: detailOffset, opacity: 0.65 } : false"
      :animate="{ x: 0, opacity: 1 }" :transition="flowTransition"
    >
      <article class="hero">
        <img :src="artwork(detail)" alt="" referrerpolicy="no-referrer" @error="applyIconFallback($event, detail.url)">
        <div class="hero-title">
          <small>{{ library.groupLabels[groupFor(detail)] }}</small>
          <strong>{{ detail.name }}</strong>
          <span>{{ detail.submissions[0]?.tagline || detail.category }}</span>
        </div>
        <div class="relative flex gap-2 items-center">
          <button class="primary" :disabled="isOpeningAny" @click="openMiniApp(detail.url, detail.name, 'featured', detail, 'detail')">
            {{ $t('Open') }}
          </button>
          <motion.button
            :while-press="showAnimations ? { scale: 0.82 } : undefined" :transition="flowTransition"
            class="round" data-testid="detail-heart" :aria-label="$t('My Apps')" :aria-pressed="selectedIds.has(detail.id)" :disabled="!library.ready" @click="toggleSave(detail, 'detail')"
          >
            <IonIcon :icon="selectedIds.has(detail.id) ? heart : heartOutline" :class="{ 'text-red': selectedIds.has(detail.id) }" />
          </motion.button>
          <button class="round ml-auto" :aria-label="$t('Share')" @click="shareMiniApp(detail)">
            <IonIcon :icon="shareOutline" />
          </button>
        </div>
      </article>
      <p v-if="selectedIds.has(detail.id)" class="text-sky font-semibold">
        {{ $t('In your My Apps') }}
      </p>
      <p v-else-if="library.stats.get(detail.id)?.activeSaves">
        ♡ {{ library.stats.get(detail.id)?.activeSaves }} {{ $t('active saves') }}
      </p>
      <div v-if="screens.length" class="rail">
        <img v-for="url in screens" :key="url" :src="url" :alt="detail.name" class="h-72 max-w-[80%] object-contain rounded-2xl" referrerpolicy="no-referrer" loading="lazy" @error="($event.target as HTMLImageElement).hidden = true">
      </div>
      <h2>{{ $t('About') }}</h2>
      <p>{{ detail.media?.description || detail.submissions[0]?.description || detail.description || detail.url }}</p>
      <template v-if="related.length">
        <h2>{{ $t('You might also like') }}</h2>
        <div class="rail">
          <button v-for="app in related" :key="app.id" class="w-24 shrink-0" @click="showDetails(app.id)">
            <img class="size-14 object-contain rounded-xl mb-2 mx-auto" :src="app.logo || store.iconForUrl(app.url)" alt="" referrerpolicy="no-referrer" @error="applyIconFallback($event, app.url)">
            <span class="truncate block">{{ app.name }}</span>
          </button>
        </div>
      </template>
      <h2>{{ $t('Information') }}</h2>
      <dl>
        <div v-if="detail.developer || detail.submissions[0]?.githubLogin">
          <dt>{{ $t('Developer') }}</dt><dd>{{ detail.developer || detail.submissions[0]?.githubLogin }}</dd>
        </div>
        <div><dt>{{ $t('Website') }}</dt><dd>{{ detail.url }}</dd></div>
        <div v-if="detail.type">
          <dt>{{ $t('Network') }}</dt><dd>{{ detail.type === 'nimiq' ? 'Nimiq' : 'EVM' }}</dd>
        </div>
        <div><dt>{{ $t('Category') }}</dt><dd>{{ library.groupLabels[groupFor(detail)] }}</dd></div>
      </dl>
    </motion.section>
    <motion.aside
      v-if="keep || added" :key="keep ? 'keep' : `added-${added?.id}`" class="notice" role="status"
      :initial="showAnimations ? { y: 16, opacity: 0 } : false"
      :animate="{ y: 0, opacity: 1 }" :transition="flowTransition"
    >
      <template v-if="keep">
        <strong>{{ $t('Keep {name} close', { name: keep.name }) }}</strong>
        <button class="primary" @click="toggleSave(keep, 'keep_close')">
          {{ $t('Add') }}
        </button>
        <button :aria-label="$t('Close')" @click="library.metric({ event: 'try', appId: keep.id, step: 'dismissed' }); keep = undefined">
          ×
        </button>
      </template>
      <template v-else>
        <strong>{{ $t('Added to My Apps') }}</strong>
        <button class="font-bold text-sky" @click="viewAdded">
          {{ $t('View') }}
        </button>
      </template>
    </motion.aside>
    <MiniAppActionsSheet
      v-model:open="menuOpen"
      :context="menuContext"
      @remove="menuContext && store.removeRecentlyViewed(menuContext.app.url)"
    />
  </ModalTemplate>
</template>

<style scoped>
.mini-apps-flow {
  /* Inside a sheet modal Ionic zeroes --ion-safe-area-top and keeps the root value in --ion-modal-offset-top */
  height: calc(100dvh - 5.5rem - var(--ion-modal-offset-top, var(--ion-safe-area-top, 0px)) - var(--ion-safe-area-bottom, 0px));
}

.mini-app-searchbar {
  --background: transparent;
  --border-radius: 9999px;
  --box-shadow: none;
  --placeholder-color: theme('colors.space.DEFAULT / 60%');
  --icon-color: theme('colors.space.DEFAULT / 40%');
  --clear-button-color: theme('colors.space.DEFAULT / 40%');
}

.mini-apps-flow-step {
  scrollbar-width: none;
}

.mini-apps-flow-step::-webkit-scrollbar {
  display: none;
}
.catalog-header, .notice, .tabs, .chips, .rail, dl div { display: flex; align-items: center; gap: 10px; }
.tabs { position: sticky; top: 0; z-index: 3; background: white; justify-content: space-between; padding: 8px 0; }
.tabs button { position: relative; font-size: 15px; font-weight: 700; padding: 5px 2px 8px; color: #1f23487a; }
.tabs button[aria-pressed=true] { color: #1f2348; }
.tabs button span { position: absolute; inset: auto 0 0; height: 3px; border-radius: 2px; background: #0582ca; }
.chips, .rail { overflow-x: auto; scrollbar-width: none; align-items: stretch; scroll-snap-type: x proximity; }
.rail { margin-right: -24px; padding-right: 24px; gap: 14px; }
.rail > * { scroll-snap-align: start; }
.chips button, .secondary, .primary { flex: none; border-radius: 30px; background: #1f23480c; font-weight: 700; padding: 8px 16px; font-size: 14px; }
.chips button[aria-pressed=true] { background: #1f2348; color: white; }
.primary { background: #0582ca; color: white; padding: 10px 24px; }
.round { display: grid; place-items: center; background: #1f23480c; border-radius: 50%; width: 40px; height: 40px; font-size: 20px; }
.hero { background: #1f2348; color: white; position: relative; overflow: hidden; border-radius: 24px; padding: 20px; text-align: left; min-height: 260px; display: flex; flex-direction: column; justify-content: flex-end; gap: 16px; flex-shrink: 0; }
.hero > img, .hero::after { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.hero::after { content: ''; pointer-events: none; background: linear-gradient(10deg,#111536 4%,#111536de 42%,#11153642 95%); }
.hero > :not(img) { z-index: 1; }
.hero-title { text-align: left; position: relative; display: flex; flex-direction: column; gap: 5px; font-size: 14px; }
.hero-title strong { font-size: 30px; line-height: 1.15; overflow-wrap: anywhere; }
.hero-title small, .collection small { font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 1px; }
.text-red { color: #ec4664; }
.hero .round { background: #ffffff30; }
.hero .primary { color: #0582ca; background: white; }
.card { flex: 0 0 46%; text-align: left; align-self: flex-start; }
.card img { border-radius: 18px; object-fit: cover; width: 100%; aspect-ratio: 1.4; margin-bottom: 9px; }
.card strong { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.collection { flex: 0 0 70%; background: linear-gradient(125deg,#0065ab,#439eda); color: white; border-radius: 20px; padding: 20px; text-align: left; display: grid; gap: 6px; }
.collection:nth-child(2) { background: linear-gradient(125deg,#007579,#37b696); }
.collection:nth-child(3) { background: linear-gradient(125deg,#524da0,#9484d1); }
.collection strong, .detail h2 { font-size: 19px; font-weight: 800; }
.collection span { font-size: 14px; }
.top-result, .notice { background: white; border-radius: 16px; box-shadow: 0 3px 14px #1f234815; padding: 14px; }
.detail { position: absolute; inset: 0; padding: 0 24px 96px; background: white; overflow-y: auto; text-align: left; display: flex; flex-direction: column; gap: 16px; }
.detail > * { flex: none; }
dl div { justify-content: space-between; border-bottom: 1px solid #1f234816; padding: 10px 0; }
dd { text-align: right; overflow-wrap: anywhere; }
dt { color: #1f234880; }
.notice { position: absolute; left: 16px; right: 16px; bottom: 84px; z-index: 4; justify-content: space-between; }
</style>

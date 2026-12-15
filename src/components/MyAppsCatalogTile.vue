<script setup lang="ts">
import type { DApp } from '@/stores/mini-apps'
import { IonIcon } from '@ionic/vue'
import { useIntervalFn, useTimeoutFn } from '@vueuse/core'
import { heart, heartOutline } from 'ionicons/icons'
import { motion, useReducedMotion } from 'motion-v'
import { storeToRefs } from 'pinia'
import { computed, reactive, ref, useTemplateRef, watch } from 'vue'
import AppsAddIcon from '@/components/icons/apps-add.vue'
import ArrowUpRightIcon from '@/components/icons/arrow-up-right.vue'
import MyAppsAppTile from '@/components/MyAppsAppTile.vue'
import { applyIconFallback } from '@/lib/mini-app-icons'
import { useApp } from '@/stores/app'
import { useCompetitionMiniApps } from '@/stores/competition-mini-apps'
import { stripTrailingSlash, useMiniApps } from '@/stores/mini-apps'
import { useMyApps } from '@/stores/my-apps'

const { w, h, lifted = false, live = false, rotates = false } = defineProps<{
  w: number
  h: number
  /** Held in My Apps: a deeper shadow. */
  lifted?: boolean
  /** The tile in the grid: it turns, loads covers and offers ♡ Add. Previews and the dragged copy only draw the app they are given. */
  live?: boolean
  /** Its page is shown, and nothing on it is held or dragged. */
  rotates?: boolean
}>()

const emit = defineEmits<{
  open: []
}>()

/** The URL of the Mini App the tile features. */
const featured = defineModel<string>('featured')

const MAX_APPS = 5
const TURN_MS = 6000
const ADDED_MS = 1700
const SLIDE_IN = { x: ['100%', '0%'], opacity: 1 }
const SLIDE_OUT = { x: ['0%', '-100%'], opacity: 1 }
const PARKED = { x: '0%', opacity: 0 }
const SLIDING = { x: { duration: 0.55, ease: [0.25, 0.1, 0.25, 1] }, opacity: { duration: 0 } }
const STILL = { duration: 0 }

const miniApps = useMiniApps()
const myApps = useMyApps()
const competition = useCompetitionMiniApps()
const { showAnimations } = storeToRefs(useApp())
const reducedMotion = useReducedMotion()
const moves = computed(() => showAnimations.value && !reducedMotion.value)

const isNarrow = computed(() => w < 3)
const isTall = computed(() => h > 2)

const catalog = computed(() => [...miniApps.featuredDApps, ...miniApps.nonFeaturedDApps])
const addedWhileTurning = reactive(new Set<string>())
const listedAsKept = (app: DApp) => myApps.isKept(app.url) && !addedWhileTurning.has(app.url)
const apps = computed(() => [...catalog.value.filter(app => !listedAsKept(app)), ...catalog.value.filter(listedAsKept)].slice(0, MAX_APPS))
const current = computed(() => catalog.value.find(app => app.url === featured.value) ?? apps.value[0])
const showsApp = computed(() => w > 1 && h > 1 && current.value !== undefined)
const isCompact = computed(() => isNarrow.value && showsApp.value)
const slides = computed(() => {
  const app = current.value
  if (!app)
    return []
  if (!live)
    return [app]
  return apps.value.includes(app) ? apps.value : [...apps.value, app]
})
const isAdded = computed(() => current.value !== undefined && myApps.isKept(current.value.url))

const leavingUrl = ref<string>()
watch(() => current.value?.url, (_, before) => {
  leavingUrl.value = before
})

const card = useTemplateRef('card')
const keyboardInside = ref(false)
const canTurn = computed(() => live && rotates && showsApp.value && apps.value.length > 1 && !keyboardInside.value)

function turn() {
  const at = apps.value.findIndex(app => app.url === current.value?.url)
  featured.value = apps.value[(at + 1) % apps.value.length]!.url
}

const { pause, resume } = useIntervalFn(turn, TURN_MS, { immediate: false })
const { isPending: justAdded, start: holdAdded } = useTimeoutFn(() => {
  if (canTurn.value)
    turn()
}, ADDED_MS, { immediate: false })
watch(() => canTurn.value && moves.value && !justAdded.value, turns => turns ? resume() : pause(), { immediate: true })
watch(() => rotates, (on) => {
  if (!on)
    addedWhileTurning.clear()
})

function add(event: MouseEvent) {
  event.stopPropagation()
  const app = current.value
  if (!app || isAdded.value)
    return
  if (document.activeElement === event.currentTarget)
    card.value?.focus({ preventScroll: true })
  featured.value = app.url
  addedWhileTurning.add(app.url)
  myApps.keep({ url: app.url, name: app.name }, 'catalog_tile')
  holdAdded()
}

const brokenCovers = reactive(new Set<string>())
const covers = computed(() => new Map(competition.apps.flatMap(entry => entry.thumbnail ? [[stripTrailingSlash(entry.url), entry.thumbnail] as const] : [])))
const coverOf = (app: DApp) => brokenCovers.has(app.url) ? undefined : covers.value.get(stripTrailingSlash(app.url))

watch(() => live && rotates && showsApp.value, (onScreen) => {
  if (onScreen && !competition.hasLoaded && !competition.isLoading)
    void competition.load()
}, { immediate: true })
</script>

<template>
  <MyAppsAppTile v-if="w === 1" :name="$t('Catalog')" :lifted="lifted" @click="emit('open')">
    <template #frame>
      <slot name="frame" />
    </template>
    <template #logo>
      <span class="grid size-full place-items-center rounded-[24%] text-white" style="background: var(--radial-gradient-light-blue)">
        <AppsAddIcon class="size-7" aria-hidden="true" />
      </span>
    </template>
  </MyAppsAppTile>
  <div
    v-else
    class="relative flex size-full min-w-0 overflow-hidden rounded-[20px] bg-white text-left text-space transition-[transform,box-shadow] duration-150 ease-out motion-reduce:transition-none"
    :class="[
      showsApp ? 'flex-col' : h === 1 ? 'items-center' : 'flex-col justify-between',
      isCompact ? 'p-3' : 'p-3.5',
      isNarrow ? 'gap-2.5' : 'gap-3',
      lifted ? 'shadow-[0_20px_44px_rgba(31,35,72,0.24),0_4px_10px_rgba(31,35,72,0.1)]' : 'shadow-card has-[>button:active]:scale-[0.98]',
    ]"
    @click="emit('open')"
    @focusin="keyboardInside = ($event.target as Element).matches(':focus-visible')"
    @focusout="keyboardInside = false"
  >
    <button
      ref="card"
      type="button"
      data-testid="catalog-open"
      :aria-label="$t('Mini App Catalog')"
      class="absolute inset-0 rounded-[20px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky"
    />
    <span
      aria-hidden="true"
      class="pointer-events-none relative min-w-0"
      :class="showsApp ? ['flex shrink-0 items-center', isNarrow ? 'gap-2' : 'gap-3'] : 'contents'"
    >
      <span
        class="grid shrink-0 place-items-center rounded-[24%] text-white"
        :class="isCompact ? 'size-8' : isNarrow ? 'size-10' : 'size-[52px]'"
        style="background: var(--radial-gradient-light-blue)"
      >
        <AppsAddIcon :class="isCompact ? 'size-4' : isNarrow ? 'size-[18px]' : 'size-6'" />
      </span>
      <span class="flex min-w-0 flex-col gap-px" :class="{ 'flex-1': h === 1 || showsApp, 'order-last': h > 1 && !showsApp }">
        <span class="truncate font-extrabold leading-tight" :class="isCompact ? 'text-sm' : isNarrow ? 'text-[15px]' : 'text-[17px]'">{{ isNarrow ? $t('Catalog') : $t('Mini App Catalog') }}</span>
        <span class="text-space/50" :class="isNarrow || showsApp ? 'truncate text-xs' : 'line-clamp-2 text-[13px] leading-snug'">{{ isNarrow ? $t('Add apps') : $t('Add apps to pay, save and earn') }}</span>
      </span>
      <span
        data-testid="catalog-arrow"
        class="grid shrink-0 place-items-center rounded-full bg-sky/10 text-sky"
        :class="[isNarrow ? 'size-[26px]' : 'size-8', { 'absolute right-3.5 top-3.5': h > 1 && !showsApp }]"
      >
        <ArrowUpRightIcon :class="isNarrow ? 'size-[13px]' : 'size-[15px]'" />
      </span>
    </span>
    <span v-if="showsApp && current" data-testid="catalog-featured" class="pointer-events-none relative min-h-0 flex-1">
      <span data-testid="catalog-slides" aria-hidden="true" class="absolute inset-0 overflow-hidden rounded bg-space">
        <motion.span
          v-for="app in slides"
          :key="app.url"
          data-testid="catalog-slide"
          :data-current="app === current || undefined"
          class="absolute inset-y-0 left-0 block w-[calc(100%+12px)] pr-3"
          :initial="false"
          :animate="app === current ? SLIDE_IN : app.url === leavingUrl ? SLIDE_OUT : PARKED"
          :transition="moves && (app === current || app.url === leavingUrl) ? SLIDING : STILL"
        >
          <span class="relative block size-full overflow-hidden" style="background: var(--radial-gradient-blue)">
            <img
              v-if="coverOf(app)"
              data-testid="catalog-cover"
              :src="coverOf(app)"
              alt=""
              loading="lazy"
              decoding="async"
              referrerpolicy="no-referrer"
              class="absolute inset-0 size-full object-cover"
              @error="brokenCovers.add(app.url)"
            >
            <span
              v-else
              class="absolute grid place-items-center"
              :class="isNarrow ? 'inset-x-0 top-6 bottom-11' : 'bottom-10 right-[24%] top-0 w-[21%]'"
            >
              <img
                data-testid="catalog-logo"
                :src="app.icon"
                alt=""
                loading="lazy"
                decoding="async"
                referrerpolicy="no-referrer"
                class="rounded-[22%] bg-white object-contain p-1 shadow-[0_6px_16px_rgba(0,0,0,0.25)]"
                :class="isTall ? 'size-16' : isNarrow ? 'size-11' : 'size-10'"
                @error="applyIconFallback($event, app.url)"
              >
            </span>
            <span class="absolute inset-0" :class="isNarrow ? 'bg-gradient-to-t from-space/80 via-space/20 via-45% to-transparent' : 'bg-gradient-to-r from-space/85 via-space/45 via-45% to-transparent'" />
            <span
              class="absolute flex flex-col items-start gap-1.5 text-white"
              :class="isNarrow ? 'bottom-2.5 left-2.5 right-11' : 'bottom-3 left-3.5 right-[45%]'"
            >
              <span v-if="app.featured && !isNarrow" data-testid="catalog-badge" class="rounded-full bg-sky px-2 py-0.5 text-[10px] font-bold uppercase leading-4 tracking-wider">{{ $t('Featured') }}</span>
              <span data-testid="catalog-name" class="max-w-full truncate leading-tight" :class="isNarrow ? (isTall ? 'text-lg font-extrabold' : 'text-[15px] font-extrabold') : (isTall ? 'text-2xl font-black' : 'text-xl font-black')">{{ app.name }}</span>
              <span v-if="isTall && app.description" data-testid="catalog-description" class="text-xs leading-snug text-white/80" :class="isNarrow ? 'line-clamp-2' : 'line-clamp-3'">{{ app.description }}</span>
            </span>
          </span>
        </motion.span>
        <span v-if="live && slides.length > 1" class="absolute right-2.5 top-2.5 flex items-center gap-1">
          <span
            v-for="app in slides"
            :key="app.url"
            data-testid="catalog-dot"
            :data-current="app === current || undefined"
            class="h-1.5 rounded-full shadow-[0_1px_2px_rgba(0,0,0,0.35)]"
            :class="app === current ? 'w-3.5 bg-white' : 'w-1.5 bg-white/50'"
          />
        </span>
      </span>
      <component
        :is="live && !isAdded ? 'button' : 'span'"
        v-if="!live || myApps.ready"
        :type="live && !isAdded ? 'button' : undefined"
        :data-testid="live ? (isAdded ? 'catalog-added' : 'catalog-add') : undefined"
        :aria-label="live && !isAdded ? $t('Add {name} to My Apps', { name: current.name }) : undefined"
        :aria-hidden="live ? undefined : 'true'"
        class="absolute bottom-2.5 right-2.5 flex items-center justify-center rounded-full bg-white text-space shadow-[0_2px_8px_rgba(31,35,72,0.18)] transition-transform duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky focus-visible:ring-offset-1 motion-reduce:transition-none"
        :class="[isNarrow ? 'size-[30px]' : 'h-8 gap-1.5 px-3 text-sm font-bold', { 'pointer-events-auto active:scale-95': live && !isAdded }]"
        @click="live && !isAdded && add($event)"
      >
        <motion.span
          class="grid"
          :initial="justAdded && moves ? { scale: 0.6 } : false"
          :animate="justAdded && moves ? { scale: [0.6, 1.3, 1] } : { scale: 1 }"
          :transition="{ duration: justAdded && moves ? 0.5 : 0 }"
        >
          <IonIcon :icon="isAdded ? heart : heartOutline" class="size-4" :class="isAdded ? 'text-salmon' : 'text-sky'" aria-hidden="true" />
        </motion.span>
        <span v-if="!isNarrow || (live && isAdded)" :class="{ 'sr-only': isNarrow }">{{ isAdded ? $t('Added') : $t('Add') }}</span>
      </component>
    </span>
  </div>
</template>

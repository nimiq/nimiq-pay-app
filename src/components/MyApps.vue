<script setup lang="ts">
import type { Listing } from '@/stores/mini-app-catalog'
import type { TileSize } from '@/stores/my-apps'
import { IonIcon, useBackButton } from '@ionic/vue'
import { useIntervalFn, useTimeoutFn } from '@vueuse/core'
import { add, arrowForward, close, grid, heart, heartOutline, search } from 'ionicons/icons'
import { computed, onBeforeUnmount, ref } from 'vue'
import { isMiniAppActive } from '@/composables/useMiniAppHost'
import { Modal, useModal } from '@/composables/useModal'
import { shareMiniApp } from '@/lib/mini-app-deeplink'
import { applyIconFallback } from '@/lib/mini-app-icons'
import { launchMiniApp, openingMiniAppUrl } from '@/lib/mini-app-launcher'
import { useApp } from '@/stores/app'
import { useMiniApps } from '@/stores/mini-apps'
import { artwork, dimensions, groupFor, groups, useMyApps } from '@/stores/my-apps'

const emit = defineEmits<{ home: [] }>()
const app = useApp()
const catalog = useMiniApps()
const library = useMyApps()
const { showModal } = useModal()
const step = ref<'menu' | 'sizes' | 'edit'>()
const selected = ref<Listing>()
const sizes = ['icon', 'featured', 'banner', 'large'] as const
const slide = ref(0)
const picks = computed(() => library.picks.filter(item => !library.saved.some(saved => saved.id === item.id)).slice(0, 4))
const justAdded = ref<Listing>()
const pick = computed(() => justAdded.value ?? picks.value[slide.value % picks.value.length])
const { start: nextPick } = useTimeoutFn(() => {
  justAdded.value = undefined
}, 1200, { immediate: false })
const visible = computed(() => library.pages[library.page - 1] ?? [])
const popular = computed(() => library.trending.slice(0, 3))
const previousSize = ref<TileSize>()
const { start: hideUndo } = useTimeoutFn(() => {
  previousSize.value = undefined
}, 5000, { immediate: false })
const { pause } = useIntervalFn(() => {
  if (app.showAnimations && !document.hidden && !step.value && !isMiniAppActive.value && library.page === 1)
    slide.value++
}, 6000)
const tile = computed(() => dimensions[library.size])
const wide = computed(() => tile.value[0] === 4)
const showPick = computed(() => tile.value[1] > 1)
const resizing = ref(false)
const gridElement = ref<HTMLElement>()
let lastPageChange = 0
const dragging = ref<string>()
let start: { x: number, y: number } | undefined
let held = false
let timer: ReturnType<typeof setTimeout>

function hold(event: PointerEvent, item?: Listing) {
  if (event.button !== 0 || !library.ready)
    return
  held = false
  start = { x: event.clientX, y: event.clientY }
  clearTimeout(timer)
  if (step.value === 'edit' && item) {
    dragging.value = item.id
    gridElement.value?.setPointerCapture(event.pointerId)
    return
  }
  timer = setTimeout(() => {
    held = true
    selected.value = item
    step.value = 'menu'
  }, 500)
}

function move(event: PointerEvent) {
  const grid = gridElement.value
  if (!grid)
    return
  if (resizing.value) {
    const rect = grid.getBoundingClientRect()
    const width = (event.clientX - rect.left) / rect.width * 4
    const height = (event.clientY - rect.top) / (rect.height / 6)
    const size = height > 3
      ? (width > 3 ? 'expanded' : 'tall')
      : width > 3
        ? (height > 1.5 ? 'large' : 'banner')
        : width < 1.5 && height < 1.5 ? 'icon' : 'featured'
    if (size !== library.size)
      library.resize(size)
    return
  }
  if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) < 10)
    return
  clearTimeout(timer)
  if (held && selected.value && step.value === 'menu') {
    step.value = 'edit'
    dragging.value = selected.value.id
    grid.setPointerCapture(event.pointerId)
  }
  if (!dragging.value)
    return
  const edge = event.clientX < 28 ? -1 : event.clientX > window.innerWidth - 28 ? 1 : 0
  if (!edge || Date.now() - lastPageChange < 650)
    return
  const dest = library.page + edge
  if (dest < 1 || (dest > library.pages.length && visible.value.length <= 1 && library.page > 1))
    return
  lastPageChange = Date.now()
  const page = library.pages[dest - 1]
  library.move(dragging.value, edge < 0 ? page?.at(-1)?.id : page?.[0]?.id, edge > 0)
  library.page = Math.min(dest, library.pages.length)
}

function release(event?: PointerEvent) {
  if (dragging.value && event?.type === 'pointerup') {
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-shortcut]')
    if (target?.dataset.shortcut)
      library.move(dragging.value, target.dataset.shortcut)
  }
  if (resizing.value) {
    resizing.value = false
    hideUndo()
  }
  clearTimeout(timer)
  dragging.value = undefined
  start = undefined
}

function resize(size: TileSize) {
  previousSize.value = size === library.size ? undefined : library.size
  library.resize(size)
  step.value = 'edit'
  hideUndo()
}

function browse(view: 'discover' | 'search' | 'saved' = 'discover', detail?: Listing, initialCategory?: typeof groups[number]) {
  step.value = undefined
  void showModal(Modal.MiniApps, {
    componentProps: { view, detailId: detail?.id, initialCategory },
    analytics: { featureName: 'mini_apps', source: 'my_apps' },
  })
}

function launch(item: Listing) {
  step.value = undefined
  void launchMiniApp({
    url: item.url,
    title: item.name,
    icon: item.logo || catalog.iconForUrl(item.url),
    description: item.description,
    source: 'my_apps',
    language: app.language,
    userFiat: app.selectedFiat,
    onPresented: () => library.metric({ event: 'open', appId: item.id, source: 'my_apps' }),
  })
}

const { unregister } = useBackButton(10, () => {
  if (isMiniAppActive.value)
    return
  if (step.value)
    step.value = undefined
  else
    emit('home')
})
onBeforeUnmount(() => {
  release()
  unregister()
  library.endSession()
})
</script>

<template>
  <section class="library absolute inset-0 overflow-y-auto" :data-no-page-swipe="step ? '' : undefined" @pointermove="move" @pointerup="release" @pointercancel="release" @contextmenu.prevent>
    <header class="flex items-center gap-2 mx-1.5 mb-3">
      <h1 class="text-2xl font-bold mr-auto">
        {{ $t('My Apps') }}
      </h1>
      <button v-if="step === 'edit'" class="text-sky font-bold p-2" @click="step = undefined">
        {{ $t('Done') }}
      </button>
      <template v-else>
        <button class="circle" :aria-label="$t('Search')" @click="browse('search')">
          <IonIcon :icon="search" />
        </button>
        <button class="circle" :aria-label="$t('Saved')" @click="browse('saved')">
          <IonIcon :icon="heartOutline" />
        </button>
      </template>
    </header>
    <button v-if="library.storageError" class="text-red py-2" @click="library.retryStorage()">
      {{ $t('Could not sync My Apps on this device. Try again') }}
    </button>
    <div v-if="library.ready" ref="gridElement" class="shortcuts" :class="{ editing: step === 'edit' }">
      <div
        v-if="library.page === 1" class="catalog relative" :class="[library.size, { featured: !wide && showPick }]" :style="{ gridColumn: `span ${tile[0]}`, gridRow: `span ${tile[1]}` }"
        @pointerdown="hold($event); pause()"
      >
        <button class="tile-title" @click="!held && browse()">
          <span class="glyph"><IonIcon :icon="grid" /></span>
          <span>
            <strong>{{ wide ? $t('Mini App Catalog') : $t('Catalog') }}</strong>
            <small v-if="library.size !== 'icon'">{{ wide ? $t('Add apps to pay, save and earn') : $t('Add apps') }}</small>
          </span>
          <IonIcon v-if="library.size !== 'icon'" :icon="arrowForward" class="jump" />
        </button>
        <div v-if="showPick && pick" class="promo">
          <button class="absolute inset-0 w-full text-left" @click="!held && browse('discover', pick)">
            <img v-if="artwork(pick)" :key="pick.id" :src="artwork(pick)" alt="" class="w-full h-full object-cover" referrerpolicy="no-referrer" @error="applyIconFallback($event, pick.url)">
            <span class="shade" />
            <span class="promo-name">
              <small v-if="wide">{{ $t('Featured') }} · {{ library.groupLabels[groupFor(pick)] }}</small>
              <strong class="block truncate">{{ pick.name }}</strong>
            </span>
          </button>
          <button class="dots" :aria-label="$t('Next')" @pointerdown.stop="pause" @click="slide++">
            <span v-for="(item, index) in picks" :key="item.id" :class="{ active: index === slide % picks.length }" />
          </button>
          <button class="add" :aria-label="$t('Add {name}', { name: pick.name })" :disabled="!!justAdded" @pointerdown.stop="pause" @click="justAdded = pick; library.toggle(pick.id, 'catalog_tile'); nextPick()">
            <IonIcon :icon="justAdded ? heart : heartOutline" :class="{ 'text-red': justAdded }" /><span v-if="wide">{{ justAdded ? $t('Added') : $t('Add') }}</span>
          </button>
        </div>
        <button v-else-if="showPick" class="promo flex items-center justify-center gap-2 text-white" @click="!held && browse()">
          <IonIcon :icon="add" />{{ $t('Explore') }}
        </button>
        <div v-if="tile[1] === 4" class="text-sm space-y-1">
          <template v-if="popular.length">
            <strong>{{ $t('Popular now') }}</strong>
            <button v-for="item in popular" :key="item.id" class="block truncate w-full text-left text-sky" @click="browse('discover', item)">
              {{ item.name }}
            </button>
          </template>
          <strong class="block">{{ $t('Browse') }}</strong>
          <div class="grid grid-cols-2 gap-1">
            <button v-for="group in groups" :key="group" class="bg-space/5 rounded-xl py-1" @click="browse('discover', undefined, group)">
              {{ library.groupLabels[group] }}
            </button>
          </div>
        </div>
        <button v-if="step === 'edit'" class="handle" :aria-label="$t('Resize')" @pointerdown.stop="previousSize = library.size; resizing = true; gridElement?.setPointerCapture($event.pointerId)" />
      </div>
      <div v-for="item in visible" :key="item.id" :data-shortcut="item.id" class="relative min-w-0" :class="{ 'opacity-50': dragging === item.id }">
        <button class="shortcut" :disabled="!!openingMiniAppUrl" @pointerdown="hold($event, item)" @click="!held && !step && launch(item)">
          <img :src="item.logo || catalog.iconForUrl(item.url)" alt="" draggable="false" referrerpolicy="no-referrer" @error="applyIconFallback($event, item.url)">
          <span class="truncate w-full">{{ item.name }}</span>
        </button>
        <button v-if="step === 'edit'" class="remove" :aria-label="$t('Remove {name}', { name: item.name })" @click="library.toggle(item.id, 'my_apps')">
          <IonIcon :icon="close" />
        </button>
      </div>
      <button v-if="library.page === library.pages.length" class="shortcut text-space/50" @click="browse()">
        <span class="placeholder"><IonIcon :icon="add" /></span>
        {{ $t('Add app') }}
      </button>
    </div>

    <div v-if="previousSize && !resizing" class="undo">
      {{ $t('Catalog resized') }}
      <button class="font-bold text-sky" @click="library.resize(previousSize); previousSize = undefined">
        {{ $t('Undo') }}
      </button>
    </div>
    <div v-if="step === 'menu' || step === 'sizes'" class="absolute inset-0 z-10 bg-space/40 flex items-end" @click.self="step = undefined">
      <div class="options" role="dialog" aria-modal="true">
        <header class="flex items-center gap-3 mb-4">
          <img v-if="selected" class="size-10 rounded-xl" :src="selected.logo || catalog.iconForUrl(selected.url)" alt="" referrerpolicy="no-referrer" @error="applyIconFallback($event, selected.url)">
          <span v-else class="glyph"><IonIcon :icon="grid" /></span>
          <strong class="mr-auto">{{ selected?.name ?? (step === 'sizes' ? $t('Catalog widgets') : $t('Mini App Catalog')) }}</strong>
          <button class="circle" :aria-label="$t('Close')" @click="step = undefined">
            <IonIcon :icon="close" />
          </button>
        </header>
        <div v-if="step === 'menu'" class="flex flex-wrap gap-2">
          <button class="action" @click="selected ? launch(selected) : browse()">
            {{ $t('Open') }}
          </button>
          <button v-if="!selected" class="action" @click="step = 'sizes'">
            {{ $t('Widgets') }}
          </button>
          <template v-else>
            <button class="action" @click="browse('discover', selected)">
              {{ $t('Details') }}
            </button>
            <button class="action" @click="shareMiniApp(selected); step = undefined">
              {{ $t('Share') }}
            </button>
            <button class="action" @click="step = 'edit'">
              {{ $t('Reorder') }}
            </button>
            <button class="action text-red" @click="library.toggle(selected.id, 'my_apps'); step = undefined">
              <IonIcon :icon="heart" /> {{ $t('Remove') }}
            </button>
          </template>
        </div>
        <div v-else class="grid grid-cols-2 gap-3">
          <button v-for="size in sizes" :key="size" class="preview" :class="size" :aria-pressed="size === library.size" @click="resize(size)">
            <span class="flex gap-2 items-center"><span class="glyph"><IonIcon :icon="grid" /></span>{{ $t('Catalog') }}</span>
            <img v-if="(size === 'featured' || size === 'large') && pick" :src="artwork(pick)" class="rounded-xl h-16 w-full object-cover mt-2" alt="" referrerpolicy="no-referrer">
            <small>{{ { icon: $t('Icon'), featured: $t('Featured'), banner: $t('Banner'), large: $t('Large') }[size] }} · {{ { icon: '1 × 1', featured: '2 × 2', banner: '4 × 1', large: '4 × 2' }[size] }}</small>
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.library { background: #f8f8f9; padding: calc(var(--ion-safe-area-top, 0px) + 10px) 16px 54px; color: #1f2348; user-select: none; }
.text-red { color: #da334d; }
.circle, .jump, .glyph, .placeholder, .remove { flex: none; display: grid; place-items: center; border-radius: 50%; }
.circle { background: #1f23480f; width: 40px; height: 40px; font-size: 19px; }
.shortcuts { display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); grid-template-rows: repeat(6,minmax(78px,1fr)); height: calc(100% - 58px); gap: 16px 10px; }
.shortcut, .icon .tile-title { display: flex; flex-direction: column; align-items: center; gap: 7px; width: 100%; font-size: 12px; font-weight: 600; }
.shortcut img, .placeholder, .icon .glyph { width: min(58px, 16vw); aspect-ratio: 1; height: auto; border-radius: 24%; pointer-events: none; }
.shortcut img { object-fit: contain; background: white; }
.placeholder { border: 2px dashed #1f23483d; font-size: 30px; }
.shortcut, .handle { touch-action: none; }
.editing .catalog { outline: 2px solid #0582ca; outline-offset: 3px; border-radius: 20px; }
.handle { position: absolute; bottom: -16px; right: -12px; width: 40px; height: 40px; display: grid; place-items: center; }
.handle::after { content: ''; width: 20px; height: 20px; border-radius: 50%; background: #0582ca; border: 3px solid white; }
.remove { position: absolute; top: -6px; left: 0; background: #e3e3e7; width: 26px; height: 26px; }
.catalog:not(.icon), .options, .undo, .preview { background: white; border-radius: 24px; box-shadow: 0 3px 13px #1f234813, 0 1px 3px #1f23480d; padding: 14px; }
.catalog:not(.icon) { display: flex; flex-direction: column; gap: 12px; }
.tile-title { display: flex; align-items: center; flex: none; text-align: left; gap: 12px; font-size: 17px; }
.banner .tile-title { height: 100%; }
.glyph { width: 52px; height: 52px; background: linear-gradient(140deg,#0582ca,#2858dc); border-radius: 24%; color: white; font-size: 21px; }
.jump { transform: rotate(-45deg); background: #0582ca18; color: #0582ca; margin-left: auto; padding: 7px; font-size: 17px; }
small { display: block; color: #1f234880; font-size: 13px; }
.featured .glyph, .options .glyph { width: 40px; height: 40px; font-size: 16px; }
.featured .tile-title { gap: 7px; font-size: 15px; }
.featured .jump { padding: 4px; font-size: 14px; }
.promo { background: linear-gradient(120deg,#1f2348,#0582ca); position: relative; border-radius: 16px; flex: 1; overflow: hidden; }
.shade { position: absolute; inset: 0; background: linear-gradient(60deg,#131a3bea, #131a3b22); }
.promo-name { position: absolute; bottom: 10px; left: 12px; right: 88px; color: white; font-size: 20px; }
.promo-name small { color: white; background: #0582ca; display: inline-block; padding: 2px 6px; text-transform: uppercase; border-radius: 9px; font-weight: bold; font-size: 9px; }
.featured .promo-name { font-size: 16px; right: 42px; }
.dots, .add { position: absolute; right: 12px; display: flex; align-items: center; }
.dots { top: 0; height: 30px; gap: 4px; }
.dots span { width: 5px; height: 5px; border-radius: 4px; background: #ffffff85; }
.dots .active { width: 14px; background: white; }
.add { bottom: 12px; gap: 5px; font-weight: bold; font-size: 13px; border-radius: 20px; padding: 5px 13px; background: white; color: #0582ca; }
.featured .add { padding: 7px; right: 7px; }
.options { width: 100%; padding: 22px 22px 44px; border-radius: 24px 24px 0 0; max-height: 100%; overflow: auto; }
.action { background: #1f23480a; padding: 14px; border-radius: 14px; flex: 1; font-weight: bold; }
.preview { border: 2px solid transparent; text-align: center; font-weight: bold; }
.preview:is(.banner,.large) { grid-column: span 2; }
.preview[aria-pressed=true] { border-color: #0582ca; }
.preview small { margin-top: 8px; }
.undo { position: absolute; bottom: 44px; left: 16px; right: 16px; display: flex; justify-content: space-between; }
</style>

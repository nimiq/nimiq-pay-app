<script setup lang="ts">
import type { MotionValue } from 'motion-v'
import type { Listing } from '@/stores/mini-app-catalog'
import type { Entry, TileSize } from '@/stores/my-apps'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { IonIcon, useBackButton } from '@ionic/vue'
import { createReusableTemplate, promiseTimeout, unrefElement, until, useIntervalFn, useTimeoutFn } from '@vueuse/core'
import { add, card as cardIcon, chevronForward, close, grid, gridOutline, heart, heartOutline, informationCircleOutline, search, server, shareOutline, trashOutline, trendingUp } from 'ionicons/icons'
import { animate, AnimatePresence, motion, useMotionValue } from 'motion-v'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import ArrowUpRightIcon from '@/components/icons/arrow-up-right.vue'
import { isMiniAppActive } from '@/composables/useMiniAppHost'
import { Modal, useModal } from '@/composables/useModal'
import { i18n } from '@/i18n/i18n-setup'
import { trackMyAppsLayoutChanged } from '@/lib/analytics'
import { shareMiniApp } from '@/lib/mini-app-deeplink'
import { applyIconFallback } from '@/lib/mini-app-icons'
import { cancelMiniAppLaunch, launchMiniApp, openingMiniAppUrl } from '@/lib/mini-app-launcher'
import { useApp } from '@/stores/app'
import { useMiniApps } from '@/stores/mini-apps'
import { artwork, CATALOG, COLUMNS, dimensions, groupFor, groups, ROWS, useMyApps } from '@/stores/my-apps'

defineProps<{ offset: MotionValue<number> }>()
const emit = defineEmits<{ home: [] }>()
const app = useApp()
const catalog = useMiniApps()
const library = useMyApps()
const { showModal } = useModal()
const [DefineEntry, ReuseEntry] = createReusableTemplate<{ entry: Entry }>()
const shapes = ['icon', 'featured', 'banner', 'large'] as const
const catalogIcon = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="2.5" y="2.5" width="8.5" height="8.5" rx="2.6"/><rect x="13" y="2.5" width="8.5" height="8.5" rx="2.6"/><rect x="2.5" y="13" width="8.5" height="8.5" rx="2.6"/><rect x="13" y="16" width="8.5" height="2.5" rx="1.25"/><rect x="16" y="13" width="2.5" height="8.5" rx="1.25"/></svg>'
const openIcon = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path class="ionicon-fill-none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" d="M1.3 8.7 8.7 1.3M3 1.3h5.7V7"/></svg>'
const categoryIcons = { 'Pay': cardIcon, 'Save': server, 'Earn': trendingUp, 'Other apps': grid } as const
const handles = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const
type Toast = { kind: 'removed', id: string, name: string, order: ReturnType<typeof library.arrangement>, layout: string } | { kind: 'resized', id: string, from: TileSize } | { kind: 'added', id: string }

const selected = ref<string>()
const card = ref(false)
const cardStyle = ref<Record<string, string>>({})
const sheet = ref(false)
const dragging = ref<{ id: string, order: ReturnType<typeof library.arrangement>, width: number, height: number, dx: number, dy: number }>()
const ghostX = useMotionValue(0)
const ghostY = useMotionValue(0)
const binDrop = 40
const poofAngles = Array.from({ length: 6 }, (_, index) => index * Math.PI / 3)
const flightScale = useMotionValue(1)
const flightOpacity = useMotionValue(1)
const overRemove = ref(false)
const trashing = ref<'aim' | 'in' | 'closing'>()
const resizing = ref<{ id: string, handle: string, left: number, top: number, right: number, bottom: number, from: TileSize, metrics: NonNullable<ReturnType<typeof pageMetrics>>, wanted?: TileSize }>()
const frame = ref<{ label: string, full: boolean, style: Record<string, string> }>()
const toast = ref<Toast>()
const section = ref()
const sectionElement = computed(() => unrefElement(section) as HTMLElement | undefined)
const gridElement = ref<HTMLElement>()
const slide = ref(0)
const justAdded = ref<Listing>()
const browsing = ref(false)
const arriving = ref(new Set<string>())
const landing = ref<string>()
const launching = ref<{ app: Listing, icon: DOMRect }>()
const stalled = ref(false)
const launchTransition = { duration: 0.24, ease: [0.16, 1, 0.3, 1] as const }
const returnTransition = { duration: 0.2, ease: [0.4, 0, 0.8, 0.6] as const }

const layout = computed(() => library.pages.map(page => page.map(entry => entry.id).join()).join('|'))
const selectedEntry = computed(() => library.entries.find(entry => entry.id === selected.value))
const draggedEntry = computed(() => library.entries.find(entry => entry.id === dragging.value?.id))
const toastApp = computed(() => toast.value && library.listings.get(toast.value.id))
const resizedEntry = computed(() => {
  const current = toast.value
  return current?.kind === 'resized' ? library.entries.find(entry => entry.id === current.id) : undefined
})
const pick = computed(() => justAdded.value ?? library.promos[slide.value % library.promos.length])
const badge = computed(() => {
  if (pick.value?.featured)
    return i18n.t('Featured')
  return pick.value?.submissions.some(submission => submission.award) ? i18n.t('Winner') : i18n.t('Popular')
})
const tile = computed(() => dimensions[library.size])
const wide = computed(() => tile.value[0] > 2)
const groupCounts = computed(() => Object.fromEntries(groups.map(group => [group, [...library.listings.values()].filter(item => groupFor(item) === group).length])))
const transition = computed(() => ({ duration: app.showAnimations ? 0.22 : 0, ease: 'easeOut' as const }))
const entryTransition = computed(() => app.showAnimations
  ? { type: 'spring' as const, stiffness: 520, damping: 32, layout: { duration: resizing.value || dragging.value ? 0.24 : 0.65, ease: [0.2, 0, 0, 1] as const } }
  : { duration: 0 })
const landTransition = computed(() => ({ ...entryTransition.value, type: 'spring' as const, stiffness: 420, damping: 15, opacity: { duration: 0.18, ease: 'easeOut' as const } }))

const { start: nextPick } = useTimeoutFn(() => {
  justAdded.value = undefined
}, 1700, { immediate: false })
const { start: watchLaunch, stop: forgetLaunch } = useTimeoutFn(() => {
  stalled.value = true
}, 4000, { immediate: false })
const { start: hideToast } = useTimeoutFn(() => {
  toast.value = undefined
}, 5000, { immediate: false })
const { pause } = useIntervalFn(() => {
  if (app.showAnimations && !document.hidden && !selected.value && !sheet.value && !isMiniAppActive.value && library.page === 1)
    slide.value++
}, 6000)

let pressed: { x: number, y: number, id: string, armed: boolean } | undefined
let held = false
let timer: ReturnType<typeof setTimeout>
let edge = 0
let edgeTimer: ReturnType<typeof setTimeout>
let lastTarget: string | undefined
let reorderTimer: ReturnType<typeof setTimeout>
let arrivals = Promise.resolve()

watch(() => library.page, (page, previous) => {
  if (!page && previous)
    library.endSession()
  if (!dragging.value)
    deselect()
}, { flush: 'sync' })

watch(() => library.arrival, (next) => {
  if (!next || !library.page)
    return
  if (app.showAnimations)
    arriving.value.add(next.id)
  arrivals = arrivals.then(() => land(next.id))
})

watch([openingMiniAppUrl, isMiniAppActive], ([opening, active]) => {
  if (!opening && !active)
    launching.value = undefined
})

watch(() => !!launching.value && !!openingMiniAppUrl.value, (waiting) => {
  stalled.value = false
  if (waiting)
    watchLaunch()
  else
    forgetLaunch()
})

watch(layout, (current) => {
  if (toast.value?.kind === 'removed' && toast.value.layout !== current)
    toast.value = undefined
})

function logo(item: Listing) {
  return item.logo || catalog.iconForUrl(item.url)
}

function isIcon(entry: Entry) {
  return entry.size === 'icon'
}

function label(size: TileSize) {
  return dimensions[size].join(' × ')
}

function deselect() {
  selected.value = undefined
  card.value = false
}

function tap(action: () => void) {
  if (held)
    return
  if (selected.value) {
    card.value = true
    void nextTick(anchorCard)
    return
  }
  action()
}

function sectionPoint(x: number, y: number) {
  const box = sectionElement.value!.getBoundingClientRect()
  return { x: x - box.left, y: y - box.top + sectionElement.value!.scrollTop, box }
}

function pageMetrics(index = library.page - 1) {
  const page = gridElement.value?.querySelectorAll<HTMLElement>('.shortcuts')[index]
  if (!page)
    return
  const rect = page.getBoundingClientRect()
  const style = getComputedStyle(page)
  const gapX = Number.parseFloat(style.columnGap)
  const gapY = Number.parseFloat(style.rowGap)
  return { rect, gapX, gapY, width: (rect.width - (COLUMNS - 1) * gapX) / COLUMNS, height: (rect.height - (ROWS - 1) * gapY) / ROWS }
}

function entryRect(entry: Entry) {
  const metrics = pageMetrics(entry.page)
  if (!metrics)
    return
  const left = metrics.rect.left + entry.column * (metrics.width + metrics.gapX)
  const top = metrics.rect.top + entry.row * (metrics.height + metrics.gapY)
  const width = entry.columns * (metrics.width + metrics.gapX) - metrics.gapX
  const height = entry.rows * (metrics.height + metrics.gapY) - metrics.gapY
  return { left, top, right: left + width, bottom: top + height, width, height, metrics }
}

function anchorCard() {
  const rect = selectedEntry.value && entryRect(selectedEntry.value)
  if (!rect || !sectionElement.value)
    return
  const start = sectionPoint(rect.left, rect.top)
  const end = sectionPoint(rect.right, rect.bottom)
  const width = start.box.width - 32
  const caret = Math.max(28, Math.min(width - 28, (start.x + end.x) / 2 - 16))
  const below = rect.bottom + 200 < start.box.bottom - 56
  cardStyle.value = {
    'width': `${width}px`,
    'left': '16px',
    '--caret': `${caret}px`,
    ...(below ? { top: `${end.y + 24}px`, transformOrigin: `${caret}px top` } : { top: `${start.y - 24}px`, translate: '0 -100%', transformOrigin: `${caret}px bottom` }),
  }
}

function press(event: PointerEvent, id: string) {
  if (event.button !== 0 || !library.ready || dragging.value || resizing.value)
    return
  if (selected.value && selected.value !== id) {
    deselect()
    held = true
  }
  if (id === CATALOG)
    pause()
  const frame = selected.value === id && selectedEntry.value?.size === 'icon' && sectionElement.value?.querySelector('.frame')?.getBoundingClientRect()
  if (frame) {
    const x = (event.clientX - frame.left) / frame.width - 0.5
    const y = (event.clientY - frame.top) / frame.height - 0.5
    const handle = (y < -0.25 ? 'n' : y > 0.25 ? 's' : '') + (x < -0.25 ? 'w' : x > 0.25 ? 'e' : '')
    if (handle) {
      startResize(event, handle)
      return
    }
  }
  pressed = { x: event.clientX, y: event.clientY, id, armed: selected.value === id }
  clearTimeout(timer)
  if (pressed.armed)
    return
  timer = setTimeout(() => {
    held = true
    pressed!.armed = true
    selected.value = id
    card.value = true
    void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {})
    void nextTick(anchorCard)
  }, 420)
}

function startDrag(event: PointerEvent) {
  const entry = library.entries.find(item => item.id === pressed?.id)
  const rect = entry && entryRect(entry)
  if (!rect)
    return
  dragging.value = { id: entry.id, order: library.arrangement(), width: rect.width, height: rect.height, dx: event.clientX - rect.left, dy: event.clientY - rect.top }
  card.value = false
  lastTarget = entry.id
  sectionElement.value?.setPointerCapture(event.pointerId)
  drag(event)
}

function drag(event: PointerEvent) {
  const item = dragging.value!
  if (trashing.value)
    return
  const point = sectionPoint(event.clientX, event.clientY)
  ghostX.set(point.x - item.dx)
  ghostY.set(point.y - item.dy)
  const zone = sectionElement.value?.querySelector('.remove-zone')?.getBoundingClientRect()
  overRemove.value = item.id !== CATALOG && !!zone
    && Math.hypot(Math.max(zone.left - event.clientX, 0, event.clientX - zone.right), Math.max(zone.top - event.clientY, 0, event.clientY - zone.bottom)) < 40
  const side = overRemove.value ? 0 : event.clientX < 28 ? -1 : event.clientX > window.innerWidth - 28 ? 1 : 0
  if (side !== edge) {
    clearTimeout(edgeTimer)
    edge = side
    if (edge)
      edgeTimer = setTimeout(turnPage, 450)
  }
  if (edge || overRemove.value) {
    clearTimeout(reorderTimer)
    lastTarget = undefined
    return
  }
  const metrics = pageMetrics()
  if (!metrics)
    return
  const column = Math.floor((event.clientX - metrics.rect.left) / (metrics.width + metrics.gapX))
  const row = Math.floor((event.clientY - metrics.rect.top) / (metrics.height + metrics.gapY))
  if (column < 0 || column >= COLUMNS || row < 0 || row >= ROWS)
    return
  const page = library.pages[library.page - 1] ?? []
  const last = page.at(-1)
  const hit = page.find(entry => column >= entry.column && column < entry.column + entry.columns && row >= entry.row && row < entry.row + entry.rows)
  const target = hit?.id ?? (last && row * COLUMNS + column > last.row * COLUMNS + last.column ? last.id : undefined)
  if (target === lastTarget)
    return
  lastTarget = target
  clearTimeout(reorderTimer)
  if (target && target !== item.id)
    reorderTimer = setTimeout(() => library.move(item.id, target), 160)
}

function turnPage() {
  const id = dragging.value?.id
  if (!id || !edge)
    return
  const landed = library.shift(id, edge)
  if (landed === undefined)
    return
  library.page = landed + 1
  lastTarget = undefined
  edgeTimer = setTimeout(turnPage, 700)
}

function startResize(event: PointerEvent, handle: string) {
  const rect = selectedEntry.value && entryRect(selectedEntry.value)
  if (!rect || !library.ready)
    return
  clearTimeout(timer)
  pressed = undefined
  card.value = false
  resizing.value = { id: selectedEntry.value.id, handle, left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, from: selectedEntry.value.size, metrics: rect.metrics }
  sectionElement.value?.setPointerCapture(event.pointerId)
  resize(event)
}

function resize(event: PointerEvent) {
  const area = resizing.value!
  const current = library.entries.find(entry => entry.id === area.id)?.size
  const { metrics } = area
  if (!current)
    return
  const span = (length: number, cell: number, gap: number) => (length + gap) / (cell + gap)
  const columns = span(area.handle.includes('e') ? event.clientX - area.left : area.handle.includes('w') ? area.right - event.clientX : area.right - area.left, metrics.width, metrics.gapX)
  const rows = span(area.handle.includes('s') ? event.clientY - area.top : area.handle.includes('n') ? area.bottom - event.clientY : area.bottom - area.top, metrics.height, metrics.gapY)
  const sizes = Object.keys(dimensions) as TileSize[]
  const distance = (size: TileSize) => Math.abs(dimensions[size][0] - columns) + Math.abs(dimensions[size][1] - rows)
  const wanted = sizes.reduce((best, size) => distance(size) < distance(best) ? size : best)
  if (wanted === area.wanted)
    return
  area.wanted = wanted
  const [width, height] = dimensions[wanted]
  const fitting = sizes
    .filter(size => dimensions[size][0] <= width && dimensions[size][1] <= height && (size === current || library.fits(size, area.id)))
    .reduce<TileSize | undefined>((best, size) => !best || dimensions[size][0] * dimensions[size][1] > dimensions[best][0] * dimensions[best][1] ? size : best, undefined)
  if (fitting)
    library.resize(fitting, area.id)
  const pixels = { width: width * (metrics.width + metrics.gapX) - metrics.gapX, height: height * (metrics.height + metrics.gapY) - metrics.gapY }
  const corner = sectionPoint(area.handle.includes('w') ? area.right - pixels.width : area.left, area.handle.includes('n') ? area.bottom - pixels.height : area.top)
  frame.value = {
    label: label(wanted),
    full: fitting !== wanted,
    style: { left: `${corner.x}px`, top: `${corner.y}px`, width: `${pixels.width}px`, height: `${pixels.height}px` },
  }
}

function move(event: PointerEvent) {
  if (resizing.value)
    return resize(event)
  if (dragging.value)
    return drag(event)
  if (!pressed)
    return
  const distance = Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y)
  if (pressed.armed && distance > 10) {
    startDrag(event)
  }
  else if (!pressed.armed && distance > 8) {
    clearTimeout(timer)
    pressed = undefined
  }
}

function placement(items: ReturnType<typeof library.arrangement>) {
  return items.map(item => `${item.id}:${!!item.breakBefore}`).join()
}

function release(event?: PointerEvent) {
  clearTimeout(timer)
  clearTimeout(edgeTimer)
  clearTimeout(reorderTimer)
  edge = 0
  if (trashing.value)
    return
  if (dragging.value) {
    const { id, order } = dragging.value
    const dropped = overRemove.value && event?.type === 'pointerup'
    if (dropped && app.showAnimations) {
      void trash()
      return
    }
    if (dropped)
      remove(id, order)
    else if (placement(library.arrangement()) !== placement(order))
      trackMyAppsLayoutChanged({ action: 'reorder', appId: id })
    dragging.value = undefined
    overRemove.value = false
    deselect()
  }
  if (resizing.value) {
    const { id, from } = resizing.value
    resizing.value = undefined
    frame.value = undefined
    const size = library.entries.find(entry => entry.id === id)?.size
    if (size !== from) {
      showToast({ kind: 'resized', id, from })
      trackMyAppsLayoutChanged({ action: 'resize', appId: id, size })
    }
  }
  pressed = undefined
}

function down(event: PointerEvent) {
  const target = event.target as Element
  if (target.closest('[data-entry]'))
    return
  if (!target.closest('.card, .sheet, .toast'))
    deselect()
}

function showToast(next: Toast) {
  toast.value = next
  hideToast()
}

async function trash() {
  const { id, order, width, height } = dragging.value!
  const bin = sectionElement.value?.querySelector('.remove-zone .trash')?.getBoundingClientRect()
  const entry = draggedEntry.value
  trashing.value = 'in'
  if (bin && entry) {
    const icon = isIcon(entry) ? Math.min(58, window.innerWidth * 0.16) : Math.min(width, height)
    const origin = isIcon(entry) ? icon / 2 : height / 2
    const lift = Math.min(0.5, 26 / icon)
    const mouth = sectionPoint(bin.left + bin.width / 2, bin.top + binDrop + bin.height * 0.35)
    const over = mouth.y - bin.height * 0.35 - (icon * lift) / 2 - 6
    const arc = { duration: 0.36 }
    await Promise.all([
      animate(ghostX, mouth.x - width / 2, { ...arc, ease: [0.45, 0, 0.55, 1] }),
      animate(ghostY, over - origin, { ...arc, ease: [0.15, 0.85, 0.35, 1] }),
      animate(flightScale, lift, { ...arc, ease: 'easeOut' }),
    ])
    await Promise.all([
      animate(ghostY, mouth.y - origin, { duration: 0.18, ease: 'easeIn' }),
      animate(flightScale, lift * 0.45, { duration: 0.18, ease: 'easeIn' }),
      animate(flightOpacity, 0, { duration: 0.08, delay: 0.1 }),
    ])
  }
  trashing.value = 'closing'
  void Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {})
  await promiseTimeout(380)
  trashing.value = undefined
  dragging.value = undefined
  overRemove.value = false
  flightScale.jump(1)
  flightOpacity.jump(1)
  remove(id, order)
}

async function discard(id: string) {
  const entry = library.entries.find(item => item.id === id)
  const rect = entry && entryRect(entry)
  if (!rect || !app.showAnimations || dragging.value) {
    remove(id)
    return
  }
  card.value = false
  const point = sectionPoint(rect.left, rect.top)
  ghostX.set(point.x)
  ghostY.set(point.y)
  dragging.value = { id, order: library.arrangement(), width: rect.width, height: rect.height, dx: 0, dy: 0 }
  overRemove.value = true
  trashing.value = 'aim'
  await promiseTimeout(320)
  await trash()
}

function remove(id: string, order = library.arrangement()) {
  const name = library.listings.get(id)?.name ?? ''
  library.toggle(id, 'my_apps')
  deselect()
  showToast({ kind: 'removed', id, name, order, layout: layout.value })
}

function undo() {
  const last = toast.value
  toast.value = undefined
  if (last?.kind === 'resized') {
    library.resize(last.from, last.id)
  }
  else if (last?.kind === 'added') {
    if (library.saved.some(item => item.id === last.id))
      library.toggle(last.id, 'catalog_tile')
  }
  else if (last) {
    library.restore(last.order)
  }
}

function pickShape(size: TileSize) {
  sheet.value = false
  const from = library.size
  library.resize(size)
  selected.value = CATALOG
  card.value = false
  if (library.size !== from) {
    showToast({ kind: 'resized', id: CATALOG, from })
    trackMyAppsLayoutChanged({ action: 'resize', appId: CATALOG, size: library.size })
  }
}

async function browse(view: 'discover' | 'all' | 'search' | 'saved' = 'discover', detail?: Listing, initialCategory?: typeof groups[number]) {
  if (browsing.value)
    return
  deselect()
  browsing.value = true
  try {
    const modal = await showModal(Modal.MiniApps, {
      isFullscreen: true,
      push: true,
      componentProps: { view, detailId: detail?.id, initialCategory },
      analytics: { featureName: 'mini_apps', source: 'my_apps' },
    })
    await modal?.onDidDismiss()
  }
  finally {
    browsing.value = false
  }
}

async function land(id: string) {
  await until(() => !browsing.value && !isMiniAppActive.value).toBe(true)
  const page = (library.entries.find(entry => entry.id === id)?.page ?? -1) + 1
  if (page && library.page && page !== library.page) {
    library.page = page
    if (app.showAnimations)
      await promiseTimeout(450)
  }
  landing.value = id
  arriving.value.delete(id)
  if (page && library.page && app.showAnimations)
    void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {})
  await promiseTimeout(500)
  if (landing.value === id)
    landing.value = undefined
}

function logoFrom(icon: DOMRect) {
  return { x: icon.left + icon.width / 2 - window.innerWidth / 2, y: icon.top + icon.height / 2 - window.innerHeight * 0.42, scale: icon.width / 84 }
}

function launch(item: Listing) {
  deselect()
  const entry = library.entries.find(candidate => candidate.app === item)
  const icon = entry && sectionElement.value?.querySelector(`[data-entry="${CSS.escape(entry.id)}"] img`)?.getBoundingClientRect()
  if (app.showAnimations && icon)
    launching.value = { app: item, icon }
  void launchMiniApp({
    url: item.url,
    title: item.name,
    icon: logo(item),
    description: item.description,
    source: 'my_apps',
    language: app.language,
    userFiat: app.selectedFiat,
    onPresented: () => library.metric({ event: 'open', appId: item.id, source: 'my_apps' }),
  })
  if (!openingMiniAppUrl.value && !isMiniAppActive.value)
    launching.value = undefined
}

const { unregister } = useBackButton(10, () => {
  if (stalled.value) {
    cancelMiniAppLaunch()
    return
  }
  if (isMiniAppActive.value)
    return
  if (sheet.value)
    sheet.value = false
  else if (selected.value)
    deselect()
  else
    emit('home')
})
onBeforeUnmount(() => {
  release()
  unregister()
  if (library.page)
    library.endSession()
})
</script>

<template>
  <DefineEntry v-slot="{ entry }">
    <button v-if="!entry.app && library.size === 'icon'" class="shortcut" @click="tap(browse)">
      <span class="glyph"><IonIcon :icon="catalogIcon" /></span>
      <span class="truncate w-full">{{ $t('Catalog') }}</span>
    </button>
    <div v-else-if="!entry.app" class="catalog" :class="[library.size, { narrow: !wide }]">
      <button class="tile-title" @click="tap(browse)">
        <span class="glyph"><IonIcon :icon="catalogIcon" /></span>
        <span class="min-w-0">
          <strong class="block truncate">{{ wide ? $t('Mini App Catalog') : $t('Catalog') }}</strong>
          <small class="truncate">{{ wide ? $t('Add apps to pay, save and earn') : $t('Add apps') }}</small>
        </span>
        <IonIcon :icon="openIcon" class="jump" />
      </button>
      <template v-if="tile[1] > 1">
        <div v-if="pick" class="promo">
          <motion.button
            :key="pick.id" class="absolute inset-0 w-full text-left"
            :initial="app.showAnimations ? { opacity: 0.45, x: 10 } : false"
            :animate="{ opacity: 1, x: 0 }" :transition="transition"
            @click="tap(() => browse('discover', pick))"
          >
            <img v-if="artwork(pick)" :src="artwork(pick)" alt="" class="w-full h-full object-cover" referrerpolicy="no-referrer" @error="applyIconFallback($event, pick.url)">
            <span class="shade" />
            <span class="promo-name">
              <small v-if="wide">{{ badge }} · {{ library.groupLabels[groupFor(pick)] }}</small>
              <strong class="block truncate">{{ pick.name }}</strong>
              <span v-if="wide && tile[1] > 2" class="tagline">{{ pick.submissions[0]?.tagline || pick.description }}</span>
            </span>
          </motion.button>
          <button class="dots" :aria-label="$t('Next')" @pointerdown.stop="pause" @click="slide++">
            <span v-for="(item, index) in library.promos" :key="item.id" :class="{ active: index === slide % library.promos.length }" />
          </button>
          <motion.button
            class="add" :aria-label="$t('Add {name}', { name: pick.name })" :disabled="!!justAdded"
            :while-press="app.showAnimations ? { scale: 0.9 } : undefined" :transition="transition"
            @pointerdown.stop="pause" @click="tap(() => { justAdded = pick; library.toggle(pick!.id, 'catalog_tile'); showToast({ kind: 'added', id: pick!.id }); nextPick() })"
          >
            <IonIcon :icon="justAdded ? heart : heartOutline" :class="{ 'text-red': justAdded }" /><span v-if="wide">{{ justAdded ? $t('Added') : $t('Add') }}</span>
          </motion.button>
        </div>
        <button v-else class="promo flex items-center justify-center gap-2 text-white" @click="tap(browse)">
          <IonIcon :icon="add" />{{ $t('Explore') }}
        </button>
      </template>
      <div v-if="tile[1] > 2 && library.popular.length">
        <span class="label">{{ $t('Popular now') }}</span>
        <div class="popular" :class="{ named: wide }">
          <div v-for="item in library.popular" :key="item.id" class="popular-app">
            <span class="relative">
              <button :aria-label="item.name" @click="tap(() => browse('discover', item))">
                <img :src="logo(item)" alt="" draggable="false" referrerpolicy="no-referrer" @error="applyIconFallback($event, item.url)">
              </button>
              <button class="plus" :aria-label="$t('Add {name}', { name: item.name })" @click="tap(() => library.toggle(item.id, 'catalog_tile'))">
                <IonIcon :icon="add" />
              </button>
            </span>
            <span v-if="wide" class="truncate w-full">{{ item.name }}</span>
          </div>
        </div>
      </div>
      <button v-if="library.size === 'portrait'" class="see-all" @click="tap(() => browse('all'))">
        {{ $t('See all {count} apps', { count: library.listings.size.toLocaleString() }) }}<IonIcon :icon="chevronForward" />
      </button>
      <div v-if="tile[1] === 4">
        <span class="label">{{ $t('Browse by category') }}</span>
        <div class="grid grid-cols-2 gap-1.5">
          <button v-for="group in groups" :key="group" class="category" @click="tap(() => browse('discover', undefined, group))">
            <span class="category-icon" :class="group.split(' ')[0].toLowerCase()"><IonIcon :icon="categoryIcons[group]" /></span>
            <span class="truncate mr-auto">{{ group === 'Other apps' && tile[0] < 4 ? $t('Other') : library.groupLabels[group] }}</span>
            <span v-if="wide" class="count">{{ groupCounts[group] }}</span>
          </button>
        </div>
      </div>
    </div>
    <button
      v-else-if="!isIcon(entry)" class="widget" :class="[entry.size, { narrow: entry.columns < 4 }]"
      :disabled="!!openingMiniAppUrl" @click="tap(() => launch(entry.app!))"
    >
      <span class="tile-title">
        <img class="logo" :src="logo(entry.app)" alt="" draggable="false" referrerpolicy="no-referrer" @error="applyIconFallback($event, entry.app.url)">
        <span class="min-w-0">
          <strong class="block truncate">{{ entry.app.name }}</strong>
          <small class="truncate">{{ entry.app.submissions[0]?.tagline || entry.app.description }}</small>
        </span>
        <IonIcon :icon="openIcon" class="jump" />
      </span>
      <img
        v-if="entry.rows > 1" class="shot" :class="{ contain: artwork(entry.app) === entry.app.logo }" :src="artwork(entry.app)"
        alt="" draggable="false" referrerpolicy="no-referrer" @error="applyIconFallback($event, entry.app.url)"
      >
      <p v-if="entry.rows > 2 && entry.app.submissions[0]?.tagline && entry.app.description !== entry.app.submissions[0].tagline" class="about">
        {{ entry.app.description }}
      </p>
    </button>
    <button v-else class="shortcut" :disabled="!!openingMiniAppUrl" @click="tap(() => launch(entry.app!))">
      <img :src="logo(entry.app)" alt="" draggable="false" referrerpolicy="no-referrer" @error="applyIconFallback($event, entry.app.url)">
      <span class="truncate w-full">{{ entry.app.name }}</span>
    </button>
  </DefineEntry>

  <motion.section
    ref="section"
    class="library absolute inset-0 overflow-y-auto overflow-x-hidden touch-pan-y" layout-scroll
    :data-no-page-swipe="card || sheet || dragging || resizing ? '' : undefined"
    @pointerdown.capture="held = false" @pointerdown="down" @pointermove="move" @pointerup="release" @pointercancel="release" @contextmenu.prevent
  >
    <header class="flex items-center gap-2 mx-1.5 mb-3">
      <h1 class="text-2xl font-bold mr-auto">
        {{ $t('My Apps') }}
      </h1>
      <button class="circle" :aria-label="$t('Search')" @click="browse('search')">
        <IonIcon :icon="search" />
      </button>
      <button class="circle" :aria-label="$t('Saved')" @click="browse('saved')">
        <IonIcon :icon="heartOutline" />
      </button>
    </header>
    <button v-if="library.storageError" class="text-red py-2" @click="library.retryStorage()">
      {{ $t('Could not sync My Apps on this device. Try again') }}
    </button>
    <div v-if="library.ready" ref="gridElement" class="pages">
      <motion.div class="flex h-full gap-[32px]" :style="{ x: offset }">
        <div v-for="(page, pageIndex) in library.pages" :key="pageIndex" class="shortcuts" :inert="pageIndex !== library.page - 1">
          <motion.div
            v-for="entry in page" :key="entry.id" :data-entry="entry.id"
            class="entry" :class="{ lifted: selected === entry.id && !dragging, spot: dragging?.id === entry.id, app: isIcon(entry) }"
            :style="{ gridColumn: `${entry.column + 1} / span ${entry.columns}`, gridRow: `${entry.row + 1} / span ${entry.rows}` }"
            :data-no-page-swipe="selected === entry.id ? '' : undefined"
            :layout="app.showAnimations && dragging?.id !== entry.id ? (isIcon(entry) ? 'position' : true) : false"
            :initial="false"
            :animate="arriving.has(entry.id) ? { scale: 0.4, opacity: 0 } : { scale: selected === entry.id && !dragging ? (isIcon(entry) ? 1.06 : 1.015) : 1, opacity: 1 }"
            :transition="landing === entry.id ? landTransition : entryTransition"
            @pointerdown="press($event, entry.id)"
          >
            <ReuseEntry :entry="entry" />
            <span v-if="selected === entry.id && !dragging" class="frame" :class="{ round: isIcon(entry), wide: entry.columns > 3, tall: entry.rows > 3 }">
              <button
                v-for="mark in handles" :key="mark" class="mark" :class="mark" :aria-label="$t('Resize')"
                @pointerdown.stop="startResize($event, mark)"
              />
            </span>
          </motion.div>
          <motion.button
            v-if="library.adds[pageIndex]" :key="`add-${library.adds[pageIndex].column}-${library.adds[pageIndex].row}`" class="shortcut text-space/50"
            :style="{ gridColumn: library.adds[pageIndex].column + 1, gridRow: library.adds[pageIndex].row + 1 }"
            :initial="app.showAnimations ? { scale: 0.6, opacity: 0 } : false" :animate="{ scale: 1, opacity: 1 }" :transition="transition" @click="tap(browse)"
          >
            <span class="placeholder"><IonIcon :icon="add" /></span>
            {{ $t('Add app') }}
          </motion.button>
        </div>
      </motion.div>
    </div>

    <AnimatePresence>
      <motion.div
        v-if="dragging" key="remove" class="remove-zone" :class="{ over: overRemove, stays: dragging.id === CATALOG }"
        :initial="app.showAnimations ? { opacity: 0, y: -12 } : false" :animate="{ opacity: 1, y: trashing === 'in' || trashing === 'closing' ? binDrop : 0, scale: trashing === 'closing' ? [1.08, 1.2, 1.04] : overRemove ? 1.08 : 1 }"
        :exit="app.showAnimations ? { opacity: 0, y: -12 } : undefined" :transition="transition"
      >
        <template v-if="dragging.id === CATALOG">
          {{ $t("This card can't be removed") }}
        </template>
        <template v-else>
          <span class="bin">
            <span v-if="trashing === 'closing'" class="poof">
              <motion.i
                v-for="angle in poofAngles" :key="angle"
                :initial="{ x: Math.sin(angle) * 8, y: -Math.cos(angle) * 8, scale: 1, opacity: 1 }"
                :animate="{ x: Math.sin(angle) * 20, y: -Math.cos(angle) * 20, scale: 0.3, opacity: 0 }" :transition="{ duration: 0.38, ease: 'easeOut' }"
              />
            </span>
            <svg class="trash" :class="{ open: overRemove && trashing !== 'closing' }" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M5.5 6.5h13" />
              <g class="lid"><path d="M3.5 6.5h17M9 6.5V4.8c0-.7.6-1.3 1.3-1.3h3.4c.7 0 1.3.6 1.3 1.3v1.7" /></g>
              <path d="m5.5 6.5 1 12.6c.1 1 .9 1.9 2 1.9h7c1.1 0 1.9-.9 2-1.9l1-12.6M10 10.5v6.5M14 10.5v6.5" />
            </svg>
          </span>
          {{ $t('Remove') }}
        </template>
      </motion.div>
    </AnimatePresence>
    <motion.div
      v-if="dragging && draggedEntry" class="ghost" :class="{ app: isIcon(draggedEntry) }" inert
      :style="{ x: ghostX, y: ghostY, width: `${dragging.width}px`, height: `${dragging.height}px` }"
      :initial="{ scale: isIcon(draggedEntry) ? 1.06 : 1.015 }"
      :animate="{ scale: overRemove ? 0.9 : isIcon(draggedEntry) ? 1.06 : 1.015, opacity: overRemove && !trashing ? 0.7 : 1 }" :transition="transition"
    >
      <motion.div class="flight" :style="{ scale: flightScale, opacity: flightOpacity }">
        <ReuseEntry :entry="draggedEntry" />
      </motion.div>
    </motion.div>
    <div v-if="frame" class="resize-frame" :class="{ full: frame.full }" :style="frame.style">
      <span>{{ frame.full ? $t('Page full') : frame.label }}</span>
    </div>

    <AnimatePresence>
      <motion.div
        v-if="card && selectedEntry" :key="selectedEntry.id" class="card" role="dialog" :style="cardStyle"
        :initial="app.showAnimations ? { opacity: 0, scale: 0.94 } : false" :animate="{ opacity: 1, scale: 1 }"
        :exit="app.showAnimations ? { opacity: 0, scale: 0.97 } : undefined" :transition="transition"
      >
        <span class="caret" :class="{ up: !cardStyle.translate }" />
        <header class="flex items-center gap-3">
          <img v-if="selectedEntry.app" class="size-9 rounded-[10px]" :src="logo(selectedEntry.app)" alt="" referrerpolicy="no-referrer" @error="applyIconFallback($event, selectedEntry.app.url)">
          <span v-else class="glyph"><IonIcon :icon="catalogIcon" /></span>
          <strong class="mr-auto truncate">{{ selectedEntry.app?.name ?? $t('Mini App Catalog') }}</strong>
          <button v-if="selectedEntry.app" class="info" :aria-label="$t('Details')" @click="browse('discover', selectedEntry.app)">
            <IonIcon :icon="informationCircleOutline" />
          </button>
        </header>
        <div class="actions">
          <template v-if="selectedEntry.app">
            <button class="action" @click="shareMiniApp(selectedEntry.app); deselect()">
              <IonIcon :icon="shareOutline" />{{ $t('Share') }}
            </button>
            <button class="action text-red" @click="discard(selectedEntry.id)">
              <IonIcon :icon="trashOutline" />{{ $t('Remove') }}
            </button>
          </template>
          <template v-else>
            <button class="action" @click="browse()">
              <ArrowUpRightIcon class="size-[22px]" />{{ $t('Open') }}
            </button>
            <button class="action" @click="card = false; sheet = true">
              <IonIcon :icon="gridOutline" />{{ $t('Widgets') }}
            </button>
          </template>
        </div>
      </motion.div>
    </AnimatePresence>

    <AnimatePresence>
      <motion.div
        v-if="toast" key="toast" class="toast"
        :initial="app.showAnimations ? { y: 12, opacity: 0 } : false"
        :animate="{ y: 0, opacity: 1 }" :exit="app.showAnimations ? { y: 12, opacity: 0 } : undefined" :transition="transition"
      >
        <span v-if="toast.id === CATALOG" class="glyph"><IonIcon :icon="catalogIcon" /></span>
        <img v-else-if="toastApp" class="toast-logo" :src="logo(toastApp)" alt="" referrerpolicy="no-referrer" @error="applyIconFallback($event, toastApp.url)">
        <strong v-if="toast.kind === 'resized'" class="min-w-0 mr-auto truncate">
          {{ toast.id === CATALOG ? $t('The catalog is now {size}', { size: label(library.size) }) : $t('{name} is now {size}', { name: toastApp?.name, size: label(resizedEntry?.size ?? 'icon') }) }}
        </strong>
        <strong v-else-if="toast.kind === 'removed'" class="min-w-0 mr-auto truncate">{{ $t('{name} removed', { name: toast.name }) }}</strong>
        <strong v-else class="min-w-0 mr-auto truncate">{{ $t('Added to My Apps') }}</strong>
        <button class="font-bold text-sky" @click="undo">
          {{ $t('Undo') }}
        </button>
      </motion.div>
    </AnimatePresence>

    <motion.div
      v-if="sheet" class="sheet absolute inset-0 z-30 bg-space/40 flex items-end"
      :initial="app.showAnimations ? { opacity: 0 } : false" :animate="{ opacity: 1 }" :transition="transition"
      @click.self="sheet = false"
    >
      <motion.div
        class="options" role="dialog" aria-modal="true"
        :initial="app.showAnimations ? { y: 36 } : false" :animate="{ y: 0 }" :transition="transition"
      >
        <header class="flex items-start gap-3 mb-4">
          <span class="mr-auto">
            <strong class="block">{{ $t('Catalog widgets') }}</strong>
            <small>{{ $t('Pick how the catalog shows on your page') }}</small>
          </span>
          <button class="circle" :aria-label="$t('Close')" @click="sheet = false">
            <IonIcon :icon="close" />
          </button>
        </header>
        <div class="grid grid-cols-2 gap-3">
          <button
            v-for="shape in shapes" :key="shape" class="preview" :class="shape"
            :aria-pressed="shape === library.size" :disabled="shape !== library.size && !library.fits(shape)" @click="pickShape(shape)"
          >
            <span v-if="shape === library.size" class="badge">{{ $t('On your page') }}</span>
            <span class="flex gap-2 items-center"><span class="glyph"><IonIcon :icon="catalogIcon" /></span>{{ $t('Catalog') }}</span>
            <img v-if="(shape === 'featured' || shape === 'large') && pick" :src="artwork(pick)" class="rounded-xl h-16 w-full object-cover mt-2" alt="" referrerpolicy="no-referrer">
            <strong class="block mt-2">{{ { icon: $t('Icon'), featured: $t('Featured'), banner: $t('Banner'), large: $t('Featured') }[shape] }} · {{ label(shape) }}</strong>
            <small>{{ { icon: $t('Just the catalog'), featured: $t('A money app to add'), banner: $t('Opens the catalog'), large: $t('A money app to add') }[shape] }}</small>
          </button>
        </div>
      </motion.div>
    </motion.div>
  </motion.section>

  <Teleport to="body">
    <AnimatePresence>
      <motion.div
        v-if="launching" key="launch" class="launch" :style="{ zIndex: 99997 }"
        :initial="{ opacity: 0 }" :animate="{ opacity: 1, transition: { duration: 0.14, ease: 'easeOut' } }" :exit="{ opacity: 0, transition: { duration: 0.2, ease: 'easeIn' } }"
      >
        <AnimatePresence>
          <motion.div
            v-if="stalled" key="stalled" class="launch-stalled"
            :initial="{ opacity: 0, y: 8 }" :animate="{ opacity: 1, y: 0 }" :exit="{ opacity: 0 }" :transition="{ duration: 0.2, ease: 'easeOut' }"
          >
            <small>{{ $t('Taking longer than usual') }}</small>
            <button class="launch-close" @click="cancelMiniAppLaunch()">
              <IonIcon :icon="close" />{{ $t('Close') }}
            </button>
          </motion.div>
        </AnimatePresence>
        <motion.strong class="launch-name" :initial="{ opacity: 0, y: 6 }" :animate="{ opacity: 1, y: 0, transition: { duration: 0.16, delay: 0.1 } }" :exit="{ opacity: 0, transition: { duration: 0.08 } }">
          {{ launching.app.name }}
        </motion.strong>
      </motion.div>
      <motion.span
        v-if="launching" key="launch-logo" class="launch-logo" :style="{ zIndex: 99998 }" aria-hidden="true"
        :initial="logoFrom(launching.icon)" :animate="{ x: 0, y: 0, scale: 1, transition: launchTransition }" :exit="{ ...logoFrom(launching.icon), transition: returnTransition }"
      >
        <motion.i
          class="launch-ring" :initial="{ scale: 0.94, opacity: 0 }" :animate="{ scale: 1.25, opacity: [0.5, 0] }"
          :transition="{ duration: 1.2, ease: 'easeOut', delay: 0.35, repeat: Infinity }"
        />
        <img :src="logo(launching.app)" alt="" referrerpolicy="no-referrer" @error="applyIconFallback($event, launching.app.url)">
      </motion.span>
    </AnimatePresence>
  </Teleport>
</template>

<style scoped>
.launch { position: fixed; inset: 0; background: #f8f8f9; color: #1f2348; }
.launch-logo { position: fixed; left: calc(50% - 42px); top: calc(42% - 42px); width: 84px; height: 84px; pointer-events: none; will-change: transform; }
.launch-logo img { position: relative; width: 100%; height: 100%; border-radius: 24%; object-fit: contain; background: white; box-shadow: 0 8px 24px #1f23481f; }
.launch-ring { position: absolute; inset: -6px; border-radius: 30%; border: 2px solid #0582ca; }
.launch-stalled { position: absolute; left: 24px; right: 24px; top: calc(42% + 96px); display: flex; flex-direction: column; align-items: center; gap: 14px; }
.launch-close { display: flex; align-items: center; gap: 6px; padding: 10px 18px; border-radius: 999px; background: #1f23480f; font-size: 15px; font-weight: 600; --ionicon-stroke-width: 48px; }
.launch-name { position: absolute; left: 24px; right: 24px; top: calc(42% + 58px); text-align: center; font-size: 18px; font-weight: bold; }
.library { background: #f8f8f9; padding: calc(var(--ion-safe-area-top, 0px) + 28px) 16px 54px; color: #1f2348; user-select: none; }
.text-red { color: #da334d; }
.circle, .jump, .glyph, .placeholder { flex: none; display: grid; place-items: center; border-radius: 50%; }
.circle { background: #1f23480f; width: 40px; height: 40px; font-size: 20px; --ionicon-stroke-width: 48px; }
.pages { height: calc(100% - 58px); }
.shortcuts { flex: none; width: 100%; display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); grid-template-rows: repeat(6,minmax(78px,1fr)); gap: 16px 10px; }
.entry { position: relative; min-width: 0; min-height: 0; touch-action: none; }
.catalog { height: 100%; }
.shortcut { display: flex; flex-direction: column; align-items: center; gap: 7px; width: 100%; font-size: 12px; font-weight: 600; }
.shortcut img, .placeholder, .shortcut .glyph { width: min(58px, 16vw); aspect-ratio: 1; height: auto; border-radius: 24%; pointer-events: none; }
.shortcut img { object-fit: contain; background: white; }
.shortcut img, .shortcut .glyph { transition: box-shadow 0.2s ease-out; }
.shortcut .glyph { font-size: 26px; }
.placeholder { border: 2px dashed #1f23483d; font-size: 30px; }
.lifted .shortcut :is(img, .glyph), .ghost .shortcut :is(img, .glyph) { box-shadow: 0 12px 24px #1f234838, 0 3px 8px #1f23481f; }
.lifted :is(.catalog, .widget), .ghost :is(.catalog, .widget) { box-shadow: 0 16px 36px #1f234829, 0 3px 10px #1f23481a; }
.spot > :not(.frame) { visibility: hidden; }
.spot::after { content: ''; position: absolute; inset: 0; border: 2px dashed #0582ca80; border-radius: 24px; background: #0582ca0d; }
.spot.app::after { inset: 0 auto auto 50%; width: min(58px, 16vw); aspect-ratio: 1; translate: -50% 0; border-radius: 24%; }
.frame { position: absolute; inset: -3px; pointer-events: none; border: 1.5px solid #0582ca; border-radius: 27px; }
.frame.round { border-radius: 26%; }
.app .frame { inset: -4px auto auto 50%; width: calc(min(58px, 16vw) + 8px); aspect-ratio: 1; translate: -50% 0; }
.mark { position: absolute; width: 40px; height: 40px; margin: -20px; display: grid; place-items: center; touch-action: none; pointer-events: auto; }
.mark.n, .mark.s { left: 50%; }
.mark.e, .mark.w { top: 50%; }
.mark.nw, .mark.n, .mark.ne { top: -1.5px; }
.mark.sw, .mark.s, .mark.se { top: calc(100% + 1.5px); }
.mark.nw, .mark.w, .mark.sw { left: -1.5px; }
.mark.ne, .mark.e, .mark.se { left: calc(100% + 1.5px); }
.mark::after { content: ''; border: 0 solid #0582ca; }
.mark:is(.nw,.ne,.sw,.se)::after { width: 30px; height: 30px; }
.round .mark:is(.nw,.ne,.sw,.se)::after { width: 22px; height: 22px; }
.mark.nw::after { border-width: 4px 0 0 4px; border-top-left-radius: 28px; translate: 13.75px 13.75px; }
.mark.ne::after { border-width: 4px 4px 0 0; border-top-right-radius: 28px; translate: -13.75px 13.75px; }
.mark.sw::after { border-width: 0 0 4px 4px; border-bottom-left-radius: 28px; translate: 13.75px -13.75px; }
.mark.se::after { border-width: 0 4px 4px 0; border-bottom-right-radius: 28px; translate: -13.75px -13.75px; }
.round .mark.nw::after { border-top-left-radius: 18px; translate: 9.75px 9.75px; }
.round .mark.ne::after { border-top-right-radius: 18px; translate: -9.75px 9.75px; }
.round .mark.sw::after { border-bottom-left-radius: 18px; translate: 9.75px -9.75px; }
.round .mark.se::after { border-bottom-right-radius: 18px; translate: -9.75px -9.75px; }
.wide .mark:is(.n,.s)::after { width: 30px; height: 4px; border-radius: 2px; background: #0582ca; }
.tall .mark:is(.e,.w)::after { width: 4px; height: 30px; border-radius: 2px; background: #0582ca; }
.mark.n::after { translate: 0 0.75px; }
.mark.s::after { translate: 0 -0.75px; }
.mark.e::after { translate: -0.75px 0; }
.mark.w::after { translate: 0.75px 0; }
.catalog, .widget, .options, .toast, .preview, .card { background: white; border-radius: 24px; box-shadow: 0 3px 13px #1f234813, 0 1px 3px #1f23480d; padding: 14px; }
.catalog, .widget { display: flex; flex-direction: column; gap: 10px; overflow: hidden; transition: box-shadow 0.2s ease-out; }
.widget { width: 100%; height: 100%; text-align: left; }
.logo { flex: none; width: 52px; height: 52px; border-radius: 24%; object-fit: contain; background: white; box-shadow: 0 1px 4px #1f23481f; pointer-events: none; }
.narrow .logo { width: 40px; height: 40px; }
.compact .logo { width: 34px; height: 34px; }
.shot { flex: 1; min-height: 0; width: 100%; border-radius: 16px; object-fit: cover; background: #1f23480a; pointer-events: none; }
.shot.contain { object-fit: contain; padding: 12px; }
.about { flex: none; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; font-size: 13px; line-height: 1.35; color: #1f2348b3; }
:is(.tall, .poster, .expanded) .about { -webkit-line-clamp: 5; }
.tile-title { display: flex; align-items: center; flex: none; text-align: left; gap: 12px; font-size: 17px; min-width: 0; }
:is(.banner, .strip, .compact) .tile-title { height: 100%; }
.glyph { width: 52px; height: 52px; background: linear-gradient(140deg,#0582ca,#2858dc); border-radius: 24%; color: white; font-size: 21px; }
.jump { background: #0582ca18; color: #0582ca; margin-left: auto; padding: 10.5px; font-size: 10px; }
small { display: block; color: #1f234880; font-size: 13px; }
.narrow .glyph, .card .glyph, .options .glyph { width: 40px; height: 40px; font-size: 16px; }
.narrow .tile-title { gap: 7px; font-size: 15px; }
.narrow .jump { padding: 7px; font-size: 8px; }
.compact .glyph { width: 34px; height: 34px; }
:is(.catalog, .widget).compact { padding: 10px 12px; }
.promo { background: linear-gradient(120deg,#1f2348,#0582ca); position: relative; border-radius: 16px; flex: 1; min-height: 72px; overflow: hidden; }
.shade { position: absolute; inset: 0; background: linear-gradient(60deg,#131a3bea, #131a3b22); }
.promo-name { position: absolute; bottom: 10px; left: 12px; right: 88px; color: white; font-size: 20px; }
.promo-name small { color: white; background: #0582ca; display: inline-block; padding: 2px 6px; text-transform: uppercase; border-radius: 9px; font-weight: bold; font-size: 9px; }
.narrow .promo-name { font-size: 16px; right: 42px; }
.dots, .add { position: absolute; right: 12px; display: flex; align-items: center; }
.dots { top: 0; height: 30px; gap: 4px; }
.dots span { width: 5px; height: 5px; border-radius: 4px; background: #ffffff85; }
.dots .active { width: 14px; background: white; }
.add { --ionicon-stroke-width: 48px; bottom: 12px; gap: 5px; font-weight: bold; font-size: 13px; border-radius: 20px; padding: 5px 13px; background: white; color: #0582ca; }
.narrow .add { padding: 7px; right: 7px; }
.label { display: block; margin-bottom: 6px; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #1f234880; }
.popular { display: flex; gap: 12px; }
.popular.named { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
:is(.panel, .board, .poster) .popular.named { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.popular-app { display: flex; flex-direction: column; align-items: center; gap: 3px; font-size: 12px; font-weight: 600; text-align: center; }
.popular img { width: 36px; height: 36px; border-radius: 24%; object-fit: contain; background: white; box-shadow: 0 1px 4px #1f23481f; }
.plus { position: absolute; right: -6px; bottom: -6px; width: 18px; height: 18px; border-radius: 50%; display: grid; place-items: center; background: #0582ca; color: white; border: 2px solid white; font-size: 12px; --ionicon-stroke-width: 64px; }
.see-all { display: flex; align-items: center; gap: 2px; margin-top: auto; font-size: 14px; font-weight: 600; color: #0582ca; }
.category { display: flex; align-items: center; gap: 6px; min-width: 0; background: #1f23480a; border-radius: 12px; padding: 6px; font-size: 14px; font-weight: 600; text-align: left; }
.category-icon { flex: none; display: grid; place-items: center; width: 22px; height: 22px; border-radius: 7px; color: white; font-size: 13px; }
.narrow .category { font-size: 13px; gap: 5px; padding: 5px; }
.narrow .category-icon { width: 20px; height: 20px; font-size: 12px; }
:is(.tall, .poster, .expanded).catalog { padding: 12px; }
:is(.poster, .expanded) .glyph { width: 46px; height: 46px; }
:is(.strip, .panel, .board) .glyph { width: 40px; height: 40px; font-size: 16px; }
:is(.poster, .expanded) .promo { min-height: 112px; }
.category-icon.pay { background: linear-gradient(140deg, #0582ca, #2858dc); }
.category-icon.save { background: #21bca5; }
.category-icon.earn { background: #e9b213; }
.category-icon.other { background: #1f234814; color: #1f234899; }
.count { color: #1f234880; font-size: 13px; font-weight: 500; font-variant-numeric: tabular-nums; }
.tagline { display: block; margin-top: 2px; font-size: 13px; font-weight: 500; color: #ffffffcc; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.remove-zone { position: absolute; z-index: 20; top: calc(var(--ion-safe-area-top, 0px) + 8px); left: 0; right: 0; margin: auto; width: fit-content; display: flex; align-items: center; gap: 8px; padding: 10px 18px; border-radius: 999px; background: white; color: #1f2348; font-weight: bold; box-shadow: 0 6px 18px #1f234824; transition: background-color 0.15s ease-out, color 0.15s ease-out; }
.trash { width: 20px; height: 20px; overflow: visible; }
.bin { position: relative; display: grid; }
.flight { width: 100%; height: 100%; }
.ghost.app .flight { transform-origin: 50% calc(min(58px, 16vw) / 2); }
.poof i { position: absolute; left: 50%; top: 45%; width: 4px; height: 4px; margin: -2px; border-radius: 50%; background: currentColor; }
.trash .lid { transform-box: fill-box; transform-origin: 100% 100%; transition: transform 0.18s ease-out; }
.trash.open .lid { transform: translate(1px, -2px) rotate(28deg); }
.remove-zone.over { background: #da334d; color: white; }
.remove-zone.stays { color: #1f2348b3; }
.ghost { position: absolute; z-index: 30; top: 0; left: 0; pointer-events: none; }
.resize-frame { position: absolute; z-index: 20; pointer-events: none; border: 2px dashed #0582ca; border-radius: 24px; background: #0582ca0f; transition: width 0.12s ease-out, height 0.12s ease-out, left 0.12s ease-out, top 0.12s ease-out; }
.resize-frame.full { border-color: #da334d; background: #da334d0f; }
.resize-frame span { position: absolute; left: 50%; bottom: -14px; translate: -50% 0; padding: 4px 10px; border-radius: 999px; background: #0582ca; color: white; font-size: 12px; font-weight: bold; white-space: nowrap; font-variant-numeric: tabular-nums; }
.resize-frame.full span { background: #da334d; }
.card { position: absolute; z-index: 25; padding: 0; border-radius: 24px; box-shadow: 0 14px 36px #1f23482e, 0 2px 8px #1f234814; }
.card header { padding: 14px 16px; }
.caret { position: absolute; left: var(--caret); width: 18px; height: 18px; margin-left: -9px; rotate: 45deg; border-radius: 3px; background: #f1f1f4; bottom: -7px; }
.caret.up { background: white; bottom: auto; top: -7px; }
.info { display: grid; place-items: center; width: 36px; height: 36px; margin: -6px -6px -6px 0; font-size: 24px; color: #1f234899; }
.actions { position: relative; display: flex; background: #f1f1f4; border-radius: 0 0 24px 24px; padding: 6px; }
.action { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 10px 12px; border-radius: 16px; flex: 1; font-size: 15px; font-weight: 600; }
.action ion-icon { font-size: 22px; --ionicon-stroke-width: 40px; }
.options { width: 100%; padding: 22px 22px 44px; border-radius: 24px 24px 0 0; max-height: 100%; overflow: auto; }
.preview { position: relative; border: 2px solid transparent; text-align: left; transition: opacity 0.15s ease-out; }
.preview:is(.banner,.large) { grid-column: span 2; }
.preview[aria-pressed=true] { border-color: #0582ca; }
.preview:disabled { opacity: 0.4; }
.badge { position: absolute; top: 10px; right: 10px; padding: 2px 8px; border-radius: 999px; background: #0582ca; color: white; font-size: 11px; font-weight: bold; }
.toast { position: absolute; z-index: 20; bottom: 44px; left: 16px; right: 16px; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 15px 16px 15px 12px; border-radius: 20px; box-shadow: 0 12px 32px #1f23481c, 0 2px 6px #1f23480d; }
.toast strong { font-size: 16px; }
.toast button { font-size: 15px; }
.toast .glyph, .toast-logo { flex: none; width: 32px; height: 32px; border-radius: 8px; font-size: 16px; }
.toast-logo { object-fit: contain; background: white; box-shadow: 0 1px 4px #1f23481f; }
</style>

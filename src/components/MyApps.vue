<script setup lang="ts">
import type { MotionValue } from 'motion-v'
import type { Listing } from '@/stores/mini-app-catalog'
import type { Entry, TileSize } from '@/stores/my-apps'
import { Capacitor } from '@capacitor/core'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { IonIcon, IonSkeletonText, useBackButton } from '@ionic/vue'
import { createReusableTemplate, promiseTimeout, unrefElement, until, useEventListener, useIntervalFn, useTimeoutFn } from '@vueuse/core'
import { add, card as cardIcon, chevronForward, grid, gridOutline, heart, heartOutline, search, server, trendingUp } from 'ionicons/icons'
import { animate, AnimatePresence, motion, useMotionValue, useTransform } from 'motion-v'
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import CatalogWidgetSheet from '@/components/CatalogWidgetSheet.vue'
import ArrowUpRightIcon from '@/components/icons/arrow-up-right.vue'
import MiniAppIcon from '@/components/MiniAppIcon.vue'
import MiniAppLaunchSplash from '@/components/MiniAppLaunchSplash.vue'
import MiniAppMenu from '@/components/MiniAppMenu.vue'
import RoundIconButton from '@/components/RoundIconButton.vue'
import { isMiniAppActive } from '@/composables/useMiniAppHost'
import { Modal, useModal } from '@/composables/useModal'
import { useSwipeDismiss } from '@/composables/useSwipeDismiss'
import { i18n } from '@/i18n/i18n-setup'
import { trackMyAppsMetric } from '@/lib/analytics'
import { CATALOG_ICON } from '@/lib/mini-app-icons'
import { launchMiniApp, openingMiniAppUrl } from '@/lib/mini-app-launcher'
import { SystemGestures } from '@/lib/system-gestures'
import { useApp } from '@/stores/app'
import { useMiniApps } from '@/stores/mini-apps'
import { artwork, CATALOG, COLUMNS, dimensions, groupFor, groups, ROWS, tagline, useMyApps } from '@/stores/my-apps'

defineProps<{ offset: MotionValue<number> }>()
const emit = defineEmits<{ home: [] }>()
const app = useApp()
const catalog = useMiniApps()
const library = useMyApps()
const { showModal } = useModal()
const [DefineEntry, ReuseEntry] = createReusableTemplate<{ entry: Entry }>()
const openIcon = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path class="ionicon-fill-none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" d="M1.3 8.7 8.7 1.3M3 1.3h5.7V7"/></svg>'
const categoryIcons = { 'Pay': cardIcon, 'Save': server, 'Earn': trendingUp, 'Other apps': grid } as const
const handles = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const
const sides = { left: 'w', top: 'n', right: 'e', bottom: 's' } as const
type Box = Record<keyof typeof sides, number>
const selectedScale = 0.95
const frameGap = 10.5
const iconFrameGap = 4
const maxSizeSlack = 6
const handleReach = 20
type Toast = { kind: 'removed', id: string, name: string, order: ReturnType<typeof library.arrangement>, layout: string } | { kind: 'added', id: string }

const selected = ref<string>()
const card = ref(false)
const cardAnchor = shallowRef<{ rect: DOMRect, gap: number }>()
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
const resizing = ref<{ id: string, handle: string, left: number, top: number, right: number, bottom: number, from: TileSize, metrics: NonNullable<ReturnType<typeof pageMetrics>>, x: number, y: number, frame: Box, wanted?: TileSize, limit?: 'full' | 'max', blocked?: 'full' | 'max' }>()
const frame = { left: useMotionValue(0), top: useMotionValue(0), right: useMotionValue(0), bottom: useMotionValue(0) }
const frameWidth = useTransform(() => frame.right.get() - frame.left.get())
const frameHeight = useTransform(() => frame.bottom.get() - frame.top.get())
const toast = ref<Toast>()
const section = ref()
const sectionElement = computed(() => unrefElement(section) as HTMLElement | undefined)
const gridElement = ref<HTMLElement>()
const slide = ref(0)
const slideStep = ref(1)
let swipeStart: number | undefined
const justAdded = ref<Listing>()
const browsing = ref(false)
const arriving = ref(new Set<string>())
const launching = ref<{ app: Listing, icon: DOMRect }>()

const layout = computed(() => library.pages.map(page => page.map(entry => entry.id).join()).join('|'))
const selectedEntry = computed(() => library.entries.find(entry => entry.id === selected.value))
const selectedRect = computed(() => selectedEntry.value && entryRect(selectedEntry.value, resizing.value?.metrics))
const resizeShift = computed(() => {
  const area = resizing.value
  const rect = selectedRect.value
  if (!area || !rect)
    return { x: 0, y: 0 }
  const page = area.metrics.rect
  const left = area.handle.includes('w') ? area.right - rect.width : area.left
  const top = area.handle.includes('n') ? area.bottom - rect.height : area.top
  return {
    x: Math.max(page.left, Math.min(left, page.right - rect.width)) - rect.left,
    y: Math.max(page.top, Math.min(top, page.bottom - rect.height)) - rect.top,
  }
})
const draggedEntry = computed(() => library.entries.find(entry => entry.id === dragging.value?.id))
const toastApp = computed(() => toast.value && library.listings.get(toast.value.id))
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
  ? { type: 'spring' as const, stiffness: 520, damping: 32, layout: { duration: dragging.value ? 0.24 : selected.value ? 0.3 : 0.65, ease: [0.2, 0, 0, 1] as const } }
  : { duration: 0 })
const landTransition = computed(() => app.showAnimations
  ? { ...entryTransition.value, stiffness: 420, damping: 15, opacity: { duration: 0.18, ease: 'easeOut' as const } }
  : entryTransition.value)

const { start: nextPick } = useTimeoutFn(() => {
  slideStep.value = 1
  justAdded.value = undefined
}, 1700, { immediate: false })
const { start: hideToast } = useTimeoutFn(() => {
  toast.value = undefined
}, 5000, { immediate: false })
const toastSwipe = useSwipeDismiss(() => toast.value = undefined)
const { pause, resume } = useIntervalFn(() => {
  if (app.showAnimations && !document.hidden && !selected.value && !sheet.value && !isMiniAppActive.value && library.page === 1) {
    slideStep.value = 1
    slide.value++
  }
}, 6000)

let pressed: { x: number, y: number, id: string, armed: boolean } | undefined
let held = false
let timer: ReturnType<typeof setTimeout>

function swipePromo(event: TouchEvent) {
  const dx = event.changedTouches[0].clientX - (swipeStart ?? event.changedTouches[0].clientX)
  swipeStart = undefined
  if (Math.abs(dx) < 32 || justAdded.value || held)
    return
  pause()
  slideStep.value = dx < 0 ? 1 : -1
  slide.value += dx < 0 ? 1 : library.promos.length - 1
}

let dragFrame: { box: DOMRect, scroll: number, metrics: NonNullable<ReturnType<typeof pageMetrics>>, placement: string } | undefined
let edge = 0
let edgeTimer: ReturnType<typeof setTimeout>
let lastTarget: string | undefined
let reorderTimer: ReturnType<typeof setTimeout>
let arrivals = Promise.resolve()

watch(() => library.page, (page, previous) => {
  if (!page && previous) {
    library.endSession()
    sheet.value = false
    resume()
  }
  if (!dragging.value)
    deselect()
}, { flush: 'sync' })
watch([() => library.page, () => library.pages.length, gridElement], ([page]) => {
  gridElement.value?.querySelectorAll<HTMLElement>('.shortcuts').forEach((element, index) => element.inert = index !== page - 1)
}, { flush: 'post', immediate: true })

watch(() => library.arrival, (next) => {
  if (!next || !library.page)
    return
  if (app.showAnimations)
    arriving.value.add(next.id)
  arrivals = arrivals.then(() => land(next.id))
})

watch(layout, (current) => {
  if (toast.value?.kind === 'removed' && toast.value.layout !== current)
    toast.value = undefined
})

watch([selectedEntry, resizing], ([entry, area], [previous]) => {
  const target = entry && selectedRect.value && frameBox(entry, selectedRect.value)
  keepBackGestureOff(target)
  if (!target)
    return
  for (const side of Object.keys(sides) as (keyof typeof sides)[]) {
    if (area?.handle.includes(sides[side]))
      continue
    if (app.showAnimations && entry.id === previous?.id)
      animate(frame[side], target[side], entryTransition.value.layout)
    else
      frame[side].jump(target[side])
  }
}, { flush: 'post' })

useEventListener(window, 'resize', () => {
  release()
  deselect()
})

function keepBackGestureOff(lines?: Box) {
  if (!Capacitor.isPluginAvailable('SystemGestures'))
    return
  const { left, top } = sectionElement.value!.getBoundingClientRect()
  const { scrollTop } = sectionElement.value!
  const pixels = (length: number) => Math.round(length * window.devicePixelRatio)
  const rects = lines
    ? [lines.left, lines.right].flatMap(x => [lines.top, (lines.top + lines.bottom) / 2, lines.bottom].map(y => ({
        left: pixels(left + x - handleReach),
        top: pixels(top + y - scrollTop - handleReach),
        right: pixels(left + x + handleReach),
        bottom: pixels(top + y - scrollTop + handleReach),
      })))
    : []
  void SystemGestures.setExclusionRects({ rects }).catch(() => {})
}

function isIcon(entry: Entry) {
  return entry.size === 'icon'
}

function iconSize() {
  return Math.min(58, window.innerWidth * 0.16)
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
  return { x: x - box.left, y: y - box.top + sectionElement.value!.scrollTop }
}

function pageMetrics(index = library.page - 1) {
  const page = gridElement.value?.querySelectorAll<HTMLElement>('.shortcuts')[index]
  if (!page)
    return
  const rect = page.getBoundingClientRect()
  const style = getComputedStyle(page)
  const gapX = Number.parseFloat(style.columnGap)
  const gapY = Number.parseFloat(style.rowGap)
  const width = Number.parseFloat(style.gridTemplateColumns)
  const height = Number.parseFloat(style.gridTemplateRows)
  return { rect: new DOMRect(rect.left, rect.top, rect.width, ROWS * (height + gapY) - gapY), gapX, gapY, width, height }
}

function entryRect(entry: Entry, metrics = pageMetrics(entry.page)) {
  if (!metrics)
    return
  const left = metrics.rect.left + entry.column * (metrics.width + metrics.gapX)
  const top = metrics.rect.top + entry.row * (metrics.height + metrics.gapY)
  const width = entry.columns * (metrics.width + metrics.gapX) - metrics.gapX
  const height = entry.rows * (metrics.height + metrics.gapY) - metrics.gapY
  return { left, top, right: left + width, bottom: top + height, width, height, metrics }
}

function frameBox(entry: Entry, rect: { left: number, top: number, width: number, height: number }): Box {
  const { x, y } = sectionPoint(rect.left + resizeShift.value.x, rect.top + resizeShift.value.y)
  if (isIcon(entry)) {
    const half = iconSize() / 2 + iconFrameGap
    return { left: x + rect.width / 2 - half, top: y - iconFrameGap, right: x + rect.width / 2 + half, bottom: y + iconSize() + iconFrameGap }
  }
  const inset = { x: rect.width * (1 - selectedScale) / 2 - frameGap, y: rect.height * (1 - selectedScale) / 2 - frameGap }
  return { left: x + inset.x, top: y + inset.y, right: x + rect.width - inset.x, bottom: y + rect.height - inset.y }
}

function anchorCard() {
  const rect = selectedEntry.value && entryRect(selectedEntry.value)
  if (rect)
    cardAnchor.value = { rect: new DOMRect(rect.left, rect.top, rect.width, rect.height), gap: isIcon(selectedEntry.value!) ? 12 : 24 }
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
  const box = selected.value === id && selectedEntry.value?.size === 'icon' && sectionElement.value?.querySelector('.frame')?.getBoundingClientRect()
  if (box) {
    const x = (event.clientX - box.left) / box.width - 0.5
    const y = (event.clientY - box.top) / box.height - 0.5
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
  const metrics = pageMetrics()
  if (!rect || !metrics)
    return
  dragFrame = { box: sectionElement.value!.getBoundingClientRect(), scroll: sectionElement.value!.scrollTop, metrics, placement: placement() }
  held = true
  dragging.value = { id: entry.id, order: library.arrangement(), width: rect.width, height: rect.height, dx: event.clientX - rect.left, dy: event.clientY - rect.top }
  card.value = false
  lastTarget = entry.id
  sectionElement.value?.setPointerCapture(event.pointerId)
  drag(event)
}

function drag(event: PointerEvent) {
  const item = dragging.value!
  const entry = draggedEntry.value
  if (trashing.value || !dragFrame || !entry)
    return
  const { box, scroll, metrics } = dragFrame
  ghostX.set(event.clientX - box.left - item.dx)
  ghostY.set(event.clientY - box.top + scroll - item.dy)
  const zone = sectionElement.value?.querySelector('.remove-zone')?.getBoundingClientRect()
  overRemove.value = item.id !== CATALOG && !!zone
    && Math.hypot(Math.max(zone.left - event.clientX, 0, event.clientX - zone.right), Math.max(zone.top - event.clientY, 0, event.clientY - zone.bottom)) < (isIcon(entry) ? 40 : 1)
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
  if (!isIcon(entry)) {
    const column = Math.max(0, Math.min(Math.round((event.clientX - item.dx - metrics.rect.left) / (metrics.width + metrics.gapX)), COLUMNS - entry.columns))
    const row = Math.max(0, Math.min(Math.round((event.clientY - item.dy - metrics.rect.top) / (metrics.height + metrics.gapY)), ROWS - entry.rows))
    const spot = `${column},${row}`
    if (spot === lastTarget)
      return
    lastTarget = spot
    clearTimeout(reorderTimer)
    reorderTimer = setTimeout(() => library.moveNear(item.id, column, row), 160)
    return
  }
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
  held = true
  clearTimeout(timer)
  pressed = undefined
  card.value = false
  resizing.value = {
    id: selectedEntry.value.id,
    handle,
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    from: selectedEntry.value.size,
    metrics: rect.metrics,
    x: event.clientX,
    y: event.clientY,
    frame: { left: frame.left.get(), top: frame.top.get(), right: frame.right.get(), bottom: frame.bottom.get() },
  }
  sectionElement.value?.setPointerCapture(event.pointerId)
  resize(event)
}

function followFinger(line: Box, rest: Box) {
  const { handle, metrics: { rect } } = resizing.value!
  const page = sectionPoint(rect.left, rect.top)
  const smallest = iconSize() + 2 * iconFrameGap
  if (handle.includes('w'))
    frame.left.jump(Math.max(page.x - frameGap, Math.min(line.left, rest.right - smallest)))
  if (handle.includes('e'))
    frame.right.jump(Math.min(page.x + rect.width + frameGap, Math.max(line.right, rest.left + smallest)))
  if (handle.includes('n'))
    frame.top.jump(Math.max(page.y - frameGap, Math.min(line.top, rest.bottom - smallest)))
  if (handle.includes('s'))
    frame.bottom.jump(Math.min(page.y + rect.height + frameGap, Math.max(line.bottom, rest.top + smallest)))
}

function pulledPastMaxSize(line: Box, rest: Box) {
  const { handle } = resizing.value!
  const entry = selectedEntry.value!
  const [maxColumns, maxRows] = dimensions.expanded
  if ((/[ew]/.test(handle) && entry.columns < maxColumns) || (/[ns]/.test(handle) && entry.rows < maxRows))
    return false
  return (handle.includes('w') && rest.left - line.left > maxSizeSlack)
    || (handle.includes('e') && line.right - rest.right > maxSizeSlack)
    || (handle.includes('n') && rest.top - line.top > maxSizeSlack)
    || (handle.includes('s') && line.bottom - rest.bottom > maxSizeSlack)
}

function resize(event: PointerEvent) {
  const area = resizing.value!
  const current = selectedEntry.value?.size
  const { metrics } = area
  if (!current)
    return
  const dx = event.clientX - area.x
  const dy = event.clientY - area.y
  const line = { left: area.frame.left + dx, top: area.frame.top + dy, right: area.frame.right + dx, bottom: area.frame.bottom + dy }
  const span = (length: number, cell: number, gap: number) => (length + gap) / (cell + gap)
  const columns = span(area.handle.includes('e') ? event.clientX - area.left : area.handle.includes('w') ? area.right - event.clientX : area.right - area.left, metrics.width, metrics.gapX)
  const rows = span(area.handle.includes('s') ? event.clientY - area.top : area.handle.includes('n') ? area.bottom - event.clientY : area.bottom - area.top, metrics.height, metrics.gapY)
  const sizes = Object.keys(dimensions) as TileSize[]
  const distance = (size: TileSize) => Math.abs(dimensions[size][0] - columns) + Math.abs(dimensions[size][1] - rows)
  const wanted = sizes.reduce((best, size) => distance(size) < distance(best) ? size : best)
  if (wanted !== area.wanted) {
    area.wanted = wanted
    const [width, height] = dimensions[wanted]
    const fitting = sizes
      .filter(size => dimensions[size][0] <= width && dimensions[size][1] <= height && (size === current || library.fits(size, area.id)))
      .reduce<TileSize | undefined>((best, size) => !best || dimensions[size][0] * dimensions[size][1] > dimensions[best][0] * dimensions[best][1] ? size : best, undefined)
    if (fitting)
      library.resize(fitting, area.id)
  }
  const rest = frameBox(selectedEntry.value, selectedRect.value!)
  followFinger(line, rest)
  area.limit = selectedEntry.value.size !== wanted ? 'full' : pulledPastMaxSize(line, rest) ? 'max' : undefined
  area.blocked ??= area.limit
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

function placement() {
  return library.entries.map(entry => `${entry.id}:${entry.page}`).join()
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
    if (dropped) {
      remove(id, order)
    }
    else {
      if (placement() !== dragFrame?.placement)
        trackMyAppsMetric({ event: 'layout_changed', action: 'reorder', appId: id })
      void library.persist()
    }
    dragging.value = undefined
    overRemove.value = false
    deselect()
  }
  if (resizing.value) {
    const { id, from, blocked } = resizing.value
    resizing.value = undefined
    const size = library.entries.find(entry => entry.id === id)?.size
    if (size !== from)
      trackMyAppsMetric({ event: 'layout_changed', action: 'resize', appId: id, size })
    if (blocked)
      trackMyAppsMetric({ event: 'resize_blocked', appId: id, limit: blocked, size })
  }
  pressed = undefined
}

function ignoreOtherFingers(event: PointerEvent) {
  if (!event.isPrimary)
    event.stopPropagation()
  else if (event.type === 'pointerdown')
    held = false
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
    const icon = isIcon(entry) ? iconSize() : Math.min(width, height)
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
  if (last?.kind === 'added') {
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
  if (library.size !== from)
    trackMyAppsMetric({ event: 'layout_changed', action: 'resize', appId: CATALOG, size: library.size })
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
  const page = library.pageOf(id)
  if (page && library.page && page !== library.page) {
    library.page = page
    if (app.showAnimations)
      await promiseTimeout(450)
  }
  arriving.value.delete(id)
  if (page && library.page && app.showAnimations)
    void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {})
  await promiseTimeout(500)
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
    icon: catalog.logoFor(item),
    description: item.description,
    source: 'my_apps',
    language: app.language,
    userFiat: app.selectedFiat,
    onPresented: () => library.metric({ event: 'open', appId: item.id, source: 'my_apps' }),
  })
  if (!openingMiniAppUrl.value && !isMiniAppActive.value)
    launching.value = undefined
}

const { unregister } = useBackButton(10, (processNextHandler) => {
  if (!library.page)
    return processNextHandler()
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
  keepBackGestureOff()
  unregister()
  if (library.page)
    library.endSession()
})
</script>

<template>
  <DefineEntry v-slot="{ entry }">
    <button v-if="!entry.app && library.size === 'icon'" class="shortcut" @click="tap(browse)">
      <span class="glyph"><IonIcon :icon="CATALOG_ICON" /></span>
      <span class="truncate w-full">{{ $t('Catalog') }}</span>
    </button>
    <div v-else-if="!entry.app" class="catalog" :class="[library.size, { narrow: !wide }]">
      <button class="tile-title" @click="tap(browse)">
        <span class="glyph"><IonIcon :icon="CATALOG_ICON" /></span>
        <span class="min-w-0">
          <strong class="block truncate">{{ wide ? $t('Mini App Catalog') : $t('Catalog') }}</strong>
          <small class="truncate">{{ wide ? $t('Add apps to pay, save and earn') : $t('Add apps') }}</small>
        </span>
        <IonIcon :icon="openIcon" class="jump" />
      </button>
      <template v-if="tile[1] > 1">
        <div v-if="pick" class="promo" data-no-page-swipe @touchstart.passive="swipeStart = $event.touches[0].clientX" @touchend="swipePromo">
          <motion.button
            :key="pick.id" class="absolute inset-0 w-full text-left"
            :initial="app.showAnimations ? { opacity: 0.45, x: 10 * slideStep } : false"
            :animate="{ opacity: 1, x: 0 }" :transition="transition"
            @click="tap(() => browse('discover', pick))"
          >
            <MiniAppIcon v-if="artwork(pick)" :src="artwork(pick)" :url="pick.url" class="w-full h-full object-cover" />
            <span class="shade" />
            <span class="promo-name">
              <small v-if="wide">{{ badge }} · {{ library.groupLabels[groupFor(pick)] }}</small>
              <strong class="block truncate">{{ pick.name }}</strong>
              <span v-if="wide && tile[1] > 2" class="tagline">{{ tagline(pick) }}</span>
            </span>
          </motion.button>
          <button class="dots" :aria-label="$t('Next')" @pointerdown.stop="pause" @click="slideStep = 1; slide++">
            <span v-for="(item, index) in library.promos" :key="item.id" :class="{ active: index === slide % library.promos.length }" />
          </button>
          <button
            class="add" :aria-label="$t('Add {name}', { name: pick.name })" :disabled="!!justAdded"
            @pointerdown.stop="pause" @click="tap(() => { justAdded = pick; library.toggle(pick!.id, 'catalog_tile'); showToast({ kind: 'added', id: pick!.id }); nextPick() })"
          >
            <IonIcon :icon="justAdded ? heart : heartOutline" :class="{ 'text-red': justAdded }" /><span v-if="wide">{{ justAdded ? $t('Added') : $t('Add') }}</span>
          </button>
        </div>
        <div v-else-if="catalog.isLoading" class="promo loading" aria-hidden="true">
          <IonSkeletonText :animated="true" class="absolute inset-0 m-0 size-full" />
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
                <MiniAppIcon :src="catalog.logoFor(item)" :url="item.url" draggable="false" />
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
        <MiniAppIcon class="logo" :src="catalog.logoFor(entry.app)" :url="entry.app.url" draggable="false" />
        <span class="min-w-0">
          <strong class="block truncate">{{ entry.app.name }}</strong>
          <small class="truncate">{{ tagline(entry.app) }}</small>
        </span>
        <IonIcon :icon="openIcon" class="jump" />
      </span>
      <MiniAppIcon
        v-if="entry.rows > 1" class="shot" :class="{ contain: artwork(entry.app) === entry.app.logo }" :src="artwork(entry.app) || catalog.logoFor(entry.app)"
        :url="entry.app.url" draggable="false"
      />
      <p v-if="entry.rows > 2 && tagline(entry.app) !== entry.app.description" class="about">
        {{ entry.app.description }}
      </p>
    </button>
    <button v-else class="shortcut" :disabled="!!openingMiniAppUrl" @click="tap(() => launch(entry.app!))">
      <MiniAppIcon :src="catalog.logoFor(entry.app)" :url="entry.app.url" draggable="false" />
      <span class="truncate w-full">{{ entry.app.name }}</span>
    </button>
  </DefineEntry>

  <motion.section
    ref="section"
    class="library absolute inset-0 overflow-y-auto overflow-x-hidden touch-pan-y" :class="{ tactile: app.showAnimations }" layout-scroll
    :data-no-page-swipe="card || sheet || dragging || resizing ? '' : undefined"
    @pointerdown.capture="ignoreOtherFingers" @pointermove.capture="ignoreOtherFingers" @pointerup.capture="ignoreOtherFingers" @pointercancel.capture="ignoreOtherFingers"
    @pointerdown="down" @pointermove="move" @pointerup="release" @pointercancel="release" @contextmenu.prevent
  >
    <header class="flex items-center gap-2 mx-1.5 mb-5">
      <h1 class="text-2xl font-bold mr-auto">
        {{ $t('My Apps') }}
      </h1>
      <RoundIconButton class="circle" :icon="search" :label="$t('Search')" @click="browse('search')" />
      <RoundIconButton class="circle" :icon="heartOutline" :label="$t('Saved')" @click="browse('saved')" />
    </header>
    <button v-if="library.storageError" class="text-red py-2" @click="library.retryStorage()">
      {{ $t('Could not sync My Apps on this device. Try again') }}
    </button>
    <div v-if="library.ready" ref="gridElement" class="pages">
      <motion.div class="flex h-full gap-[32px]" :style="{ x: offset }">
        <div v-for="(page, pageIndex) in library.pages" :key="pageIndex" class="shortcuts">
          <motion.div
            v-for="entry in page" :key="entry.id" :data-entry="entry.id"
            class="entry" :class="{ lifted: selected === entry.id && !dragging, spot: dragging?.id === entry.id, app: isIcon(entry) }"
            :style="{ gridColumn: `${entry.column + 1} / span ${entry.columns}`, gridRow: `${entry.row + 1} / span ${entry.rows}`, ...(resizing?.id === entry.id && { left: `${resizeShift.x}px`, top: `${resizeShift.y}px` }) }"
            :data-no-page-swipe="selected === entry.id ? '' : undefined"
            :layout="app.showAnimations && dragging?.id !== entry.id ? (isIcon(entry) || selected === entry.id ? 'position' : true) : false"
            :layout-dependency="[entry.column, entry.row, entry.columns, entry.rows, ...(resizing?.id === entry.id ? [resizeShift.x, resizeShift.y] : [0, 0])].join()"
            :initial="false"
            :animate="arriving.has(entry.id) ? { scale: 0.4, opacity: 0 } : { scale: 1, opacity: 1 }"
            :transition="arriving.has(entry.id) ? entryTransition : landTransition"
            @pointerdown="press($event, entry.id)"
          >
            <div class="tile" :style="selected === entry.id && selectedRect ? { width: `${selectedRect.width}px`, height: `${selectedRect.height}px` } : undefined">
              <ReuseEntry :entry="entry" />
            </div>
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

    <motion.div
      v-if="selectedEntry && !dragging" :key="selectedEntry.id" class="frame" :class="{ small: isIcon(selectedEntry), limited: resizing?.limit }"
      :style="{ x: frame.left, y: frame.top, width: frameWidth, height: frameHeight }"
      :initial="app.showAnimations ? { opacity: 0, scale: 1.04 } : false" :animate="{ opacity: 1, scale: 1 }" :transition="transition"
    >
      <button
        v-for="mark in handles" :key="mark" class="mark" :class="mark" :aria-label="$t('Resize')"
        @pointerdown.stop="startResize($event, mark)"
      >
        <svg v-if="mark.length === 2" viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-linecap="round" aria-hidden="true"><path d="M20.4 43.1A28 28 0 0 1 43.1 20.4" /></svg>
      </button>
      <motion.span
        v-if="resizing?.limit" class="limit" :class="{ above: resizing.handle.includes('s') }"
        :initial="app.showAnimations ? { opacity: 0, scale: 0.8 } : false" :animate="{ opacity: 1, scale: 1 }" :transition="transition"
      >
        {{ resizing.limit === 'full' ? $t('Page full') : $t('Max size reached') }}
      </motion.span>
    </motion.div>

    <AnimatePresence>
      <motion.div
        v-if="dragging" key="remove" class="remove-zone" :class="{ over: overRemove, stays: dragging.id === CATALOG, front: !trashing && draggedEntry && !isIcon(draggedEntry) }"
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
      :initial="{ scale: 0.95 }"
      :animate="{ scale: overRemove ? 0.9 : isIcon(draggedEntry) ? 1.06 : 1.015, opacity: overRemove && !trashing ? 0.7 : 1 }" :transition="transition"
    >
      <motion.div class="flight" :style="{ scale: flightScale, opacity: flightOpacity }">
        <ReuseEntry :entry="draggedEntry" />
      </motion.div>
    </motion.div>

    <AnimatePresence>
      <MiniAppMenu
        v-if="card && selectedEntry && cardAnchor" :key="selectedEntry.id" :anchor="cardAnchor.rect" :x="cardAnchor.rect.x + cardAnchor.rect.width / 2" :gap="cardAnchor.gap" :inset="56"
        :app="selectedEntry.app && { name: selectedEntry.app.name, url: selectedEntry.app.url, icon: catalog.logoFor(selectedEntry.app) }"
        :title="$t('Mini App Catalog')" save="remove" :details="!!selectedEntry.app"
        @details="browse('discover', selectedEntry.app)" @toggle="discard(selectedEntry.id)" @close="deselect()"
      >
        <template v-if="!selectedEntry.app" #glyph>
          <span class="glyph"><IonIcon :icon="CATALOG_ICON" /></span>
        </template>
        <template v-if="!selectedEntry.app" #actions>
          <button class="action" @click="browse()">
            <ArrowUpRightIcon class="size-[22px]" />{{ $t('Open') }}
          </button>
          <button class="action" @click="card = false; sheet = true">
            <IonIcon :icon="gridOutline" />{{ $t('Widgets') }}
          </button>
        </template>
      </MiniAppMenu>
    </AnimatePresence>

    <AnimatePresence>
      <motion.div
        v-if="toast" key="toast" class="toast" data-no-page-swipe
        :initial="app.showAnimations ? { y: 12, opacity: 0 } : false"
        :animate="{ y: 0, opacity: 1 }" :exit="app.showAnimations ? toastSwipe.exit({ y: 12, opacity: 0 }) : undefined" :transition="transition"
        drag="x" drag-snap-to-origin @drag-end="toastSwipe.endSwipe"
      >
        <MiniAppIcon v-if="toastApp" class="toast-logo" :src="catalog.logoFor(toastApp)" :url="toastApp.url" />
        <strong v-if="toast.kind === 'removed'" class="min-w-0 mr-auto truncate">{{ $t('{name} removed', { name: toast.name }) }}</strong>
        <strong v-else class="min-w-0 mr-auto truncate">{{ $t('Added to My Apps') }}</strong>
        <button class="font-bold text-sky" @click="undo">
          {{ $t('Undo') }}
        </button>
      </motion.div>
    </AnimatePresence>

    <AnimatePresence>
      <CatalogWidgetSheet v-if="sheet" key="sheet" :pick="pick" :transition="transition" @pick="pickShape" @close="sheet = false" />
    </AnimatePresence>
  </motion.section>

  <MiniAppLaunchSplash v-model="launching" />
</template>

<style scoped>
.library { background: #f8f8f9; padding: calc(var(--ion-safe-area-top, 0px) + 12px) 16px 54px; color: #1f2348; user-select: none; }
.text-red { color: #da334d; }
.jump, .glyph, .placeholder { flex: none; display: grid; place-items: center; border-radius: 50%; }
.circle { background: #1f23480f; }
.pages { height: calc(100% - 58px); }
.shortcuts { flex: none; width: 100%; display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); grid-template-rows: repeat(6,minmax(78px,1fr)); gap: 16px 10px; }
.entry { position: relative; min-width: 0; min-height: 0; touch-action: none; }
.tile { width: 100%; height: 100%; }
.tactile .tile { transition: width 0.3s cubic-bezier(0.2, 0, 0, 1), height 0.3s cubic-bezier(0.2, 0, 0, 1); }
.catalog { height: 100%; }
.shortcut { display: flex; flex-direction: column; align-items: center; gap: 7px; width: 100%; font-size: 12px; font-weight: 600; }
.shortcut img, .placeholder, .shortcut .glyph { width: min(58px, 16vw); aspect-ratio: 1; height: auto; border-radius: 24%; pointer-events: none; }
.shortcut img { object-fit: contain; background: white; }
.tactile :is(.catalog, .widget, .shortcut img, .shortcut .glyph) { transition: box-shadow 0.2s ease-out, scale 0.35s cubic-bezier(0.34, 1.56, 0.64, 1); }
.tactile .widget:active:not(:disabled) { transition-duration: 80ms; }
.shortcut .glyph { font-size: 26px; }
.placeholder { border: 2px dashed #1f23483d; font-size: 30px; }
.lifted { z-index: 1; }
.lifted button:active:not(:disabled) { scale: none; }
.lifted :is(.catalog, .widget), .lifted .widget:active:not(:disabled) { scale: v-bind(selectedScale); }
.lifted .shortcut :is(img, .glyph) { scale: 0.86; }
.lifted .shortcut :is(img, .glyph), .ghost .shortcut :is(img, .glyph) { box-shadow: 0 12px 24px #1f234838, 0 3px 8px #1f23481f; }
.lifted :is(.catalog, .widget), .ghost :is(.catalog, .widget) { box-shadow: 0 16px 36px #1f234829, 0 3px 10px #1f23481a; }
.spot > * { visibility: hidden; }
.spot::after { content: ''; position: absolute; inset: 0; border: 2px dashed #0582ca80; border-radius: 24px; background: #0582ca0d; }
.spot.app::after { inset: 0 auto auto 50%; width: min(58px, 16vw); aspect-ratio: 1; translate: -50% 0; border-radius: 24%; }
.frame { position: absolute; z-index: 10; top: 0; left: 0; pointer-events: none; border: 1.5px solid #0582ca73; border-radius: 28.75px; }
.frame.small { border-radius: 17.5px; }
.tactile :is(.frame, .mark, .mark svg) { transition: border-radius 0.3s ease-out, scale 0.3s ease-out, stroke-width 0.3s ease-out, border-color 0.15s ease-out, color 0.15s ease-out; }
.mark { position: absolute; width: 40px; height: 40px; margin: -20px; display: grid; place-items: center; touch-action: none; pointer-events: auto; color: #0582ca; }
.mark.n, .mark.s { left: 50%; }
.mark.e, .mark.w { top: 50%; }
.mark:is(.nw, .n, .ne) { top: -0.75px; }
.mark:is(.sw, .s, .se) { top: calc(100% + 0.75px); }
.mark:is(.nw, .w, .sw) { left: -0.75px; }
.mark:is(.ne, .e, .se) { left: calc(100% + 0.75px); }
.mark:is(.e, .se, .s) { color: #2858dc; }
.mark svg { width: 40px; height: 40px; overflow: visible; stroke-width: 3.5; }
.mark.ne svg { rotate: 90deg; }
.mark.se svg { rotate: 180deg; }
.mark.sw svg { rotate: 270deg; }
.small .mark svg { scale: 0.6; stroke-width: 5.5; }
.mark:is(.n, .e, .s, .w)::after { content: ''; width: 26px; height: 3.5px; border-radius: 2px; background: currentColor; }
.mark:is(.e, .w)::after { rotate: 90deg; }
.small .mark::after { content: none; }
.frame.limited { border-color: #da334d; }
.frame.limited .mark { color: #da334d; }
.limit { position: absolute; left: 50%; bottom: -14px; translate: -50% 0; padding: 4px 10px; border-radius: 999px; background: #da334d; color: white; font-size: 12px; font-weight: bold; white-space: nowrap; }
.limit.above { top: -14px; bottom: auto; }
.catalog, .widget, .toast { background: white; border-radius: 24px; box-shadow: 0 3px 13px #1f234813, 0 1px 3px #1f23480d; padding: 14px; }
.catalog, .widget { display: flex; flex-direction: column; gap: 10px; overflow: hidden; }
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
.narrow .glyph, .card .glyph { width: 40px; height: 40px; font-size: 16px; }
.narrow .tile-title { gap: 7px; font-size: 15px; }
.narrow .jump { padding: 7px; font-size: 8px; }
.compact .glyph { width: 34px; height: 34px; }
:is(.catalog, .widget).compact { padding: 10px 12px; }
.promo { background: linear-gradient(120deg,#1f2348,#0582ca); position: relative; border-radius: 16px; flex: 1; min-height: 72px; overflow: hidden; container-type: size; }
.promo.loading { background: none; }
.shade { position: absolute; inset: 0; background: linear-gradient(60deg,#131a3bea, #131a3b22); }
.promo-name { position: absolute; bottom: 10px; left: 12px; right: 88px; color: white; font-size: 20px; }
.promo-name small { color: white; background: #0582ca; width: fit-content; padding: 2px 6px; text-transform: uppercase; border-radius: 9px; font-weight: bold; font-size: 9px; }
.narrow .promo-name { font-size: 16px; right: 42px; }
.dots, .add { position: absolute; right: 12px; display: flex; align-items: center; }
.dots { top: 0; height: 30px; gap: 4px; contain: layout; }
.tactile .dots span { transition: width 0.22s ease-out, background-color 0.22s ease-out; }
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
:is(.showcase, .tall, .poster, .expanded).catalog { padding: 12px; }
:is(.showcase, .poster, .expanded) .glyph { width: 46px; height: 46px; }
:is(.strip, .panel, .board) .glyph { width: 40px; height: 40px; font-size: 16px; }
.category-icon.pay { background: linear-gradient(140deg, #0582ca, #2858dc); }
.category-icon.save { background: #21bca5; }
.category-icon.earn { background: #e9b213; }
.category-icon.other { background: #1f234814; color: #1f234899; }
.count { color: #1f234880; font-size: 13px; font-weight: 500; font-variant-numeric: tabular-nums; }
.tagline { display: none; margin-top: 2px; font-size: 13px; font-weight: 500; color: #ffffffcc; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
@container (min-height: 88px) { .tagline { display: block; } }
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
.remove-zone.front { z-index: 31; }
.ghost { position: absolute; z-index: 30; top: 0; left: 0; pointer-events: none; }
.toast { position: absolute; z-index: 20; bottom: 44px; left: 16px; right: 16px; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 15px 16px 15px 12px; border-radius: 20px; box-shadow: 0 12px 32px #1f23481c, 0 2px 6px #1f23480d; }
.toast strong { font-size: 16px; }
.toast button { font-size: 15px; }
.toast-logo { flex: none; width: 32px; height: 32px; border-radius: 8px; object-fit: contain; background: white; box-shadow: 0 1px 4px #1f23481f; }
</style>

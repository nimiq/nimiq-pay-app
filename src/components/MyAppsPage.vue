<script setup lang="ts">
import type { TileDrag, TileResize } from '@/composables/useMyAppsGesture'
import type { WidgetDefinition, WidgetShape } from '@/lib/mini-app-widgets'
import type { GridItem, ResizeResult, Shape } from '@/lib/my-apps-grid'
import type { Box as ScreenBox } from '@/lib/my-apps-hold'
import type { MyAppsDrag, MyAppsGrab } from '@/lib/my-apps-pager'
import type { Tile, WidgetRef } from '@/lib/my-apps-reconcile'
import type { WidgetView } from '@/stores/mini-app-widgets'
import type { MiniAppMenuContext } from '@/stores/mini-apps'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { IonIcon } from '@ionic/vue'
import { createReusableTemplate, useDocumentVisibility, useEventListener, useResizeObserver, useStorageAsync, useTimeoutFn } from '@vueuse/core'
import { search } from 'ionicons/icons'
import { AnimatePresence, motion, useReducedMotion } from 'motion-v'
import { storeToRefs } from 'pinia'
import { computed, inject, nextTick, onScopeDispose, reactive, ref, shallowReactive, shallowRef, useTemplateRef, watch } from 'vue'
import HorizontalEllipsisIcon from '@/components/icons/horizontal-ellipsis.vue'
import MiniAppActionsSheet from '@/components/MiniAppActionsSheet.vue'
import MiniAppWidget from '@/components/MiniAppWidget.vue'
import MyAppsAddTile from '@/components/MyAppsAddTile.vue'
import MyAppsAppTile from '@/components/MyAppsAppTile.vue'
import MyAppsCatalogTile from '@/components/MyAppsCatalogTile.vue'
import MyAppsDropSpot from '@/components/MyAppsDropSpot.vue'
import MyAppsHoldCard from '@/components/MyAppsHoldCard.vue'
import MyAppsHoldFrame from '@/components/MyAppsHoldFrame.vue'
import MyAppsRemoveTarget from '@/components/MyAppsRemoveTarget.vue'
import MyAppsWhatsNewSheet from '@/components/MyAppsWhatsNewSheet.vue'
import MyAppsWidgetsSheet from '@/components/MyAppsWidgetsSheet.vue'
import { useDevice } from '@/composables/useDevice'
import { Modal, useModal } from '@/composables/useModal'
import { useMyAppsGesture } from '@/composables/useMyAppsGesture'
import { useToast } from '@/composables/useToast'
import { i18n } from '@/i18n/i18n-setup'
import { isMiniAppActive } from '@/lib/mini-app-active'
import { requestUserConfirmation } from '@/lib/mini-app-confirmation'
import { launchMiniApp } from '@/lib/mini-app-launcher'
import { shareMiniApp } from '@/lib/mini-app-share'
import { refusalText, shapeLabel, shapeOf, shapeSize, widgetKey } from '@/lib/mini-app-widgets'
import { isWindowFullHeight } from '@/lib/my-apps-full-height'
import { dragCell, GRID_COLS, resizeFit, resizeWant, rowsForHeight, sizeOut, spotAfterLast, TILE_INSET_PX } from '@/lib/my-apps-grid'
import { edgeFlipPage, MY_APPS_TOAST, MY_APPS_TOAST_ANCHOR, MY_APPS_TOAST_MS, myAppsGrabKey, myAppsPagerPageKey, WIDGETS_SHEET_TOAST_ANCHOR } from '@/lib/my-apps-pager'
import { CATALOG_SHAPES, ICON, tileIdForWidget, tileWithWidget, widgetOf } from '@/lib/my-apps-reconcile'
import { safeHostname, safeOrigin } from '@/lib/url-safety'
import { kvPreferences, useApp } from '@/stores/app'
import { useLocks } from '@/stores/locks'
import { useMiniAppWidgets } from '@/stores/mini-app-widgets'
import { stripTrailingSlash, useMiniApps } from '@/stores/mini-apps'
import { useMyApps } from '@/stores/my-apps'

const { index } = defineProps<{
  index: number
}>()

type Box = Shape & { r: number, c: number }
type DrawnTile = { id: string, p: number, box: Box } & (
  | { kind: 'catalog' }
  | { kind: 'app', appUrl: string, name: string }
  | { kind: 'widget', view: WidgetView, shape: WidgetShape }
)

const FRAME_PX = 5
const LIFT = { icon: 1.06, card: 1.015 }
const DRAG_SCALE = 1.06
const LANDING_S = { cell: 0.3, remove: 0.16 }
const RESIZE_FRAME_MIN_PX = 76
const PULSE = { animate: { scale: [1, 1.09, 1] }, transition: { duration: 0.8, repeat: 1, ease: 'easeInOut' as const }, delayMs: 800, ms: 1700 }
const GROW_TOAST_MS = 340 + 720
const TIP_DELAY_MS = 700
const TIP_MS = 7000
const WHATS_NEW_TOAST_MS = 6000
const TRY_IT_APPS = 6
const TRY_IT_WAIT_MS = 4000

const myApps = useMyApps()
const widgets = useMiniAppWidgets()
const { showModal } = useModal()
const { setToast, clearToast, toast } = useToast()
const { showAnimations } = storeToRefs(useApp())
const reducedMotion = useReducedMotion()

const { isWeb } = useDevice()
const grid = ref<HTMLElement>()
const gridSize = shallowRef<{ width: number, height: number }>()
let windowHeightOutsideMiniApp: number | undefined
function measure({ width, height }: { width: number, height: number }) {
  // A phone turns sideways while a Mini App unlocks the orientation, and Android 16 ignores the lock on large screens: rows measured sideways would reflow the layout for good.
  // So would rows measured while a Mini App is open or an input has focus: full screen hides the system bars, and a keyboard's bar shrinks the window.
  const sideways = !isWeb && window.innerWidth > window.innerHeight
  if (!width || !height || (!sideways && !isWindowFullHeight()))
    return
  gridSize.value = { width, height }
  if (!isMiniAppActive.value)
    windowHeightOutsideMiniApp = window.innerHeight
  const active = document.activeElement as HTMLElement | null
  const inputFocused = !!active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)
  if (!sideways && !isMiniAppActive.value && !inputFocused)
    myApps.setRows(rowsForHeight(height))
}
useResizeObserver(grid, ([entry]) => measure(entry!.contentRect))
useEventListener(window, 'resize', () => grid.value && measure(grid.value.getBoundingClientRect()))
const rowPitch = computed(() => (gridSize.value?.height ?? 0) / myApps.rows)
const column = computed(() => (gridSize.value?.width ?? 0) / GRID_COLS)

function cellStyle({ r, c, w, h }: Box) {
  return {
    left: `${c * column.value + TILE_INSET_PX}px`,
    top: `${r * rowPitch.value + TILE_INSET_PX}px`,
    width: `${w * column.value - 2 * TILE_INSET_PX}px`,
    height: `${h * rowPitch.value - 2 * TILE_INSET_PX}px`,
  }
}

const boxKey = ({ r, c, w, h }: Box) => `${r} ${c} ${w} ${h}`
const placeKey = (kind: DrawnTile['kind'], p: number, box: Box) => `${kind} ${p} ${boxKey(box)}`

const viewsByKey = computed(() => new Map(widgets.views.map(view => [view.key, view])))
const tileViews = computed<DrawnTile[]>(() => myApps.tiles.flatMap((tile): DrawnTile[] => {
  if (tile.kind === 'catalog')
    return [{ id: tile.id, p: tile.p, box: tile, kind: 'catalog' }]
  const view = tile.widget && viewsByKey.value.get(widgetKey(tile.widget.scope, tile.widget.widgetId))
  const shape = shapeOf(tile)
  if (view && shape)
    return [{ id: tile.id, p: tile.p, box: tile, kind: 'widget', view, shape }]
  if (tile.kind === 'widget')
    return []
  return [{ id: tile.id, p: tile.p, box: { r: tile.r, c: tile.c, ...ICON }, kind: 'app', appUrl: tile.appUrl, name: tile.name }]
}).sort((a, b) => a.p - b.p || a.box.r - b.box.r || a.box.c - b.box.c))

const grab = inject(myAppsGrabKey, shallowReactive<MyAppsGrab>({}))
const pagerPage = inject(myAppsPagerPageKey, ref(0))
const { isMyAppsVisible } = storeToRefs(useLocks())
const documentVisibility = useDocumentVisibility()
const isShown = computed(() => isMyAppsVisible.value && pagerPage.value === index + 1 && documentVisibility.value === 'visible')
// Android gives the system bars back some time after a full-screen Mini App closes, so the window can still be taller when the page shows.
watch(isShown, shown => shown && myApps.measuredRows === undefined && window.innerHeight === windowHeightOutsideMiniApp && grid.value && measure(grid.value.getBoundingClientRect()))
myApps.startTicking(isShown, computed(() => tileViews.value.some(tile => tile.p === index && tile.kind === 'widget')))

const pulsedId = ref<string>()
let pulseWaitingId: string | undefined
const { start: endPulseLater } = useTimeoutFn(() => {
  pulsedId.value = undefined
}, PULSE.ms, { immediate: false })
const { start: pulseLater, stop: dropPulse } = useTimeoutFn(() => {
  pulsedId.value = pulseWaitingId
  pulseWaitingId = undefined
  endPulseLater()
}, PULSE.delayMs, { immediate: false })
watch([() => myApps.shown, isShown], ([tile, visible], [, wasVisible]) => {
  if (!visible) {
    dropPulse()
  }
  else if (tile?.page === index) {
    myApps.shownTileId = undefined
    if (showAnimations.value && !reducedMotion.value) {
      pulseWaitingId = tile.tileId
      pulseLater()
    }
  }
  else if (!wasVisible && pulseWaitingId) {
    pulseLater()
  }
}, { immediate: true })

function launch(url: string, title: string, icon: string, site: string, analyticsName: string) {
  const app = useApp()
  void launchMiniApp({ url, title, source: 'my_apps', icon, language: app.language, userFiat: app.selectedFiat, analyticsUrl: `${safeOrigin(site)}/`, analyticsName })
}

function launchApp(appUrl: string, name: string) {
  const listed = useMiniApps().popularDApps.find(dapp => stripTrailingSlash(dapp.url) === stripTrailingSlash(appUrl))
  launch(appUrl, name, myApps.iconFor(appUrl), appUrl, listed?.name ?? safeHostname(appUrl))
}

function openCatalog(source: 'my_apps_catalog' | 'my_apps_add') {
  showModal(Modal.MiniApps, { analytics: { featureName: 'mini_apps', source } })
}

const menuView = ref<WidgetView>()
const menuApp = ref<{ name: string, url: string }>()
const menuOpen = ref(false)
const menuContext = computed<MiniAppMenuContext | null>(() => {
  const view = menuView.value
  if (view) {
    return {
      app: { name: view.appName, url: view.scope, icon: view.appIcon },
      address: view.appAddress,
      shareable: view.url !== undefined,
      reportUrl: useMiniApps().getMiniAppReportUrl(view.scope),
      removable: false,
      widget: { name: view.widgetName },
      newName: view.pendingAppName,
      sharesAddresses: view.sharesAddresses,
      newPermissions: view.pendingPermissions,
      stoppedPermissions: view.stoppedPermissions,
    }
  }
  const app = menuApp.value
  return app ? { app: { ...app, icon: myApps.iconFor(app.url) }, reportUrl: useMiniApps().getMiniAppReportUrl(app.url), removable: false } : null
})

function openMenu(tile: DrawnTile) {
  if (tile.kind === 'catalog')
    return openCatalog('my_apps_catalog')
  menuView.value = tile.kind === 'widget' ? tile.view : undefined
  menuApp.value = tile.kind === 'app' ? { name: tile.name, url: tile.appUrl } : undefined
  menuOpen.value = true
}

async function allowPermissions(view: WidgetView) {
  const permissions = widgets.askablePermissions(view.scope, view.widgetId)
  if (!permissions.length)
    return
  if (await requestUserConfirmation({ type: 'widgetPermissions', url: view.scope, widgetName: widgets.widgetName(view.scope, view.widgetId) }))
    widgets.grantPermissions(view.scope, view.widgetId, permissions)
}

const isIcon = (tile: DrawnTile) => tile.box.w === 1 && tile.box.h === 1 && tile.kind !== 'widget'

function moreLabel(tile: DrawnTile) {
  if (tile.kind === 'widget' && tile.view.widgetName)
    return i18n.t('More actions for {widget} ({app})', { widget: tile.view.widgetName, app: tile.view.appName })
  const name = tile.kind === 'catalog' ? i18n.t('Mini App Catalog') : tile.kind === 'widget' ? tile.view.appName : tile.name
  return i18n.t('More actions for {name}', { name })
}

const section = useTemplateRef<HTMLElement>('section')
const header = useTemplateRef<HTMLElement>('header')
const placed = shallowRef<{ anchor: ScreenBox, bounds: ScreenBox, gridLeft: number }>()
const cardHidden = ref(false)
const discoveredScopes = reactive(new Map<string, string>())
const sheetId = ref<string>()
const sheetOpen = ref(false)
let addedTileId: string | undefined
const sheetTile = shallowRef<Tile>()
const growing = ref(false)
const grownId = ref<string>()

const [DefineTile, ReuseTile] = createReusableTemplate<{ tile: DrawnTile, lifted: boolean, bare?: boolean, live?: boolean }>()
const { heldId, drag, resize, pressing, hold, release } = useMyAppsGesture(grid, { onTap, onHold, onDrop, onEdge, onResize })
const heldTile = computed(() => heldId.value === undefined ? undefined : myApps.tiles.find(tile => tile.id === heldId.value))
const heldDrawn = computed(() => tileViews.value.find(tile => tile.id === heldId.value))
const heldGap = computed(() => {
  const box = heldDrawn.value?.box
  const at = placed.value
  if (!box || !at)
    return undefined
  const left = at.gridLeft + box.c * column.value + TILE_INSET_PX
  return { left: left - at.bounds.left, right: at.bounds.right - left - box.w * column.value + 2 * TILE_INSET_PX }
})
const dragId = computed(() => drag.value?.id)
const draggedTile = computed(() => tileViews.value.find(tile => tile.id === dragId.value))
const resizeId = computed(() => resize.value?.id)
const busyId = computed(() => heldId.value ?? dragId.value)
const catalogFeatured = ref<string>()
const catalogTurns = computed(() => isShown.value && busyId.value === undefined && !grab.drag)
const isTipRead = ref(false)
const isTipSeen = useStorageAsync('myAppsTipSeen', false, kvPreferences(), { writeDefaults: false, onReady: () => isTipRead.value = true })
const usedBefore = ref<boolean>()
if (index === 0) {
  const preferences = kvPreferences()
  Promise.all([preferences.getItem('myAppsUsedWithoutWidgets'), Promise.resolve(preferences.getItem('myAppsVisited')).catch(() => undefined)])
    .then(async ([stored, visited]) => {
      if (stored === null && visited === undefined)
        return
      usedBefore.value = (stored ?? visited) === 'true'
      if (stored === null)
        await preferences.setItem('myAppsUsedWithoutWidgets', String(usedBefore.value))
    })
    .catch(() => usedBefore.value ??= false)
}
watch(() => index === 0 && isShown.value && usedBefore.value === false && !widgets.active, (shownWithoutWidgets) => {
  if (!shownWithoutWidgets)
    return
  usedBefore.value = true
  Promise.resolve(kvPreferences().setItem('myAppsUsedWithoutWidgets', 'true')).catch(() => {})
})
const whatsNewOpen = ref(false)
const lookup = shallowRef<symbol>()
const pulsedWidgetsId = ref<string>()
const storedFactsRead = computed(() => isTipRead.value && usedBefore.value !== undefined)
const nothingElseGoingOn = computed(() => grab.owner === undefined && !pressing.value && resizeId.value === undefined && !sheetOpen.value && !menuOpen.value)
const tipDue = computed(() => index === 0 && isShown.value && storedFactsRead.value && !isTipSeen.value && widgets.active && nothingElseGoingOn.value && !toast.value)
const { start: showTipLater, stop: cancelTip } = useTimeoutFn(() => {
  if (usedBefore.value) {
    whatsNewOpen.value = true
    return
  }
  isTipSeen.value = true
  hint(i18n.t('Press and hold an app'), i18n.t('Tap Widgets for a live widget, or drag a corner'), TIP_MS)
}, TIP_DELAY_MS, { immediate: false })
watch(tipDue, due => due ? showTipLater() : cancelTip(), { immediate: true })
watch(() => isMyAppsVisible.value && pagerPage.value === index + 1 && widgets.active, (stays) => {
  if (stays)
    return
  whatsNewOpen.value = false
  lookup.value = undefined
})
watch(() => heldTile.value && placed.value && !cardHidden.value ? heldTile.value.id : undefined, id => id !== pulsedWidgetsId.value && (pulsedWidgetsId.value = undefined))
onScopeDispose(() => lookup.value = undefined)

function hint(message: string, subtitle: string, duration: number, type?: 'warning') {
  void setToast({ message, subtitle, duration, type, ...MY_APPS_TOAST, action: { label: i18n.t('Got it'), run: () => {} } })
}

function remindLater() {
  isTipSeen.value = true
  whatsNewOpen.value = false
  hint(i18n.t('Any time: press and hold an app'), i18n.t('Then tap Widgets, or drag a corner'), WHATS_NEW_TOAST_MS)
}

async function tryWidgets() {
  const tap = Symbol('Try it')
  lookup.value = tap
  const icons = myApps.appTiles.filter(tile => tile.p === index && !tile.widget).slice(0, TRY_IT_APPS)
  const scopes: Array<string | null | undefined> = icons.map(() => undefined)
  const picked = await new Promise<number>((resolve) => {
    const timer = setTimeout(() => resolve(scopes.findIndex(scope => !!scope)), TRY_IT_WAIT_MS)
    const settle = () => {
      const first = scopes.findIndex(scope => scope !== null)
      if (first === -1 || scopes[first] !== undefined) {
        clearTimeout(timer)
        resolve(first)
      }
    }
    icons.forEach((tile, i) => {
      void widgets.discover(tile.appUrl)
        .then(found => found.ok && widgets.widgetFiles.get(found.value.scope)?.widgets.length ? found.value.scope : null, () => null)
        .then((scope) => {
          scopes[i] = scope
          settle()
        })
    })
    settle()
  })
  if (lookup.value !== tap)
    return
  lookup.value = undefined
  whatsNewOpen.value = false
  isTipSeen.value = true
  const tile = icons[picked]
  const scope = scopes[picked]
  if (!tile || !scope) {
    hint(i18n.t('No widgets found yet'), i18n.t('Press and hold an app any time to check'), WHATS_NEW_TOAST_MS, 'warning')
    return
  }
  discoveredScopes.set(tile.appUrl, scope)
  pulsedWidgetsId.value = tile.id
  hold(tile.id)
}

const heldScope = computed(() => {
  const tile = heldTile.value
  return !tile || tile.kind === 'catalog' ? undefined : tile.widget?.scope ?? discoveredScopes.get(tile.appUrl)
})
const heldFile = computed(() => heldScope.value === undefined || widgets.isBlocked(heldScope.value) ? undefined : widgets.widgetFiles.get(heldScope.value))
const growsInto = computed(() => {
  const tile = heldTile.value
  const scope = heldScope.value
  const definition = heldFile.value?.widgets[0]
  if (tile?.kind !== 'app' || tile.widget || scope === undefined || !definition || !widgets.active)
    return undefined
  return tileWithWidget(myApps.tiles, { scope, widgetId: definition.id }) ? undefined : { scope, definition }
})
const iconHasHandles = computed(() => heldTile.value?.kind === 'catalog' || !!growsInto.value)
const heldShapes = computed<Shape[]>(() => {
  const tile = heldTile.value
  const drawn = heldDrawn.value
  if (!tile || !drawn)
    return []
  if (tile.kind === 'catalog')
    return CATALOG_SHAPES
  if (drawn.kind === 'widget')
    return [...(tile.kind === 'app' ? [ICON] : []), ...drawn.view.sizes.map(shapeSize)]
  return growsInto.value ? [ICON, ...growsInto.value.definition.sizes.map(shapeSize)] : []
})

function resizeOf({ id, handle, dx, dy }: TileResize) {
  const tile = myApps.tiles.find(it => it.id === id)
  const shapes = heldShapes.value
  if (!tile || id !== heldId.value || !shapes.length || !column.value || !rowPitch.value)
    return undefined
  const fx = (handle.includes('l') ? tile.c : tile.c + tile.w) + dx / column.value
  const fy = (handle.includes('t') ? tile.r : tile.r + tile.h) + dy / rowPitch.value
  const request = resizeWant(tile, handle, { fx, fy }, myApps.rows)
  const fit = resizeFit(myApps.tiles, id, request, shape => shapes.some(it => it.w === shape.w && it.h === shape.h), myApps.rows, widgets.active)
  const asIcon = tile.kind === 'app' && tile.widget && fit.item.w < 2 ? sizeOut(myApps.tiles, id, ICON, myApps.rows, widgets.active) : null
  if (tile.kind === 'app' && !tile.widget && fit.item.w > 1 && !sizeOut(myApps.tiles, id, { w: fit.item.w, h: fit.item.h }, myApps.rows, widgets.active))
    return { frame: request.frame, fit: { ...fit, items: myApps.tiles, item: tile } }
  return { frame: request.frame, fit: asIcon ? { ...fit, items: asIcon, item: asIcon.find(it => it.id === id)! } : fit }
}

const resizeNow = computed(() => resize.value && resizeOf(resize.value))
const resized = computed<ResizeResult | undefined>((before) => {
  const fit = resizeNow.value?.fit
  return fit && before && JSON.stringify(fit) === JSON.stringify(before) ? before : fit
})
const resizeFrame = computed(() => {
  const frame = resizeNow.value?.frame
  const fit = resized.value
  if (!frame || !fit)
    return undefined
  const shape = shapeLabel(fit.item)
  return {
    style: {
      left: `${frame.c * column.value}px`,
      top: `${frame.r * rowPitch.value}px`,
      width: `${Math.max(RESIZE_FRAME_MIN_PX, frame.w * column.value)}px`,
      height: `${Math.max(RESIZE_FRAME_MIN_PX, frame.h * rowPitch.value)}px`,
    },
    label: fit.pageFull ? i18n.t('{shape} · Page full', { shape }) /* A tile's shape while it is resized in My Apps, when the page has no room for a bigger one, e.g. "2 × 2 · Page full" */ : shape,
  }
})
const growView = computed(() => growsInto.value && widgets.previewView(growsInto.value.scope, growsInto.value.definition))
const resizePreview = computed<DrawnTile | undefined>(() => {
  const item = resized.value?.item
  const tile = heldTile.value
  const drawn = heldDrawn.value
  if (!item || !tile || !drawn)
    return undefined
  const box = { r: item.r, c: item.c, w: item.w, h: item.h }
  const shape = shapeOf(box)
  if (drawn.kind === 'catalog')
    return { ...drawn, box }
  if (!shape)
    return tile.kind === 'app' ? { id: tile.id, p: tile.p, box, kind: 'app', appUrl: tile.appUrl, name: tile.name } : undefined
  if (drawn.kind === 'widget')
    return { ...drawn, box, shape }
  return growView.value && { id: tile.id, p: tile.p, box, kind: 'widget', view: growView.value, shape }
})

const drawnTiles = computed<DrawnTile[]>(() => {
  const moving = grab.drag
  const placed = new Map((moving?.drop?.items ?? resized.value?.items)?.map(item => [item.id, item]))
  return tileViews.value.flatMap((tile) => {
    const at = tile.id === resizeId.value ? undefined : placed.get(tile.id)
    const page = tile.id === moving?.id ? tile.p : at?.p ?? tile.p
    if (page !== index)
      return []
    return at?.p === index ? [{ ...tile, box: { ...tile.box, r: at.r, c: at.c } }] : [tile]
  })
})
const addSpot = computed(() => index === myApps.pages - 1 && !grab.drag && !resize.value ? spotAfterLast(myApps.tiles, index, ICON, myApps.rows, widgets.active) : null)

function onTap(id: string) {
  if (id === 'add')
    return openCatalog('my_apps_add')
  const tile = drawnTiles.value.find(drawn => drawn.id === id)
  if (tile?.kind === 'app')
    launchApp(tile.appUrl, tile.name)
}

function onHold(id: string) {
  placed.value = undefined
  cardHidden.value = false
  const cell = Array.from(grid.value?.querySelectorAll<HTMLElement>('[data-tile]') ?? []).find(el => el.dataset.tile === id)
  const drawn = drawnTiles.value.find(tile => tile.id === id)
  if (!cell || !drawn || !grid.value || !section.value || !header.value)
    return
  const rect = cell.getBoundingClientRect()
  const outset = isIcon(drawn) ? 0 : FRAME_PX
  const page = section.value.getBoundingClientRect()
  placed.value = {
    anchor: { top: rect.top - outset, bottom: rect.bottom + outset, left: rect.left - outset, right: rect.right + outset },
    bounds: { top: header.value.getBoundingClientRect().top, bottom: page.bottom, left: page.left, right: page.right },
    gridLeft: grid.value.getBoundingClientRect().left,
  }
  const tile = heldTile.value
  if (tile?.kind === 'app' && tile.widget)
    discoveredScopes.set(tile.appUrl, tile.widget.scope)
  if (tile && tile.kind !== 'catalog' && widgets.active && !heldFile.value) {
    const appUrl = tile.appUrl
    void widgets.discover(tile.widget?.scope ?? appUrl).then((found) => {
      if (found.ok)
        discoveredScopes.set(appUrl, found.value.scope)
    })
  }
}

watch(isMyAppsVisible, (visible) => {
  if (visible)
    return
  release()
  land()
})
watch(() => pagerPage.value === index + 1, shown => !shown && !dragId.value && release())
const committing = new Set<string>()
watch([busyId, () => {
  const tile = tileViews.value.find(it => it.id === busyId.value)
  return tile && placeKey(tile.kind, tile.p, tile.box)
}], ([id, shape], [idBefore, shapeBefore]) => {
  if (id !== undefined && id === idBefore && shape !== shapeBefore && !(shape && committing.has(shape)))
    release()
})
watch(heldId, id => id !== sheetId.value && (sheetOpen.value = false))
watch(sheetOpen, open => open && (addedTileId = undefined))
watch(() => myApps.tiles.find(tile => tile.id === sheetId.value), (tile) => {
  if (tile)
    sheetTile.value = tile
  else
    sheetOpen.value = false
})

watch(busyId, (id) => {
  if (id !== undefined)
    grab.owner = index
  else if (grab.owner === index)
    grab.owner = undefined
}, { flush: 'sync' })

const newPage = ref(false)

function dropTarget({ id, dx, dy, overRemove }: TileDrag): GridItem | undefined {
  const tile = myApps.tiles.find(it => it.id === id)
  const page = pagerPage.value - 1
  if (!tile || overRemove || !column.value || !rowPitch.value || page < 0)
    return undefined
  return { id, p: page, ...dragCell(tile, { dx: dx / column.value, dy: dy / rowPitch.value }, myApps.rows), w: tile.w, h: tile.h }
}

const dropTo = computed<GridItem | undefined>((before) => {
  const to = drag.value && dropTarget(drag.value)
  return to && before && JSON.stringify(to) === JSON.stringify(before) ? before : to
})
const shownDrag = computed<MyAppsDrag | undefined>(() => {
  const id = dragId.value
  if (id === undefined)
    return undefined
  const to = dropTo.value
  return { id, drop: to && { to, items: myApps.previewMove(id, to) }, newPage: newPage.value }
})
watch(shownDrag, (shown) => {
  grab.drag = shown
}, { flush: 'sync' })

interface Landing { to: { x: number, y: number, scale: number, opacity: number }, seconds: number }
const copy = shallowRef<{ tile: DrawnTile, at: TileDrag, landing?: Landing }>()
const copyBox = computed(() => {
  const at = drag.value ?? copy.value?.at
  return at && { left: `${at.from.left + at.dx}px`, top: `${at.from.top + at.dy}px`, width: `${at.from.width}px`, height: `${at.from.height}px`, zIndex: 99990 }
})
let landingTimer: ReturnType<typeof setTimeout> | undefined

function land() {
  clearTimeout(landingTimer)
  if (!copy.value?.landing)
    return
  copy.value = undefined
  grab.landing = undefined
}

useEventListener(window, 'pointerdown', land, { capture: true })

onScopeDispose(() => {
  land()
  if (grab.owner !== index)
    return
  grab.owner = undefined
  grab.drag = undefined
})

function landingOf(at: TileDrag, lifted: DrawnTile, tile: DrawnTile | undefined): Landing | undefined {
  if (!tile)
    return at.overRemove ? { to: { x: 0, y: 0, scale: 0.4, opacity: 0 }, seconds: LANDING_S.remove } : undefined
  if (tile.kind !== lifted.kind || tile.box.w !== lifted.box.w || tile.box.h !== lifted.box.h)
    return undefined
  const x = (tile.box.c - lifted.box.c) * column.value - at.dx
  const y = (tile.box.r - lifted.box.r) * rowPitch.value - at.dy
  return { to: { x, y, scale: 1, opacity: 1 }, seconds: LANDING_S.cell }
}

const removeAt = shallowRef<{ top: number, left: number }>()
watch(drag, (now, was) => {
  if (now && !was) {
    const tile = draggedTile.value
    copy.value = tile && { tile, at: now }
    const head = header.value?.getBoundingClientRect()
    const page = section.value?.getBoundingClientRect()
    removeAt.value = head && page && { top: head.top + head.height / 2, left: page.left + page.width / 2 }
    return
  }
  if (now || !was)
    return
  newPage.value = false
  const lifted = copy.value?.tile
  copy.value = undefined
  if (!isMyAppsVisible.value || !lifted)
    return
  const tile = tileViews.value.find(it => it.id === was.id)
  if (tile)
    pagerPage.value = tile.p + 1
  const landing = showAnimations.value && !reducedMotion.value ? landingOf(was, lifted, tile) : undefined
  if (!landing)
    return
  copy.value = { tile: tile ?? lifted, at: was, landing }
  grab.landing = was.id
  landingTimer = setTimeout(land, landing.seconds * 1000)
})

function onEdge(edge: -1 | 1) {
  const id = dragId.value
  const pages = myApps.pages
  const page = id === undefined ? undefined : edgeFlipPage(pagerPage.value - 1, edge, pages, myApps.tiles.some(tile => tile.p === pages - 1 && tile.id !== id))
  if (page === undefined)
    return
  newPage.value ||= page === pages
  pagerPage.value = page + 1
}

function onDrop(dropped: TileDrag) {
  const tile = myApps.tiles.find(it => it.id === dropped.id)
  if (dropped.overRemove) {
    remove(dropped.id)
    return
  }
  const to = dropTarget(dropped)
  if (tile && to && (to.p !== tile.p || to.r !== tile.r || to.c !== tile.c) && myApps.previewMove(tile.id, to))
    myApps.moveTile(tile.id, to)
}

watch(resizeId, (id) => {
  if (id !== undefined)
    cardHidden.value = true
})
watch(() => resized.value && boxKey(resized.value.item), (key, before) => {
  const tile = myApps.tiles.find(it => it.id === resizeId.value)
  if (key !== undefined && tile && key !== (before ?? boxKey(tile)))
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => {})
})

async function onResize(at: TileResize) {
  const fit = resizeOf(at)?.fit
  const tile = heldTile.value
  const drawn = heldDrawn.value
  if (!fit || !tile || !drawn || boxKey(fit.item) === boxKey(drawn.box))
    return
  try {
    if (drawn.kind !== 'app') {
      committing.add(placeKey(tile.kind === 'app' && fit.item.w < 2 ? 'app' : drawn.kind, tile.p, fit.item))
      const token = myApps.resizeTile(tile.id, fit)
      if (token !== undefined && tile.kind === 'app')
        offerUndo(token, i18n.t('{name} is an icon again', { name: tile.name }), i18n.t('Hold it to pick a widget any time'))
      return
    }
    const grow = growsInto.value
    if (!grow || fit.item.w < 2)
      return
    const refusal = widgets.isOnHome(grow.scope, grow.definition.id) ? undefined : widgets.addRefusal(grow.scope)
    if (refusal) {
      warn(refusalText(refusal))
      return
    }
    const shape = { w: fit.item.w, h: fit.item.h }
    const grown = sizeOut(myApps.tiles, tile.id, shape, myApps.rows, widgets.active)?.find(it => it.id === tile.id)
    if (grown)
      committing.add(placeKey('widget', tile.p, grown))
    committing.add(placeKey('widget', tile.p, fit.item))
    const { done, undoToken } = await myApps.setTileShape(tile.id, { widget: { scope: grow.scope, widgetId: grow.definition.id }, shape })
    const now = myApps.tiles.find(it => it.id === tile.id)
    if (done && now && boxKey(now) !== boxKey(fit.item))
      myApps.resizeTile(tile.id, fit)
    if (undoToken !== undefined)
      myApps.flushHeld(undoToken)
  }
  finally {
    await nextTick()
    committing.clear()
  }
}

let busy = false
let growTimer: ReturnType<typeof setTimeout> | undefined
let grownToken: number | undefined
onScopeDispose(() => clearTimeout(growTimer))

function endGrow() {
  clearTimeout(growTimer)
  grownToken = undefined
  growing.value = false
  grownId.value = undefined
}
watch(() => myApps.undoToken, token => grownToken !== undefined && token !== grownToken && endGrow())

async function pickInSheet({ widget, shape, name }: { widget?: WidgetRef, shape: Shape, name: string }) {
  const tile = sheetTile.value
  if (busy || !tile || tile.id !== heldId.value)
    return
  const item = sizeOut(myApps.tiles, tile.id, shape, myApps.rows, widgets.active)?.find(it => it.id === tile.id)
  if (!item) {
    warn(i18n.t('No room for {w} × {h} on this page', { w: shape.w, h: shape.h }), i18n.t('Move or remove an app, or pick a smaller size'))
    return
  }
  const refusal = widget && !widgets.isOnHome(widget.scope, widget.widgetId) ? widgets.addRefusal(widget.scope, widgetOf(tile)) : undefined
  if (refusal) {
    warn(refusalText(refusal))
    return
  }
  const grows = showAnimations.value && !reducedMotion.value
  let grew = false
  busy = true
  endGrow()
  growing.value = grows
  committing.add(placeKey(tile.kind === 'catalog' ? 'catalog' : widget ? 'widget' : 'app', tile.p, item))
  try {
    const { done, undoToken } = await myApps.setTileShape(tile.id, { widget, shape })
    if (!done || undoToken === undefined)
      return
    const id = tile.kind === 'widget' && widget ? tileIdForWidget(widgetKey(widget.scope, widget.widgetId)) : tile.id
    sheetId.value = id
    sheetOpen.value = false
    hold(id)
    cardHidden.value = true
    const size = { w: shape.w, h: shape.h }
    let message = i18n.t('{name} is now {w} × {h}', { name: tile.kind === 'app' ? tile.name : name, ...size })
    let subtitle = i18n.t('Drag a corner to fine-tune it')
    if (tile.kind === 'catalog') {
      message = shape.w === 1 ? i18n.t('The catalog is an icon again') : i18n.t('The catalog is now {w} × {h}', size)
      subtitle = shape.w === 1 ? i18n.t('Hold it to pick a widget any time') : i18n.t('Hold it to pick another size')
    }
    else if (tile.kind === 'app' && !widget) {
      message = i18n.t('{name} is an icon again', { name: tile.name })
      subtitle = i18n.t('Hold it to pick a widget any time')
    }
    else if (tile.kind === 'app' && !tile.widget) {
      message = i18n.t('{name} is now a widget', { name: tile.name })
      subtitle = i18n.t('Drag a corner to resize it')
    }
    if (!grows) {
      offerUndo(undoToken, message, subtitle)
      return
    }
    grew = true
    grownId.value = id
    grownToken = undoToken
    growTimer = setTimeout(() => {
      endGrow()
      if (myApps.undoToken === undoToken)
        offerUndo(undoToken, message, subtitle)
    }, GROW_TOAST_MS)
  }
  finally {
    if (!grew)
      growing.value = false
    busy = false
    await nextTick()
    committing.clear()
  }
}

async function addInSheet(definition: WidgetDefinition) {
  const tile = sheetTile.value
  const scope = heldScope.value
  if (busy || !tile || tile.kind === 'catalog' || scope === undefined)
    return
  busy = true
  try {
    const { added, refusal } = await myApps.addWidgetTile(tile.appUrl, scope, definition)
    if (refusal) {
      warn(refusalText(refusal))
    }
    else if (added) {
      addedTileId = tileWithWidget(myApps.tiles, { scope, widgetId: definition.id })?.id
      release()
    }
  }
  finally {
    busy = false
  }
}

function focusMore() {
  setTimeout(() => {
    const id = addedTileId ?? heldId.value ?? sheetId.value
    const root = addedTileId ? document : grid.value
    const cell = Array.from(root?.querySelectorAll<HTMLElement>('[data-tile]') ?? []).find(el => el.dataset.tile === id)
    cell?.querySelector<HTMLElement>('[data-testid="my-apps-more"]')?.focus({ preventScroll: true })
  })
}

function share() {
  const tile = heldTile.value
  release()
  if (tile && tile.kind !== 'catalog')
    shareMiniApp({ name: tile.kind === 'app' ? tile.name : myApps.nameFor(tile.appUrl), url: tile.appUrl })
}

function showActions() {
  const drawn = heldDrawn.value
  release()
  if (drawn)
    openMenu(drawn)
}

let shownUndo: { token: number, message: string } | undefined
watch(() => myApps.canUndo, (canUndo) => {
  if (!canUndo && shownUndo)
    void clearToast(shownUndo.message)
})

let sheetWarning: string | undefined
watch(sheetOpen, (open) => {
  if (!open && sheetWarning)
    void clearToast(sheetWarning)
  sheetWarning = undefined
})

function warn(message: string, subtitle?: string) {
  if (sheetOpen.value)
    sheetWarning = message
  void setToast({ message, subtitle, type: 'warning', ...MY_APPS_TOAST, positionAnchor: sheetOpen.value ? WIDGETS_SHEET_TOAST_ANCHOR : MY_APPS_TOAST_ANCHOR })
}

function offerUndo(token: number, message: string, subtitle?: string) {
  void clearToast(message)
  shownUndo = { token, message }
  void setToast({
    message,
    subtitle,
    duration: MY_APPS_TOAST_MS,
    ...MY_APPS_TOAST,
    action: { label: i18n.t('Undo'), run: () => myApps.undo(token) },
    onDidDismiss: () => {
      if (shownUndo?.token === token)
        shownUndo = undefined
      myApps.flushHeld(token)
    },
  })
}

function remove(id: string) {
  const tile = myApps.tiles.find(it => it.id === id)
  const drawn = tileViews.value.find(it => it.id === id)
  release()
  if (!tile || tile.kind === 'catalog')
    return
  const name = tile.kind === 'app' ? tile.name : (drawn?.kind === 'widget' && drawn.view.widgetName) || myApps.nameFor(tile.appUrl)
  const token = myApps.removeTile(tile.id)
  if (token !== undefined)
    offerUndo(token, i18n.t('{name} removed', { name }), tile.kind === 'widget' ? undefined : i18n.t('You can add it again from the catalog'))
}

function onUseNewName(view: WidgetView) {
  release()
  if (view.pendingAppName)
    widgets.approveName(view.scope, view.pendingAppName)
}

function onUsePermissions(view: WidgetView) {
  release()
  void allowPermissions(view)
}
</script>

<template>
  <section ref="section" class="flex h-full flex-col bg-[var(--colors-gray)] pt-[var(--ion-safe-area-top,0px)]">
    <DefineTile v-slot="{ tile, lifted, bare, live }">
      <MyAppsCatalogTile
        v-if="tile.kind === 'catalog'"
        v-model:featured="catalogFeatured"
        :w="tile.box.w"
        :h="tile.box.h"
        :lifted="lifted"
        :live="live"
        :rotates="catalogTurns"
        data-testid="my-apps-catalog"
        @open="openCatalog('my_apps_catalog')"
      >
        <template #frame>
          <MyAppsHoldFrame v-if="!bare && heldId === tile.id" class="absolute -inset-[5px]" icon handles :screen-gap="heldGap" />
        </template>
      </MyAppsCatalogTile>
      <MiniAppWidget
        v-else-if="tile.kind === 'widget'"
        :view="tile.view"
        :shape="tile.shape"
        :row-height="rowPitch"
        :lifted="lifted"
        @open="url => launch(url, tile.view.launchTitle, tile.view.appIcon, tile.view.scope, tile.view.analyticsName)"
      />
      <MyAppsAppTile
        v-else
        :name="tile.name"
        :icon="myApps.iconFor(tile.appUrl)"
        :app-url="tile.appUrl"
        :lifted="lifted"
        data-testid="my-apps-app"
      >
        <template #frame>
          <MyAppsHoldFrame v-if="!bare && heldId === tile.id" class="absolute -inset-[5px]" icon :handles="iconHasHandles" :screen-gap="heldGap" />
        </template>
      </MyAppsAppTile>
    </DefineTile>
    <header
      ref="header"
      class="flex h-14 shrink-0 items-center justify-between pl-[17px] pr-3"
      :class="[{ 'opacity-[0.12]': grab.drag || resize }, showAnimations && 'transition-opacity duration-200 motion-reduce:transition-none']"
    >
      <h1 class="text-2xl font-bold text-space">
        {{ $t('My Apps') }}
      </h1>
      <button
        type="button"
        :aria-label="$t('Search Mini Apps')"
        class="grid size-9 place-items-center rounded-full bg-space/[0.06] text-space transition-colors active:bg-space/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky"
        @click="showModal(Modal.MiniApps, { componentProps: { focusSearch: true }, analytics: { featureName: 'mini_apps', source: 'my_apps_search' } })"
      >
        <IonIcon :icon="search" class="size-[18px]" aria-hidden="true" />
      </button>
    </header>
    <div class="min-h-0 flex-1 px-3 pb-[30px]">
      <div ref="grid" data-testid="my-apps-grid" class="relative size-full">
        <template v-if="gridSize && myApps.ready">
          <div
            v-for="tile in drawnTiles"
            :key="tile.id"
            data-testid="my-apps-tile"
            :data-tile="tile.id"
            class="absolute touch-none select-none"
            :class="[
              { 'z-10': heldId === tile.id, 'invisible': dragId === tile.id || grab.landing === tile.id },
              showAnimations && 'transition-[left,top,width,height] ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none',
              showAnimations && (growing ? 'delay-[340ms] duration-[600ms]' : 'duration-[320ms]'),
            ]"
            :style="cellStyle(resizePreview?.id === tile.id ? resizePreview.box : tile.box)"
          >
            <motion.div
              class="size-full"
              :class="{ invisible: resizePreview?.id === tile.id }"
              :initial="false"
              :animate="pulsedId === tile.id ? PULSE.animate : grownId === tile.id ? { scale: [0.72, 0.72, 1], opacity: [0, 0, 1] } : { scale: heldId === tile.id && !cardHidden ? (isIcon(tile) ? LIFT.icon : LIFT.card) : 1 }"
              :transition="pulsedId === tile.id ? PULSE.transition : grownId === tile.id ? { duration: 0.94, times: [0, 0.36, 1], ease: [0.16, 1, 0.3, 1] } : { duration: showAnimations ? 0.22 : 0, ease: [0.16, 1, 0.3, 1] }"
            >
              <ReuseTile :tile="tile" :lifted="heldId === tile.id && !cardHidden" live />
            </motion.div>
            <MyAppsHoldFrame
              v-if="heldId === tile.id && !isIcon(tile)"
              class="absolute -inset-[5px]"
              :class="{ invisible: resizePreview?.id === tile.id }"
              :icon="false"
              handles
              :screen-gap="heldGap"
            />
            <div
              v-if="resizePreview?.id === tile.id"
              data-testid="my-apps-resize-preview"
              aria-hidden="true"
              inert
              class="pointer-events-none absolute inset-0"
            >
              <ReuseTile :tile="resizePreview" :lifted="false" bare />
            </div>
            <button
              type="button"
              data-hold-ui
              data-testid="my-apps-more"
              aria-haspopup="dialog"
              :aria-expanded="heldId === tile.id && !cardHidden"
              :aria-label="moreLabel(tile)"
              class="pointer-events-none absolute top-2 right-2 grid size-7 place-items-center rounded-md bg-white text-space/60 opacity-0 focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky"
              @click="cardHidden && heldId === tile.id && release(); hold(tile.id)"
            >
              <HorizontalEllipsisIcon class="h-[5px] w-5" aria-hidden="true" />
            </button>
          </div>
          <div
            v-if="addSpot"
            data-testid="my-apps-tile"
            data-tile="add"
            data-no-hold
            class="absolute touch-none select-none"
            :style="cellStyle({ ...addSpot, ...ICON })"
          >
            <MyAppsAddTile data-testid="my-apps-add" />
          </div>
          <MyAppsDropSpot
            v-if="grab.drag?.drop?.to.p === index"
            data-testid="my-apps-drop-spot"
            :full="!grab.drag.drop.items"
            :class="showAnimations && 'transition-[left,top] duration-[180ms] ease-out motion-reduce:transition-none'"
            :style="cellStyle(grab.drag.drop.to)"
          />
          <MyAppsHoldFrame
            v-if="resizeFrame"
            class="absolute z-20"
            :style="resizeFrame.style"
            :icon="false"
            :handles="false"
            :label="resizeFrame.label"
          />
        </template>
      </div>
    </div>
    <Teleport to="body">
      <AnimatePresence>
        <MyAppsHoldCard
          v-if="heldTile && placed && !cardHidden"
          :key="heldTile.id"
          :tile="heldTile"
          :anchor="placed.anchor"
          :bounds="placed.bounds"
          :widget-file="heldFile"
          :pulse-widgets="heldTile.id === pulsedWidgetsId"
          @info="showActions"
          @share="share"
          @widgets="sheetId = heldId; cardHidden = true; sheetOpen = true"
          @remove="heldTile && remove(heldTile.id)"
          @open="release(); openCatalog('my_apps_catalog')"
          @use-new-name="onUseNewName"
          @use-permissions="onUsePermissions"
        />
      </AnimatePresence>
      <motion.div
        v-if="copy && copyBox"
        :key="copy.tile.id"
        data-testid="my-apps-drag"
        aria-hidden="true"
        inert
        class="pointer-events-none fixed"
        :style="copyBox"
        :initial="{ scale: isIcon(copy.tile) ? LIFT.icon : LIFT.card }"
        :animate="copy.landing?.to ?? { scale: DRAG_SCALE }"
        :transition="{ duration: showAnimations ? copy.landing?.seconds ?? 0.16 : 0, ease: [0.16, 1, 0.3, 1] }"
      >
        <ReuseTile :tile="draggedTile ?? copy.tile" lifted />
      </motion.div>
      <MyAppsRemoveTarget
        v-if="drag && removeAt"
        data-testid="my-apps-remove-target"
        :active="drag.overRemove"
        :catalog="draggedTile?.kind === 'catalog'"
        class="fixed -translate-x-1/2 -translate-y-1/2"
        :class="showAnimations && 'transition-[transform,background-color,color] duration-150 ease-out motion-reduce:transition-none'"
        :style="{ left: `${removeAt.left}px`, top: `${removeAt.top}px`, zIndex: 99991 }"
      />
    </Teleport>
    <MyAppsWidgetsSheet
      v-if="sheetTile"
      :tile="sheetTile"
      :open="sheetOpen"
      :scope="heldScope"
      :row-pitch="rowPitch"
      :column="column"
      @close="release"
      @closed="focusMore"
      @pick="pickInSheet"
      @add="addInSheet"
    />
    <MiniAppActionsSheet
      v-model:open="menuOpen"
      :context="menuContext"
      @use-permissions="menuView && allowPermissions(menuView)"
      @stop-sharing="menuView && widgets.revokePermissions(menuView.scope, menuView.widgetId)"
      @use-new-name="menuView?.pendingAppName && widgets.approveName(menuView.scope, menuView.pendingAppName)"
    />
    <MyAppsWhatsNewSheet v-if="index === 0" :open="whatsNewOpen" :looking="lookup !== undefined" @later="remindLater" @try="tryWidgets" />
  </section>
</template>

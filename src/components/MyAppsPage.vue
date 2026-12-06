<script setup lang="ts">
import type { WidgetShape } from '@/lib/mini-app-widgets'
import type { Shape } from '@/lib/my-apps-grid'
import type { Box as ScreenBox } from '@/lib/my-apps-hold'
import type { WidgetView } from '@/stores/mini-app-widgets'
import type { MiniAppMenuContext } from '@/stores/mini-apps'
import { IonIcon } from '@ionic/vue'
import { useDocumentVisibility, useEventListener, useResizeObserver } from '@vueuse/core'
import { search } from 'ionicons/icons'
import { AnimatePresence, motion } from 'motion-v'
import { storeToRefs } from 'pinia'
import { computed, inject, reactive, ref, shallowRef, useTemplateRef, watch } from 'vue'
import HorizontalEllipsisIcon from '@/components/icons/horizontal-ellipsis.vue'
import MiniAppActionsSheet from '@/components/MiniAppActionsSheet.vue'
import MiniAppWidget from '@/components/MiniAppWidget.vue'
import MyAppsAddTile from '@/components/MyAppsAddTile.vue'
import MyAppsAppTile from '@/components/MyAppsAppTile.vue'
import MyAppsCatalogTile from '@/components/MyAppsCatalogTile.vue'
import MyAppsHoldCard from '@/components/MyAppsHoldCard.vue'
import MyAppsHoldFrame from '@/components/MyAppsHoldFrame.vue'
import { Modal, useModal } from '@/composables/useModal'
import { useMyAppsGesture } from '@/composables/useMyAppsGesture'
import { useToast } from '@/composables/useToast'
import { i18n } from '@/i18n/i18n-setup'
import { requestUserConfirmation } from '@/lib/mini-app-confirmation'
import { launchMiniApp } from '@/lib/mini-app-launcher'
import { shareMiniApp } from '@/lib/mini-app-share'
import { shapeOf, widgetKey } from '@/lib/mini-app-widgets'
import { isWindowFullHeight } from '@/lib/my-apps-full-height'
import { GRID_COLS, rowsForHeight, spotAfterLast } from '@/lib/my-apps-grid'
import { MY_APPS_TOAST_ANCHOR, myAppsPagerPageKey } from '@/lib/my-apps-pager'
import { safeHostname, safeOrigin } from '@/lib/url-safety'
import { useApp } from '@/stores/app'
import { useLocks } from '@/stores/locks'
import { useMiniAppWidgets } from '@/stores/mini-app-widgets'
import { stripTrailingSlash, useMiniApps } from '@/stores/mini-apps'
import { useMyApps } from '@/stores/my-apps'

const { index } = defineProps<{
  index: number
}>()

type Box = Shape & { r: number, c: number }
type DrawnTile = { id: string, box: Box } & (
  | { kind: 'catalog' }
  | { kind: 'app', appUrl: string, name: string }
  | { kind: 'widget', view: WidgetView, shape: WidgetShape }
)

const TILE_INSET_PX = 5
const FRAME_PX = 5
const ICON: Shape = { w: 1, h: 1 }
const LIFT = { icon: 1.06, card: 1.015 }
const UNDO_MS = 4000

const myApps = useMyApps()
const widgets = useMiniAppWidgets()
const { showModal } = useModal()
const { setToast, clearToast } = useToast()
const { showAnimations } = storeToRefs(useApp())

const grid = ref<HTMLElement>()
const gridSize = shallowRef<{ width: number, height: number }>()
function measure({ width, height }: { width: number, height: number }) {
  if (!width || !height || !isWindowFullHeight())
    return
  gridSize.value = { width, height }
  myApps.setRows(rowsForHeight(height))
}
useResizeObserver(grid, ([entry]) => measure(entry!.contentRect))
useEventListener(window, 'resize', () => grid.value && measure(grid.value.getBoundingClientRect()))
const rowPitch = computed(() => (gridSize.value?.height ?? 0) / myApps.rows)

function cellStyle({ r, c, w, h }: Box) {
  const column = (gridSize.value?.width ?? 0) / GRID_COLS
  return {
    left: `${c * column + TILE_INSET_PX}px`,
    top: `${r * rowPitch.value + TILE_INSET_PX}px`,
    width: `${w * column - 2 * TILE_INSET_PX}px`,
    height: `${h * rowPitch.value - 2 * TILE_INSET_PX}px`,
  }
}

const viewsByKey = computed(() => new Map(widgets.views.map(view => [view.key, view])))
const drawnTiles = computed<DrawnTile[]>(() => myApps.tiles.filter(tile => tile.p === index).flatMap((tile): DrawnTile[] => {
  if (tile.kind === 'catalog')
    return [{ id: tile.id, box: tile, kind: 'catalog' }]
  const view = tile.widget && viewsByKey.value.get(widgetKey(tile.widget.scope, tile.widget.widgetId))
  const shape = shapeOf(tile)
  if (view && shape)
    return [{ id: tile.id, box: tile, kind: 'widget', view, shape }]
  if (tile.kind === 'widget')
    return []
  return [{ id: tile.id, box: { r: tile.r, c: tile.c, ...ICON }, kind: 'app', appUrl: tile.appUrl, name: tile.name }]
}).sort((a, b) => a.box.r - b.box.r || a.box.c - b.box.c))
const addSpot = computed(() => index === myApps.pages - 1 ? spotAfterLast(myApps.tiles, index, ICON, myApps.rows) : null)

const pagerPage = inject(myAppsPagerPageKey, ref(0))
const { isMyAppsVisible } = storeToRefs(useLocks())
const documentVisibility = useDocumentVisibility()
myApps.startTicking(
  computed(() => isMyAppsVisible.value && pagerPage.value === index + 1 && documentVisibility.value === 'visible'),
  computed(() => drawnTiles.value.some(tile => tile.kind === 'widget')),
)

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

function onTap(id: string) {
  if (id === 'add')
    return openCatalog('my_apps_add')
  const tile = drawnTiles.value.find(drawn => drawn.id === id)
  if (tile?.kind === 'catalog')
    openCatalog('my_apps_catalog')
  else if (tile?.kind === 'app')
    launchApp(tile.appUrl, tile.name)
}

const section = useTemplateRef<HTMLElement>('section')
const header = useTemplateRef<HTMLElement>('header')
const placed = shallowRef<{ anchor: ScreenBox, bounds: ScreenBox }>()
const discoveredScopes = reactive(new Map<string, string>())

const { heldId, hold, release } = useMyAppsGesture(grid, { onTap, onHold })
const heldTile = computed(() => heldId.value === undefined ? undefined : myApps.tiles.find(tile => tile.id === heldId.value))
const heldDrawn = computed(() => drawnTiles.value.find(tile => tile.id === heldId.value))
const heldFile = computed(() => {
  const tile = heldTile.value
  if (!tile || tile.kind === 'catalog')
    return undefined
  const scope = tile.widget?.scope ?? discoveredScopes.get(tile.appUrl)
  return scope === undefined ? undefined : widgets.widgetFiles.get(scope)
})
const iconHasHandles = computed(() => heldTile.value?.kind === 'catalog' || (widgets.active && !!heldFile.value?.widgets.length))

function onHold(id: string) {
  placed.value = undefined
  const cell = Array.from(grid.value?.querySelectorAll<HTMLElement>('[data-tile]') ?? []).find(el => el.dataset.tile === id)
  const drawn = drawnTiles.value.find(tile => tile.id === id)
  if (!cell || !drawn || !section.value || !header.value)
    return
  const rect = cell.getBoundingClientRect()
  const outset = isIcon(drawn) ? 0 : FRAME_PX
  const page = section.value.getBoundingClientRect()
  placed.value = {
    anchor: { top: rect.top - outset, bottom: rect.bottom + outset, left: rect.left - outset, right: rect.right + outset },
    bounds: { top: header.value.getBoundingClientRect().top, bottom: page.bottom, left: page.left, right: page.right },
  }
  const tile = heldTile.value
  if (tile && tile.kind !== 'catalog' && widgets.active && !heldFile.value) {
    const appUrl = tile.appUrl
    void widgets.discover(tile.widget?.scope ?? appUrl).then((found) => {
      if (found.ok)
        discoveredScopes.set(appUrl, found.value.scope)
    })
  }
}

watch(() => isMyAppsVisible.value && pagerPage.value === index + 1, shown => !shown && release())
watch([heldId, () => {
  const drawn = heldDrawn.value
  return drawn && `${drawn.kind} ${drawn.box.r} ${drawn.box.c} ${drawn.box.w} ${drawn.box.h}`
}], ([id, shape], [idBefore, shapeBefore]) => {
  if (id !== undefined && id === idBefore && shape !== shapeBefore)
    release()
})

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

function remove() {
  const tile = heldTile.value
  const drawn = heldDrawn.value
  release()
  if (!tile || tile.kind === 'catalog')
    return
  const name = tile.kind === 'app' ? tile.name : (drawn?.kind === 'widget' && drawn.view.widgetName) || myApps.nameFor(tile.appUrl)
  const token = myApps.removeTile(tile.id)
  if (token === undefined)
    return
  const message = i18n.t('{name} removed', { name })
  void clearToast(message)
  shownUndo = { token, message }
  void setToast({
    message,
    subtitle: tile.kind === 'widget' ? undefined : i18n.t('You can add it again from the catalog'),
    duration: UNDO_MS,
    position: 'bottom',
    positionAnchor: MY_APPS_TOAST_ANCHOR,
    action: { label: i18n.t('Undo'), run: () => myApps.undo(token) },
    onDidDismiss: () => {
      if (shownUndo?.token === token)
        shownUndo = undefined
      myApps.flushHeld(token)
    },
  })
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
    <header ref="header" class="flex h-14 shrink-0 items-center justify-between pl-[17px] pr-3">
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
      <div ref="grid" class="relative size-full">
        <template v-if="gridSize && myApps.ready">
          <div
            v-for="tile in drawnTiles"
            :key="tile.id"
            data-testid="my-apps-tile"
            :data-tile="tile.id"
            class="absolute touch-none select-none"
            :class="{ 'z-10': heldId === tile.id }"
            :style="cellStyle(tile.box)"
          >
            <motion.div
              class="size-full"
              :initial="false"
              :animate="{ scale: heldId === tile.id ? (isIcon(tile) ? LIFT.icon : LIFT.card) : 1 }"
              :transition="{ duration: showAnimations ? 0.22 : 0, ease: [0.16, 1, 0.3, 1] }"
            >
              <MyAppsCatalogTile
                v-if="tile.kind === 'catalog'"
                :w="tile.box.w"
                :h="tile.box.h"
                :lifted="heldId === tile.id"
                data-testid="my-apps-catalog"
              >
                <template #frame>
                  <MyAppsHoldFrame v-if="heldId === tile.id" class="absolute -inset-[5px]" round handles />
                </template>
              </MyAppsCatalogTile>
              <MiniAppWidget
                v-else-if="tile.kind === 'widget'"
                :view="tile.view"
                :shape="tile.shape"
                :row-height="rowPitch"
                :lifted="heldId === tile.id"
                @open="url => launch(url, tile.view.launchTitle, tile.view.appIcon, tile.view.scope, tile.view.analyticsName)"
              />
              <MyAppsAppTile
                v-else
                :name="tile.name"
                :icon="myApps.iconFor(tile.appUrl)"
                :app-url="tile.appUrl"
                :lifted="heldId === tile.id"
                data-testid="my-apps-app"
              >
                <template #frame>
                  <MyAppsHoldFrame v-if="heldId === tile.id" class="absolute -inset-[5px]" round :handles="iconHasHandles" />
                </template>
              </MyAppsAppTile>
            </motion.div>
            <MyAppsHoldFrame v-if="heldId === tile.id && !isIcon(tile)" class="absolute -inset-[5px]" :round="false" handles />
            <button
              type="button"
              data-hold-ui
              data-testid="my-apps-more"
              aria-haspopup="dialog"
              :aria-expanded="heldId === tile.id"
              :aria-label="moreLabel(tile)"
              class="pointer-events-none absolute top-2 right-2 grid size-7 place-items-center rounded-md bg-white text-space/60 opacity-0 focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky"
              @click="hold(tile.id)"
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
        </template>
      </div>
    </div>
    <Teleport to="body">
      <AnimatePresence>
        <MyAppsHoldCard
          v-if="heldTile && placed"
          :key="heldTile.id"
          :tile="heldTile"
          :anchor="placed.anchor"
          :bounds="placed.bounds"
          :widget-file="heldFile"
          @info="showActions"
          @share="share"
          @widgets="release"
          @remove="remove"
          @open="release(); openCatalog('my_apps_catalog')"
          @use-new-name="onUseNewName"
          @use-permissions="onUsePermissions"
        />
      </AnimatePresence>
    </Teleport>
    <MiniAppActionsSheet
      v-model:open="menuOpen"
      :context="menuContext"
      @use-permissions="menuView && allowPermissions(menuView)"
      @stop-sharing="menuView && widgets.revokePermissions(menuView.scope, menuView.widgetId)"
      @use-new-name="menuView?.pendingAppName && widgets.approveName(menuView.scope, menuView.pendingAppName)"
    />
  </section>
</template>

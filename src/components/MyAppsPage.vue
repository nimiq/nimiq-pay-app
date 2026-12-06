<script setup lang="ts">
import type { WidgetShape } from '@/lib/mini-app-widgets'
import type { Shape } from '@/lib/my-apps-grid'
import type { WidgetView } from '@/stores/mini-app-widgets'
import type { MiniAppMenuContext } from '@/stores/mini-apps'
import { IonIcon } from '@ionic/vue'
import { useDocumentVisibility, useEventListener, useResizeObserver } from '@vueuse/core'
import { search } from 'ionicons/icons'
import { storeToRefs } from 'pinia'
import { computed, inject, ref, shallowRef } from 'vue'
import MiniAppActionsSheet from '@/components/MiniAppActionsSheet.vue'
import MiniAppWidget from '@/components/MiniAppWidget.vue'
import MyAppsAddTile from '@/components/MyAppsAddTile.vue'
import MyAppsAppTile from '@/components/MyAppsAppTile.vue'
import MyAppsCatalogTile from '@/components/MyAppsCatalogTile.vue'
import { Modal, useModal } from '@/composables/useModal'
import { requestUserConfirmation } from '@/lib/mini-app-confirmation'
import { launchMiniApp } from '@/lib/mini-app-launcher'
import { shapeOf, widgetKey } from '@/lib/mini-app-widgets'
import { GRID_COLS, rowsForHeight, spotAfterLast } from '@/lib/my-apps-grid'
import { myAppsPagerPageKey } from '@/lib/my-apps-pager'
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
const ICON: Shape = { w: 1, h: 1 }

const myApps = useMyApps()
const widgets = useMiniAppWidgets()
const { showModal } = useModal()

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

const menuView = ref<WidgetView>()
const menuOpen = ref(false)
const menuContext = computed<MiniAppMenuContext | null>(() => {
  const view = menuView.value
  if (!view)
    return null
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
})

function openMenu(view: WidgetView) {
  menuView.value = view
  menuOpen.value = true
}

async function allowPermissions(view: WidgetView) {
  const permissions = widgets.askablePermissions(view.scope, view.widgetId)
  if (!permissions.length)
    return
  if (await requestUserConfirmation({ type: 'widgetPermissions', url: view.scope, widgetName: widgets.widgetName(view.scope, view.widgetId) }))
    widgets.grantPermissions(view.scope, view.widgetId, permissions)
}
</script>

<script lang="ts">
// The keyboard shrinks the web view, and rows measured then would reflow the layout for good. Kept across pages, so one mounted with the keyboard up knows the full height.
const fullHeight = { width: 0, height: 0 }

function isWindowFullHeight() {
  if (window.innerWidth !== fullHeight.width)
    Object.assign(fullHeight, { width: window.innerWidth, height: 0 })
  fullHeight.height = Math.max(fullHeight.height, window.innerHeight)
  return window.innerHeight === fullHeight.height
}
</script>

<template>
  <section class="flex h-full flex-col bg-[var(--colors-gray)] pt-[var(--ion-safe-area-top,0px)]">
    <header class="flex h-14 shrink-0 items-center justify-between pl-[17px] pr-3">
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
            class="absolute"
            :style="cellStyle(tile.box)"
          >
            <MyAppsCatalogTile
              v-if="tile.kind === 'catalog'"
              :w="tile.box.w"
              :h="tile.box.h"
              data-testid="my-apps-catalog"
              @click="showModal(Modal.MiniApps, { analytics: { featureName: 'mini_apps', source: 'my_apps_catalog' } })"
            />
            <MiniAppWidget
              v-else-if="tile.kind === 'widget'"
              :view="tile.view"
              :shape="tile.shape"
              :row-height="rowPitch"
              @open="url => launch(url, tile.view.launchTitle, tile.view.appIcon, tile.view.scope, tile.view.analyticsName)"
              @menu="openMenu(tile.view)"
            />
            <MyAppsAppTile
              v-else
              :name="tile.name"
              :icon="myApps.iconFor(tile.appUrl)"
              :app-url="tile.appUrl"
              data-testid="my-apps-app"
              @click="launchApp(tile.appUrl, tile.name)"
            />
          </div>
          <div
            v-if="addSpot"
            data-testid="my-apps-tile"
            data-tile="add"
            class="absolute"
            :style="cellStyle({ ...addSpot, ...ICON })"
          >
            <MyAppsAddTile
              data-testid="my-apps-add"
              @click="showModal(Modal.MiniApps, { analytics: { featureName: 'mini_apps', source: 'my_apps_add' } })"
            />
          </div>
        </template>
      </div>
    </div>
    <MiniAppActionsSheet
      v-model:open="menuOpen"
      :context="menuContext"
      @use-permissions="menuView && allowPermissions(menuView)"
      @stop-sharing="menuView && widgets.revokePermissions(menuView.scope, menuView.widgetId)"
      @use-new-name="menuView?.pendingAppName && widgets.approveName(menuView.scope, menuView.pendingAppName)"
    />
  </section>
</template>

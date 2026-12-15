<script setup lang="ts">
import type { WidgetDefinition, WidgetShape } from '@/lib/mini-app-widgets'
import type { Shape } from '@/lib/my-apps-grid'
import type { Tile, WidgetRef } from '@/lib/my-apps-reconcile'
import type { WidgetView } from '@/stores/mini-app-widgets'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { IonIcon, IonSkeletonText, useBackButton } from '@ionic/vue'
import { useElementSize } from '@vueuse/core'
import { close } from 'ionicons/icons'
import { AnimatePresence, motion, useReducedMotion } from 'motion-v'
import { storeToRefs } from 'pinia'
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'
import { computed, onBeforeUnmount, reactive, shallowRef, useTemplateRef, watch } from 'vue'
import AppsAddIcon from '@/components/icons/apps-add.vue'
import MiniAppWidget from '@/components/MiniAppWidget.vue'
import MyAppsAppTile from '@/components/MyAppsAppTile.vue'
import MyAppsCatalogTile from '@/components/MyAppsCatalogTile.vue'
import { i18n } from '@/i18n/i18n-setup'
import { applyIconFallback } from '@/lib/mini-app-icons'
import { localizeDefinition, refusalText, shapeOf, shapeSize } from '@/lib/mini-app-widgets'
import { CARD_RADIUS_PX, sizeOut, TILE_INSET_PX } from '@/lib/my-apps-grid'
import { keepOpenForToasts, WIDGETS_SHEET_TOAST_ANCHOR } from '@/lib/my-apps-pager'
import { CATALOG_SHAPES, ICON, tileWithWidget } from '@/lib/my-apps-reconcile'
import { useApp } from '@/stores/app'
import { useFeatureFlags } from '@/stores/feature-flags'
import { useMiniAppWidgets } from '@/stores/mini-app-widgets'
import { useMyApps } from '@/stores/my-apps'

const { tile, open, scope: knownScope, rowPitch, column } = defineProps<{
  tile: Tile
  open: boolean
  /** The app's widget scope, when the page already found it. */
  scope?: string
  /** The grid's row pitch and column width in px: previews are drawn at the size they would have there. */
  rowPitch: number
  column: number
}>()

const emit = defineEmits<{
  (e: 'close' | 'closed'): void
  (e: 'pick', choice: { widget?: WidgetRef, shape: Shape, name: string }): void
  (e: 'add', definition: WidgetDefinition): void
}>()

type Preview = { kind: 'widget', view: WidgetView, shape: WidgetShape } | { kind: 'catalog' } | { kind: 'icon' }
interface Entry { key: string, name: string, shape: Shape, description?: string, preview: Preview, widget?: WidgetRef, current: boolean, elsewhere: boolean }

const CELL_GAP_PX = 2 * TILE_INSET_PX
const ICON_ENTRY_RADIUS_PX = 16

const myApps = useMyApps()
const widgets = useMiniAppWidgets()
const app = useApp()
const { showAnimations } = storeToRefs(app)
const reducedMotion = useReducedMotion()

const foundScope = shallowRef<string>()
const failed = shallowRef(false)
const added = reactive(new Set<string>())
const scope = computed(() => tile.kind === 'catalog' ? undefined : tile.widget?.scope ?? knownScope ?? foundScope.value)
const file = computed(() => scope.value === undefined || widgets.isBlocked(scope.value) ? undefined : widgets.widgetFiles.get(scope.value))
const loading = computed(() => tile.kind !== 'catalog' && !file.value && !failed.value)
const name = computed(() => tile.kind === 'catalog' ? '' : tile.kind === 'app' ? tile.name : myApps.nameFor(tile.appUrl))

watch(() => open, (isOpen) => {
  if (!isOpen) {
    if (tile.kind !== 'catalog')
      widgets.clearPreviewImages()
    return
  }
  Haptics.impact({ style: ImpactStyle.Light }).catch(() => {})
  foundScope.value = undefined
  failed.value = false
  added.clear()
  if (tile.kind === 'catalog' || !widgets.active)
    return
  widgets.observe(Date.now())
  void useFeatureFlags().refreshBlockedWidgetOrigins()
  if (scope.value !== undefined && file.value) {
    void widgets.loadPreviewImages([scope.value])
    return
  }
  const appUrl = tile.appUrl
  void widgets.discover(tile.widget?.scope ?? appUrl).then((found) => {
    if (!open || tile.appUrl !== appUrl)
      return
    if (!found.ok) {
      failed.value = true
      return
    }
    foundScope.value = found.value.scope
    void widgets.loadPreviewImages([found.value.scope])
  })
}, { immediate: true })

watch(() => open && tile.kind !== 'catalog' && (!widgets.active || (scope.value !== undefined && widgets.isBlocked(scope.value))), off => off && emit('close'))

// Reka's sheet only knows Escape; Android's back button goes to Ionic.
const { unregister: unregisterBack } = useBackButton(110, next => open ? emit('close') : next())
onBeforeUnmount(() => {
  unregisterBack()
  if (open && tile.kind !== 'catalog')
    widgets.clearPreviewImages()
})

const bySize = (a: Shape, b: Shape) => a.w - b.w || a.h - b.h
const isShape = (box: Shape, shape: Shape) => box.w === shape.w && box.h === shape.h

const entries = computed<Entry[]>(() => {
  if (tile.kind === 'catalog') {
    const copy: Record<string, [string, string]> = {
      '1x1': [i18n.t('Icon'), i18n.t('Just the catalog')],
      '2x2': [i18n.t('Featured'), i18n.t('A Mini App to add')],
      '4x1': [i18n.t('Banner'), i18n.t('Opens the catalog')],
      '4x2': [i18n.t('Featured, wide'), i18n.t('Featured Mini App with ♡ Add')],
    }
    return [...CATALOG_SHAPES].sort(bySize).map((shape) => {
      const [name = i18n.t('Catalog'), description] = copy[`${shape.w}x${shape.h}`] ?? []
      return { key: `${shape.w}x${shape.h}`, name, description, shape, preview: { kind: 'catalog' as const }, current: isShape(tile, shape), elsewhere: false }
    })
  }
  const at = scope.value
  const listed = file.value
  if (at === undefined || !listed?.widgets.length)
    return []
  const own = listed.widgets.flatMap((definition) => {
    const widget = { scope: at, widgetId: definition.id }
    const { name, description } = localizeDefinition(definition, app.language)
    const onTile = tileWithWidget(myApps.tiles, widget)
    const view = widgets.previewView(at, definition)
    return definition.sizes.map(shapeSize).sort(bySize).map(shape => ({
      key: `${definition.id} ${shape.w}x${shape.h}`,
      name,
      description,
      shape,
      preview: { kind: 'widget' as const, view, shape: shapeOf(shape)! },
      widget,
      current: onTile?.id === tile.id && isShape(tile, shape),
      elsewhere: !!onTile && onTile.id !== tile.id,
    }))
  })
  if (tile.kind !== 'app')
    return own
  return [...own, { key: 'icon', name: i18n.t('Icon'), description: i18n.t('Just the app'), shape: ICON, preview: { kind: 'icon' as const }, current: !tile.widget, elsewhere: false }]
})

const extras = computed(() => {
  const at = scope.value
  if (tile.kind === 'catalog' || !tile.widget || at === undefined || !file.value)
    return []
  return file.value.widgets
    .filter(definition => added.has(definition.id) || (!widgets.isOnHome(at, definition.id) && !tileWithWidget(myApps.tiles, { scope: at, widgetId: definition.id })))
    .map(definition => ({ definition, ...localizeDefinition(definition, app.language), onPage: !!tileWithWidget(myApps.tiles, { scope: at, widgetId: definition.id }) }))
})
const refusal = computed(() => scope.value === undefined ? undefined : widgets.addRefusal(scope.value))

const list = useTemplateRef<HTMLElement>('list')
const { width: listWidth } = useElementSize(list)
const widgetScale = computed(() => Math.min(0.9, (listWidth.value || Number.POSITIVE_INFINITY) / (4 * column - CELL_GAP_PX)))

const shown = computed(() => entries.value.map((entry) => {
  const { w, h } = entry.shape
  const room = entry.current || entry.elsewhere || entry.preview.kind === 'icon' || !!sizeOut(myApps.tiles, tile.id, { w, h }, myApps.rows, widgets.active)
  const shape = i18n.t('{w} × {h}', { w, h })
  let label = i18n.t('{name}, {w} by {h}', { name: entry.name, w, h }) /* A Widgets sheet entry for screen readers, e.g. "Price, 2 by 1" */
  let meta = entry.description ? i18n.t('{shape} · {description}', { shape, description: entry.description }) /* Under a Widgets sheet entry: its shape and what it shows, e.g. "2 × 1 · The NIM rate" */ : shape
  if (entry.current || entry.elsewhere) {
    label = i18n.t('{name}, {w} by {h}, on your page', { name: entry.name, w, h }) /* A Widgets sheet entry for screen readers, e.g. "Price, 2 by 1, on your page" */
  }
  else if (!room) {
    label = i18n.t('{name}, {w} by {h}, no room on this page', { name: entry.name, w, h }) /* A Widgets sheet entry for screen readers, e.g. "Price, 4 by 2, no room on this page" */
    meta = i18n.t('{shape} · No room on this page', { shape }) /* Under a Widgets sheet entry, e.g. "4 × 2 · No room on this page" */
  }
  const isIcon = isShape(entry.shape, ICON)
  const scale = isIcon ? 1 : widgetScale.value
  return { ...entry, room, label, meta, width: w * column - CELL_GAP_PX, height: h * rowPitch - CELL_GAP_PX, scale, radius: isIcon ? ICON_ENTRY_RADIUS_PX : CARD_RADIUS_PX * scale }
}))

function choose(entry: Entry) {
  if (entry.elsewhere)
    return
  if (entry.current)
    emit('close')
  else
    emit('pick', { widget: entry.widget, shape: entry.shape, name: entry.name })
}
</script>

<template>
  <DialogRoot :open="open" @update:open="(value) => !value && emit('close')">
    <!-- Inside ion-app, so Ionic's toasts (z 60000 and up, appended to ion-app) show above the sheet -->
    <DialogPortal to="ion-app">
      <AnimatePresence>
        <DialogOverlay v-if="open" key="overlay" as-child force-mount>
          <motion.div
            data-hold-ui
            data-testid="widgets-sheet-overlay"
            class="fixed inset-0 bg-[#0D102C]/40"
            :style="{ zIndex: 50000 }"
            :initial="{ opacity: 0 }"
            :animate="{ opacity: 1 }"
            :exit="{ opacity: 0 }"
            :transition="{ duration: showAnimations ? 0.25 : 0 }"
          />
        </DialogOverlay>
        <DialogContent
          v-if="open"
          key="content"
          as-child
          force-mount
          @interact-outside="keepOpenForToasts"
          @close-auto-focus="(event) => { event.preventDefault(); emit('closed') }"
        >
          <motion.div
            data-hold-ui
            data-testid="my-apps-widgets-sheet"
            class="fixed inset-x-0 bottom-0 mx-auto flex w-full max-w-md flex-col rounded-t-[28px] bg-white shadow outline-none"
            :style="{ zIndex: 50001, maxHeight: 'min(74dvh, calc(100dvh - var(--ion-modal-offset-top, var(--ion-safe-area-top)) - 1rem))' }"
            :initial="reducedMotion ? { opacity: 0 } : { y: '100%' }"
            :animate="{ opacity: 1, y: 0 }"
            :exit="reducedMotion ? { opacity: 0 } : { y: '100%' }"
            :transition="{ duration: showAnimations ? 0.3 : 0, ease: [0.2, 0.8, 0.2, 1] }"
          >
            <div :id="WIDGETS_SHEET_TOAST_ANCHOR" class="shrink-0 pt-2">
              <div class="mx-auto h-1 w-9 rounded-full bg-ash" />
            </div>
            <div class="flex shrink-0 items-center gap-3 pt-3 pb-4 pl-5 pr-3">
              <span
                v-if="tile.kind === 'catalog'"
                class="grid size-9 shrink-0 place-items-center rounded-[24%] text-white"
                style="background: var(--radial-gradient-light-blue)"
                aria-hidden="true"
              >
                <AppsAddIcon class="size-[18px]" />
              </span>
              <img
                v-else
                :src="myApps.iconFor(tile.appUrl)"
                alt=""
                class="size-9 shrink-0 rounded-[24%] object-contain [filter:drop-shadow(0_1px_3px_rgba(31,35,72,0.16))]"
                decoding="async"
                referrerpolicy="no-referrer"
                @error="applyIconFallback($event, tile.appUrl)"
              >
              <div class="min-w-0 flex-1">
                <DialogTitle data-testid="widgets-sheet-title" dir="auto" class="truncate text-[19px] font-bold leading-tight text-space">
                  {{ tile.kind === 'catalog' ? $t('Catalog widgets') : $t('{name} widgets', { name }) }}
                </DialogTitle>
                <DialogDescription data-testid="widgets-sheet-subtitle" class="mt-0.5 text-[13px] leading-snug text-space/50">
                  <template v-if="tile.kind === 'catalog'">
                    {{ $t('Pick how the catalog shows on your page') }}
                  </template>
                  <template v-else-if="tile.widget">
                    {{ $t('Live now · tap one to change the size') }}
                  </template>
                  <template v-else>
                    {{ $t('Live now · tap one to add it to your page') }}
                  </template>
                </DialogDescription>
              </div>
              <DialogClose as-child>
                <button
                  type="button"
                  data-testid="widgets-sheet-close"
                  :aria-label="$t('Close')"
                  class="group grid size-11 shrink-0 place-items-center rounded-full focus-visible:outline-none"
                >
                  <span class="grid size-9 place-items-center rounded-full bg-space/[0.06] text-space transition-colors group-active:bg-space/10 group-focus-visible:ring-2 group-focus-visible:ring-sky">
                    <IonIcon :icon="close" class="size-5" aria-hidden="true" />
                  </span>
                </button>
              </DialogClose>
            </div>

            <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3" :style="{ paddingBottom: 'max(env(safe-area-inset-bottom), 0.75rem)' }">
              <div ref="list" data-testid="widgets-sheet-list" class="rounded-[22px] bg-snow px-4 py-5" :aria-busy="loading || undefined">
                <div v-if="loading" class="flex flex-wrap justify-center gap-3">
                  <IonSkeletonText :animated="true" class="m-0 h-[120px] w-[45%] rounded-[20px]" />
                  <IonSkeletonText :animated="true" class="m-0 h-[120px] w-[45%] rounded-[20px]" />
                </div>
                <p v-else-if="!shown.length" class="py-6 text-center text-sm text-space/60">
                  {{ $t('Widgets of this Mini App are not available') }}
                </p>
                <ul
                  v-else
                  class="flex select-none flex-wrap items-center justify-center gap-x-3 gap-y-[22px] [-webkit-touch-callout:none]"
                  @contextmenu.prevent
                  @dragstart.prevent
                >
                  <li
                    v-for="entry in shown"
                    :key="entry.key"
                    class="relative flex flex-col items-center"
                    :style="{ width: `max(${entry.width * entry.scale}px, 8rem)` }"
                  >
                    <div
                      inert
                      aria-hidden="true"
                      class="pointer-events-none"
                      :class="[{ 'opacity-40': !entry.room }, entry.current && 'ring-2 ring-sky ring-offset-4 ring-offset-snow']"
                      :style="{ width: `${entry.width * entry.scale}px`, height: `${entry.height * entry.scale}px`, borderRadius: `${entry.radius}px` }"
                    >
                      <div class="origin-top-left" :style="{ width: `${entry.width}px`, height: `${entry.height}px`, transform: `scale(${entry.scale})` }">
                        <MiniAppWidget v-if="entry.preview.kind === 'widget'" :view="entry.preview.view" :shape="entry.preview.shape" :row-height="rowPitch" preview />
                        <MyAppsCatalogTile v-else-if="entry.preview.kind === 'catalog'" :w="entry.shape.w" :h="entry.shape.h" />
                        <MyAppsAppTile v-else-if="tile.kind === 'app'" :name="tile.name" :icon="myApps.iconFor(tile.appUrl)" :app-url="tile.appUrl" />
                      </div>
                    </div>
                    <button
                      type="button"
                      data-testid="widgets-sheet-entry"
                      :aria-label="entry.label"
                      :aria-disabled="entry.elsewhere || undefined"
                      class="mt-2.5 flex max-w-full flex-col items-center text-center after:absolute after:-inset-1.5 after:rounded-2xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-sky"
                      @click="choose(entry)"
                    >
                      <span class="flex max-w-full flex-wrap items-center justify-center gap-x-1.5 gap-y-1">
                        <span dir="auto" class="truncate text-[15px] font-bold leading-tight text-space">{{ entry.name }}</span>
                        <span v-if="entry.current || entry.elsewhere" class="shrink-0 rounded-full bg-sky/10 px-2 py-0.5 text-[11px] font-bold text-sky">{{ $t('On your page') }}</span>
                      </span>
                      <span data-testid="widgets-sheet-meta" dir="auto" class="mt-0.5 text-xs leading-snug text-space/50">{{ entry.meta }}</span>
                    </button>
                  </li>
                </ul>
              </div>

              <section v-if="extras.length" data-testid="widgets-sheet-more" class="px-2 pt-5" aria-labelledby="widgets-sheet-more-title">
                <h3 id="widgets-sheet-more-title" class="text-[15px] font-bold text-space">
                  {{ $t('More widgets') }}
                </h3>
                <p v-if="refusal" class="mt-1 text-[13px] leading-snug text-space/60">
                  {{ refusalText(refusal) }}
                </p>
                <ul class="mt-1 flex flex-col divide-y divide-ash">
                  <li v-for="extra in extras" :key="extra.definition.id" class="flex min-h-14 items-center gap-3 py-2">
                    <div class="min-w-0 flex-1">
                      <p dir="auto" class="truncate text-[15px] font-bold text-space">
                        {{ extra.name }}
                      </p>
                      <p v-if="extra.description" dir="auto" class="line-clamp-2 text-xs leading-snug text-space/50">
                        {{ extra.description }}
                      </p>
                    </div>
                    <span v-if="extra.onPage" class="shrink-0 rounded-full bg-sky/10 px-2 py-0.5 text-[11px] font-bold text-sky">{{ $t('On your page') }}</span>
                    <button
                      v-else-if="!refusal"
                      type="button"
                      :aria-label="$t('Add {name} to My Apps', { name: extra.name })"
                      class="min-h-11 shrink-0 rounded-full bg-sky/10 px-4 text-sm font-bold text-sky transition-colors active:bg-sky/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky"
                      @click="added.add(extra.definition.id); emit('add', extra.definition)"
                    >
                      {{ $t('Add') }}
                    </button>
                  </li>
                </ul>
              </section>
            </div>
          </motion.div>
        </DialogContent>
      </AnimatePresence>
    </DialogPortal>
  </DialogRoot>
</template>

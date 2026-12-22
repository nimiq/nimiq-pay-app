<script setup lang="ts">
import type { WidgetFile } from '@/lib/mini-app-widgets'
import type { Box } from '@/lib/my-apps-hold'
import type { Tile } from '@/lib/my-apps-reconcile'
import type { WidgetView } from '@/stores/mini-app-widgets'
import { unrefElement, useElementSize } from '@vueuse/core'
import { motion, useReducedMotion } from 'motion-v'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, useTemplateRef } from 'vue'
import AppsAddIcon from '@/components/icons/apps-add.vue'
import AppsIcon from '@/components/icons/apps.vue'
import ArrowUpRightIcon from '@/components/icons/arrow-up-right.vue'
import InfoIcon from '@/components/icons/info.vue'
import PenIcon from '@/components/icons/pen.vue'
import RemoveIcon from '@/components/icons/remove.vue'
import ShareIcon from '@/components/icons/share.vue'
import { i18n } from '@/i18n/i18n-setup'
import { applyIconFallback } from '@/lib/mini-app-icons'
import { placeHoldCard } from '@/lib/my-apps-hold'
import { useApp } from '@/stores/app'
import { useMiniAppWidgets } from '@/stores/mini-app-widgets'
import { useMyApps } from '@/stores/my-apps'

const { tile, anchor, bounds, widgetFile, pulseWidgets } = defineProps<{
  tile: Tile
  /** The held tile on screen, its frame included. */
  anchor: Box
  /** The part of the screen the card may cover. */
  bounds: Box
  /** The held app's widget file, once known. */
  widgetFile?: WidgetFile
  /** Lights the Widgets action, for What's new's Try it. */
  pulseWidgets?: boolean
}>()

const emit = defineEmits<{
  (e: 'info' | 'share' | 'widgets' | 'remove' | 'open'): void
  (e: 'useNewName' | 'usePermissions', view: WidgetView): void
}>()

const WIDGETS_PULSE = {
  animate: { boxShadow: ['0px 0px 0px 0px rgba(5, 130, 202, 0.45)', '0px 0px 0px 10px rgba(5, 130, 202, 0)', '0px 0px 0px 10px rgba(5, 130, 202, 0)'] },
  transition: { duration: 1.5, times: [0, 0.7, 1], ease: 'easeOut' as const, repeat: Infinity },
}

const { showAnimations } = storeToRefs(useApp())
const reducedMotion = useReducedMotion()
const pulses = computed(() => pulseWidgets && showAnimations.value && !reducedMotion.value)
const myApps = useMyApps()
const widgets = useMiniAppWidgets()

const name = computed(() => {
  if (tile.kind === 'catalog')
    return i18n.t('Mini App Catalog')
  return tile.kind === 'app' ? tile.name : myApps.nameFor(tile.appUrl)
})

const actions = computed(() => {
  const showsWidgets = tile.kind === 'catalog' || (widgets.active && !!widgetFile?.widgets.length)
  return [
    ...(tile.kind === 'catalog'
      ? [{ event: 'open' as const, label: i18n.t('Open'), icon: ArrowUpRightIcon }]
      : [{ event: 'share' as const, label: i18n.t('Share'), icon: ShareIcon }]),
    ...(showsWidgets ? [{ event: 'widgets' as const, label: i18n.t('Widgets'), icon: AppsIcon, lit: pulseWidgets }] : []),
    ...(tile.kind === 'catalog' ? [] : [{ event: 'remove' as const, label: i18n.t('Remove'), icon: RemoveIcon }]),
  ]
})

const waiting = computed(() => {
  if (tile.kind === 'catalog')
    return []
  const appUrl = tile.appUrl
  const refs = myApps.tiles
    .filter(other => other.kind !== 'catalog' && other.appUrl === appUrl)
    .sort((a, b) => Number(b.id === tile.id) - Number(a.id === tile.id))
    .flatMap(other => other.kind === 'catalog' || !other.widget ? [] : [other.widget])
  const views = refs.flatMap(ref => widgets.views.filter(view => view.scope === ref.scope && view.widgetId === ref.widgetId))
  const named = views.find(view => view.pendingAppName)
  const asking = views.find(view => view.pendingPermissions)
  return [
    ...(named ? [{ event: 'useNewName' as const, view: named, label: i18n.t('Use the new name: {name}', { name: named.pendingAppName! }) }] : []),
    ...(asking ? [{ event: 'usePermissions' as const, view: asking, label: i18n.t('Allow sending your addresses') }] : []),
  ]
})

const cardRef = useTemplateRef<InstanceType<typeof motion.div>>('card')
const card = computed(() => unrefElement(cardRef))
const { height } = useElementSize(card, undefined, { box: 'border-box' })
const placement = computed(() => placeHoldCard(anchor, height.value, bounds))
const origin = computed(() => {
  const caret = placement.value.caret
  return caret ? `${caret.x}px ${caret.side === 'top' ? '0' : '100%'}` : 'center'
})

const focusedBefore = document.activeElement
onMounted(() => card.value?.focus({ preventScroll: true }))
onBeforeUnmount(() => {
  if (card.value?.contains(document.activeElement) && focusedBefore instanceof HTMLElement)
    focusedBefore.focus({ preventScroll: true })
})
</script>

<template>
  <motion.div
    ref="card"
    data-hold-ui
    data-testid="my-apps-hold-card"
    role="dialog"
    :aria-label="$t('Actions for {name}', { name })"
    tabindex="-1"
    class="fixed rounded-[20px] outline-none shadow-[0_14px_34px_rgba(31,35,72,0.16),0_2px_6px_rgba(31,35,72,0.08)]"
    :style="{ top: `${placement.top}px`, left: `${placement.left}px`, width: `${placement.width}px`, zIndex: 99990, transformOrigin: origin }"
    :initial="{ opacity: 0, scale: 0.96 }"
    :animate="{ opacity: 1, scale: 1 }"
    :exit="{ opacity: 0, transition: { duration: showAnimations ? 0.18 : 0 } }"
    :transition="{ opacity: { duration: showAnimations ? 0.16 : 0 }, scale: { duration: showAnimations ? 0.22 : 0, ease: [0.16, 1, 0.3, 1] } }"
  >
    <span
      v-if="placement.caret"
      aria-hidden="true"
      class="absolute size-3.5 -translate-x-1/2 rotate-45 rounded-[3px]"
      :class="placement.caret.side === 'top' ? '-top-1.5 bg-white' : '-bottom-1.5 bg-[#F2F2F4]'"
      :style="{ left: `${placement.caret.x}px` }"
    />
    <div class="relative overflow-hidden rounded-[20px] bg-white">
      <div class="flex items-center gap-3 py-3 pl-4 pr-1.5">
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
          data-testid="hold-card-logo"
          :src="myApps.iconFor(tile.appUrl)"
          alt=""
          class="size-9 shrink-0 rounded-[24%] object-contain [filter:drop-shadow(0_1px_3px_rgba(31,35,72,0.16))]"
          decoding="async"
          referrerpolicy="no-referrer"
          @error="applyIconFallback($event, tile.appUrl)"
        >
        <p data-testid="hold-card-name" dir="auto" class="min-w-0 flex-1 truncate text-[17px] font-bold text-space">
          {{ name }}
        </p>
        <button
          type="button"
          class="grid size-11 shrink-0 place-items-center rounded-full text-space/40 transition-colors active:bg-space/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky"
          :aria-label="tile.kind === 'catalog' ? $t('About the Mini App Catalog') : $t('About {name}', { name })"
          @click="emit('info')"
        >
          <InfoIcon class="size-6" aria-hidden="true" />
        </button>
      </div>

      <div v-if="waiting.length" data-testid="hold-card-waiting" class="mx-2 mb-2 flex flex-col rounded-xl bg-sky/[0.08] p-1">
        <p class="px-3 pt-2 pb-1 text-xs font-bold uppercase tracking-wider text-sky">
          {{ $t('Waiting for you') }}
        </p>
        <div class="flex flex-col divide-y divide-sky/10">
          <button
            v-for="update in waiting"
            :key="update.event"
            type="button"
            class="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-base font-semibold text-space transition-colors active:bg-sky/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky"
            @click="update.event === 'useNewName' ? emit('useNewName', update.view) : emit('usePermissions', update.view)"
          >
            <PenIcon class="size-5 shrink-0 text-sky" aria-hidden="true" />
            <span>{{ update.label }}</span>
          </button>
        </div>
      </div>

      <div class="flex bg-[#F2F2F4] px-2 py-1.5">
        <button
          v-for="action in actions"
          :key="action.event"
          type="button"
          data-testid="hold-card-action"
          :data-pulse="action.lit || undefined"
          class="flex min-h-[60px] flex-1 flex-col items-center justify-center gap-1 rounded-xl text-sm font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset"
          :class="action.event === 'remove' ? 'text-cherry active:bg-cherry/[0.06] focus-visible:ring-cherry' : action.lit ? 'relative bg-sky/10 text-sky focus-visible:ring-sky' : 'text-space active:bg-space/[0.04] focus-visible:ring-sky'"
          @click="emit(action.event)"
        >
          <motion.span
            v-if="pulses && action.lit"
            data-testid="hold-card-pulse"
            aria-hidden="true"
            class="pointer-events-none absolute inset-0 rounded-xl"
            :animate="WIDGETS_PULSE.animate"
            :transition="WIDGETS_PULSE.transition"
          />
          <component :is="action.icon" class="size-[22px]" aria-hidden="true" />
          <span>{{ action.label }}</span>
        </button>
      </div>
    </div>
  </motion.div>
</template>

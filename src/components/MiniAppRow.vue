<script setup lang="ts">
import type { MiniAppMenuContext, RowDApp } from '@/stores/mini-apps'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { IonIcon, IonSkeletonText } from '@ionic/vue'
import { onLongPress, useIntersectionObserver } from '@vueuse/core'
import { heartOutline } from 'ionicons/icons'
import { motion } from 'motion-v'
import { computed, ref } from 'vue'
import LoadingSpinnerIcon from '@/components/icons/loading-spinner.vue'
import MiniAppTypeBadge from '@/components/MiniAppTypeBadge.vue'
import { applyIconFallback } from '@/lib/mini-app-icons'
import { useApp } from '@/stores/app'
import { useMiniApps } from '@/stores/mini-apps'

const props = withDefaults(defineProps<{
  dapp: RowDApp
  opening?: boolean
  disabled?: boolean
  removable?: boolean
  tappable?: boolean
  descriptionLoading?: boolean
  buttonTestid?: string
  subtitleTestid?: string
  iconLoadingTestid?: string
  catalog?: boolean
  saves?: number
  highlight?: string
}>(), {
  opening: false,
  disabled: false,
  removable: false,
  tappable: true,
  descriptionLoading: false,
})

const emit = defineEmits<{
  (e: 'open'): void
  (e: 'details'): void
  (e: 'menu', context: MiniAppMenuContext): void
}>()

let held = false

function onMenu() {
  void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {})
  held = true
  emit('menu', {
    app: { name: props.dapp.name, url: props.dapp.url, icon: props.dapp.icon },
    reportUrl: useMiniApps().getMiniAppReportUrl(props.dapp.url),
    removable: props.removable,
  })
}

const saveCount = computed(() => props.saves ? new Intl.NumberFormat(useApp().language, { notation: 'compact', maximumFractionDigits: 1 }).format(props.saves) : '')
const matchIndex = computed(() => props.highlight ? props.dapp.name.toLowerCase().indexOf(props.highlight.toLowerCase()) : -1)
const rootEl = ref<HTMLElement>()
onLongPress(rootEl, () => !props.disabled && onMenu(), { delay: 450, distanceThreshold: 10 })
const { stop } = useIntersectionObserver(rootEl, ([entry]) => {
  if (entry?.isIntersecting) {
    void useMiniApps().ensureBestIcon(props.dapp.url)
    stop()
  }
})
</script>

<template>
  <div ref="rootEl" class="flex items-center gap-3" @pointerdown="held = false" @click.capture="held && $event.stopPropagation()" @contextmenu.prevent>
    <component
      :is="tappable ? 'button' : 'div'"
      :type="tappable ? 'button' : undefined"
      :data-testid="buttonTestid"
      class="flex items-center gap-3 flex-1 min-w-0 text-left transition-opacity select-none"
      :class="{ 'opacity-50': disabled, 'cursor-not-allowed': tappable && disabled }"
      :disabled="tappable && disabled"
      @click="tappable && (catalog ? emit('details') : emit('open'))"
    >
      <div class="relative w-14 h-14 shrink-0">
        <img
          :src="dapp.icon"
          :alt="dapp.name"
          class="w-14 h-14 rounded-2xl object-contain bg-white outline outline-1 -outline-offset-1 outline-space/[0.06] transition-opacity pointer-events-none"
          :class="{ 'opacity-40': opening }"
          draggable="false"
          loading="lazy"
          decoding="async"
          referrerpolicy="no-referrer"
          @error="applyIconFallback($event, dapp.url)"
        >
        <motion.div
          v-if="opening"
          :data-testid="iconLoadingTestid"
          class="absolute inset-0 flex items-center justify-center"
          :initial="{ opacity: 0, scale: 0.85 }"
          :animate="{ opacity: 1, scale: 1 }"
          :transition="{ duration: 0.16, ease: 'easeOut' }"
        >
          <LoadingSpinnerIcon class="w-6 h-6 text-space" />
        </motion.div>
        <MiniAppTypeBadge v-if="dapp.type" :type="dapp.type" />
      </div>
      <div class="flex flex-col min-w-0">
        <span class="font-bold text-base truncate">
          <template v-if="highlight && matchIndex >= 0">
            {{ dapp.name.slice(0, matchIndex) }}<span class="text-sky">{{ dapp.name.slice(matchIndex, matchIndex + highlight.length) }}</span>{{ dapp.name.slice(matchIndex + highlight.length) }}
          </template>
          <template v-else>{{ dapp.name }}</template>
        </span>
        <IonSkeletonText v-if="descriptionLoading" :animated="true" class="h-4 w-3/4 rounded" />
        <motion.span
          v-else
          :key="dapp.description || dapp.url"
          :data-testid="subtitleTestid"
          class="text-sm text-space/50 truncate"
          :initial="{ opacity: 0, y: 4 }"
          :animate="{ opacity: 1, y: 0 }"
          :transition="{ duration: 0.16, ease: 'easeOut' }"
        >
          <template v-if="saveCount">
            <IonIcon :icon="heartOutline" class="align-[-2px]" /> {{ saveCount }} ·
          </template>{{ dapp.description || dapp.url }}
        </motion.span>
      </div>
    </component>

    <button
      v-if="catalog" :data-testid="`open-${buttonTestid}`" type="button"
      :aria-label="$t('Open {name}', { name: dapp.name })"
      :disabled="disabled"
      class="text-sky bg-space/5 rounded-full py-2 px-3 text-sm font-bold"
      @click="emit('open')"
    >
      {{ $t('Open') }}
    </button>
  </div>
</template>

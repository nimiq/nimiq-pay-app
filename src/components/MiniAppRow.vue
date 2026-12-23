<script setup lang="ts">
import type { MiniAppMenuContext, RowDApp } from '@/stores/mini-apps'
import { IonSkeletonText } from '@ionic/vue'
import { motion } from 'motion-v'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import LoadingSpinnerIcon from '@/components/icons/loading-spinner.vue'
import MiniAppIcon from '@/components/MiniAppIcon.vue'
import MiniAppSaveCount from '@/components/MiniAppSaveCount.vue'
import MiniAppTypeBadge from '@/components/MiniAppTypeBadge.vue'
import { vHold } from '@/composables/hold'
import { useMiniApps } from '@/stores/mini-apps'

const props = withDefaults(defineProps<{
  dapp: RowDApp
  opening?: boolean
  disabled?: boolean
  descriptionLoading?: boolean
  buttonTestid?: string
  subtitleTestid?: string
  iconLoadingTestid?: string
  catalog?: boolean
  play?: boolean
  featured?: boolean
  saves?: number
  saved?: boolean
  highlight?: string
}>(), {
  opening: false,
  disabled: false,
  descriptionLoading: false,
})

const emit = defineEmits<{
  (e: 'open'): void
  (e: 'details'): void
  (e: 'menu', context: MiniAppMenuContext): void
}>()

function onMenu() {
  if (props.disabled)
    return
  emit('menu', {
    app: { name: props.dapp.name, url: props.dapp.url, icon: props.dapp.icon },
    anchor: rootEl.value!.getBoundingClientRect(),
  })
}

const matchIndex = computed(() => props.highlight ? props.dapp.name.toLowerCase().indexOf(props.highlight.toLowerCase()) : -1)
const rootEl = ref<HTMLElement>()
const iconLoaded = ref(false)
onMounted(() => observeIcon(rootEl.value!, () => void useMiniApps().ensureBestIcon(props.dapp.url)))
onBeforeUnmount(() => iconObserver?.unobserve(rootEl.value!))
</script>

<script lang="ts">
const iconRequests = new WeakMap<Element, () => void>()
let iconObserver: IntersectionObserver | undefined

function observeIcon(element: Element, request: () => void) {
  iconObserver ??= typeof IntersectionObserver === 'undefined'
    ? undefined
    : new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting)
            continue
          iconRequests.get(entry.target)?.()
          iconObserver?.unobserve(entry.target)
        }
      })
  iconRequests.set(element, request)
  iconObserver?.observe(element)
}
</script>

<template>
  <div ref="rootEl" v-hold="onMenu" class="app-row flex items-center gap-3">
    <button
      type="button"
      :data-testid="buttonTestid"
      class="flex items-center gap-3 flex-1 min-w-0 text-left transition-[opacity,scale] select-none"
      :class="{ 'opacity-50 cursor-not-allowed': disabled }"
      :disabled="disabled"
      @click="catalog ? emit('details') : emit('open')"
    >
      <div class="relative shrink-0" :class="featured ? 'w-[72px] h-[72px]' : 'w-14 h-14'">
        <IonSkeletonText v-if="!iconLoaded" :animated="true" class="absolute inset-0 m-0 size-full rounded-2xl" />
        <MiniAppIcon
          :src="dapp.icon"
          :url="dapp.url"
          :alt="dapp.name"
          class="w-full h-full rounded-2xl object-contain bg-white outline outline-1 -outline-offset-1 outline-space/[0.06] transition-opacity pointer-events-none"
          :class="{ 'opacity-40': opening, 'opacity-0': !iconLoaded }"
          draggable="false"
          loading="lazy"
          decoding="async"
          @load="iconLoaded = true"
        />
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
        <span class="font-bold truncate" :class="featured ? 'text-lg' : 'text-base'">
          <template v-if="highlight && matchIndex >= 0">
            {{ dapp.name.slice(0, matchIndex) }}<span class="text-sky">{{ dapp.name.slice(matchIndex, matchIndex + highlight.length) }}</span>{{ dapp.name.slice(matchIndex + highlight.length) }}
          </template>
          <template v-else>{{ dapp.name }}</template>
        </span>
        <IonSkeletonText v-if="descriptionLoading" :animated="true" class="h-4 w-3/4 rounded" />
        <span
          v-else
          :key="dapp.description || dapp.url"
          :data-testid="subtitleTestid"
          class="subtitle text-sm text-space/50 truncate"
        >
          <template v-if="saves !== undefined">
            <MiniAppSaveCount :count="saves" :saved="saved" /> ·
          </template>{{ dapp.description || dapp.url }}
        </span>
      </div>
    </button>

    <button
      v-if="catalog" :data-testid="`open-${buttonTestid}`" type="button"
      :aria-label="$t('Open {name}', { name: dapp.name })"
      :disabled="disabled"
      class="rounded-full py-1.5 px-4 text-[15px] leading-5 font-bold"
      :class="featured ? 'text-white bg-sky' : 'text-sky bg-space/5'"
      @click="emit('open')"
    >
      {{ play ? $t('Play') : $t('Open') }}
    </button>
  </div>
</template>

<style scoped>
.subtitle { animation: subtitle-in 0.16s ease-out; }
@keyframes subtitle-in { from { opacity: 0; transform: translateY(4px); } }
</style>

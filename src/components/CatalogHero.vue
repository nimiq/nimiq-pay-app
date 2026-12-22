<script setup lang="ts">
import type { Listing } from '@/stores/mini-app-catalog'
import type { Group } from '@/stores/my-apps'
import { IonIcon } from '@ionic/vue'
import { useIntersectionObserver, useIntervalFn } from '@vueuse/core'
import { informationCircleOutline, play } from 'ionicons/icons'
import { computed, shallowRef, useTemplateRef, watch } from 'vue'
import LoadingSpinnerIcon from '@/components/icons/loading-spinner.vue'
import MiniAppHeartButton from '@/components/MiniAppHeartButton.vue'
import MiniAppIcon from '@/components/MiniAppIcon.vue'
import MiniAppSaveCount from '@/components/MiniAppSaveCount.vue'
import RoundIconButton from '@/components/RoundIconButton.vue'
import { vHold } from '@/composables/hold'
import { isMiniAppActive } from '@/composables/useMiniAppHost'
import { isOpeningMiniApp, openingMiniAppUrl } from '@/lib/mini-app-launcher'
import { useApp } from '@/stores/app'
import { useMiniApps } from '@/stores/mini-apps'
import { artwork, groupFor, tagline, useMyApps } from '@/stores/my-apps'

const props = defineProps<{ picks: Listing[], category: Group | '', paused: boolean, swipeable: boolean }>()
const emit = defineEmits<{ details: [id: string], open: [app: Listing], toggle: [app: Listing], menu: [app: Listing, event: PointerEvent], impression: [appId: string, position: number] }>()

const app = useApp()
const library = useMyApps()
const store = useMiniApps()
const index = shallowRef(0)
const position = computed(() => index.value % props.picks.length)
const hero = computed(() => props.picks[position.value])
const kept = computed(() => library.saved.some(item => item.id === hero.value?.id))
const saves = computed(() => hero.value ? library.stats.get(hero.value.id)?.activeSaves ?? 0 : 0)
const card = useTemplateRef('card')
let touch: { x: number, y: number } | undefined

const { pause } = useIntervalFn(() => {
  if (app.showAnimations && !document.hidden && !props.paused && !isMiniAppActive.value)
    index.value++
}, 6000)

watch(() => props.category, () => {
  index.value = 0
})

useIntersectionObserver(card, (entries) => {
  if (hero.value && entries.some(entry => entry.intersectionRatio >= 0.5))
    emit('impression', hero.value.id, position.value)
}, { threshold: 0.5 })

function hold(event: PointerEvent) {
  if (hero.value)
    emit('menu', hero.value, event)
}

function startSwipe(event: TouchEvent) {
  touch = props.swipeable && event.touches.length === 1 && !(event.target as Element).closest('.thumbs')
    ? { x: event.touches[0].clientX, y: event.touches[0].clientY }
    : undefined
}

function endSwipe(event: TouchEvent) {
  if (!touch)
    return
  const dx = event.changedTouches[0].clientX - touch.x
  const dy = event.changedTouches[0].clientY - touch.y
  touch = undefined
  if (!props.swipeable || Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.5)
    return
  pause()
  index.value += dx < 0 ? 1 : props.picks.length - 1
}
</script>

<template>
  <article
    v-if="hero" :key="hero.id" ref="card" v-hold="hold" class="hero" :class="{ animated: app.showAnimations }"
    @pointerdown="pause()" @click="library.metric({ event: 'tap', appId: hero.id, railId: 'hero', position })"
    @touchstart.passive="startSwipe" @touchend="endSwipe" @touchcancel="touch = undefined"
  >
    <MiniAppIcon :src="artwork(hero) || store.logoFor(hero)" :url="hero.url" />
    <span class="badge">{{ category ? $t('Featured in {group}', { group: library.tabLabels[category] }) : library.groupLabels[groupFor(hero)] }}</span>
    <button class="hero-title" @click="emit('details', hero.id)">
      <strong>{{ hero.name }}</strong>
      <span class="line-clamp-2">{{ tagline(hero) }}</span>
    </button>
    <p class="meta">
      <template v-if="saves || kept">
        <MiniAppSaveCount :count="saves" saved /> ·
      </template>
      {{ library.kind(hero) }}
    </p>
    <div class="flex gap-3 items-center">
      <button class="primary relative" :disabled="openingMiniAppUrl !== null" :aria-busy="isOpeningMiniApp(hero.url)" @click="emit('open', hero)">
        <LoadingSpinnerIcon v-if="isOpeningMiniApp(hero.url)" class="absolute inset-0 m-auto size-[18px]" />
        <span class="inline-flex items-center gap-1.5" :class="{ 'opacity-0': isOpeningMiniApp(hero.url) }">
          <IonIcon v-if="hero.category === 'Games'" :icon="play" />{{ hero.category === 'Games' ? $t('Play') : $t('Open') }}
        </span>
      </button>
      <MiniAppHeartButton :kept="kept" :class="{ press: app.showAnimations }" :disabled="!library.ready" @click="emit('toggle', hero)" />
      <RoundIconButton :icon="informationCircleOutline" :label="$t('About')" @click="emit('details', hero.id)" />
    </div>
    <div class="thumbs" @click.stop>
      <button v-for="(item, i) in picks" :key="item.id" :aria-label="item.name" :aria-pressed="hero === item" @click="index = i">
        <MiniAppIcon :src="artwork(item) || store.logoFor(item)" :url="item.url" loading="lazy" />
      </button>
    </div>
  </article>
</template>

<style scoped>
.hero { position: relative; overflow: hidden; display: flex; flex-direction: column; align-items: flex-start; justify-content: flex-end; gap: 12px; flex-shrink: 0; min-height: min(660px, 88dvh); padding: 0 24px 60px; background: #1f2348; color: white; text-align: left; }
.hero > img { position: absolute; inset: 0 0 auto; width: 100%; height: 68%; object-fit: cover; }
.hero.animated > img { animation: hero-art .22s ease-out; }
@keyframes hero-art { from { opacity: .5; transform: scale(1.035); } }
.hero::after { content: ''; position: absolute; inset: 0; pointer-events: none; background: linear-gradient(180deg, #1f2348 0, #1f234866 14%, #1f234800 30%, #1f234800 42%, #1f2348d9 62%, #1f2348 72%); }
.hero > :not(img) { position: relative; z-index: 1; }
.badge { font-size: 11px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; padding: 4px 8px; border-radius: 6px; background: #0582ca; }
.hero-title { display: flex; flex-direction: column; gap: 6px; text-align: left; font-size: 16px; color: #ffffffd9; }
.hero-title strong { font-size: 44px; line-height: 1.05; letter-spacing: -0.02em; color: white; overflow-wrap: anywhere; }
.meta { display: flex; align-items: center; gap: 4px; font-size: 14px; color: #ffffffa6; }
.primary { display: inline-flex; flex: none; align-items: center; gap: 6px; padding: 12px 28px; border-radius: 30px; background: #0582ca; color: white; font-size: 17px; font-weight: 700; }
.hero .round { width: 48px; height: 48px; font-size: 22px; background: #ffffff24; color: white; }
.hero .round.kept { background: white; color: #ff6b3d; }
.round.press { transition: transform .22s ease-out, background-color .2s ease-out, color .2s ease-out; }
.press:active:not(:disabled) { transform: scale(.82); }
.thumbs { display: flex; gap: 12px; margin-top: 8px; }
.thumbs button { width: 56px; height: 56px; padding: 0; border-radius: 14px; overflow: hidden; opacity: .7; transition: opacity .2s ease-out, box-shadow .2s ease-out, transform .35s cubic-bezier(0.2,0,0,1); }
.thumbs button[aria-pressed=true] { opacity: 1; box-shadow: 0 0 0 2px #1f2348, 0 0 0 4px white; transform: scale(1.08); }
.thumbs img { width: 100%; height: 100%; object-fit: cover; background: white; outline: 1px solid #1f23480f; outline-offset: -1px; }
.hero.animated :is(.badge, .hero-title, .meta) { animation: rise .5s cubic-bezier(0.2,0,0,1) both; }
.hero.animated .hero-title { animation-delay: 60ms; }
.hero.animated .meta { animation-delay: 120ms; }
@keyframes rise { from { opacity: 0; transform: translateY(14px); } }
</style>

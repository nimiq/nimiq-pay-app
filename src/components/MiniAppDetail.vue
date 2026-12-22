<script setup lang="ts">
import type { Transition } from 'motion-v'
import type { Listing } from '@/stores/mini-app-catalog'
import type { Group } from '@/stores/my-apps'
import { Browser } from '@capacitor/browser'
import { IonIcon } from '@ionic/vue'
import { useElementSize, useIntersectionObserver } from '@vueuse/core'
import { chevronBack, heart, heartOutline, play, shareOutline } from 'ionicons/icons'
import { motion } from 'motion-v'
import { computed, shallowRef, useTemplateRef } from 'vue'
import LoadingSpinnerIcon from '@/components/icons/loading-spinner.vue'
import MiniAppHeartButton from '@/components/MiniAppHeartButton.vue'
import MiniAppIcon from '@/components/MiniAppIcon.vue'
import { formatCount } from '@/components/MiniAppSaveCount.vue'
import RoundIconButton from '@/components/RoundIconButton.vue'
import { vHold } from '@/composables/hold'
import { i18n } from '@/i18n/i18n-setup'
import { shareMiniApp } from '@/lib/mini-app-deeplink'
import { isOpeningMiniApp, openingMiniAppUrl } from '@/lib/mini-app-launcher'
import { safeHostname } from '@/lib/url-safety'
import { useApp } from '@/stores/app'
import { useMiniApps } from '@/stores/mini-apps'
import { artwork, groupFor, useMyApps } from '@/stores/my-apps'

const props = defineProps<{ listing: Listing, offset: number, transition: Transition }>()
const emit = defineEmits<{ back: [], open: [], toggle: [], details: [id: string], showGroup: [group: Group], menu: [app: Listing, event: PointerEvent] }>()
const dark = defineModel<boolean>('dark', { required: true })
const pinned = defineModel<boolean>('pinned', { required: true })

const app = useApp()
const store = useMiniApps()
const library = useMyApps()
const scroll = useTemplateRef('scroll')
const hero = useTemplateRef('hero')
const actions = useTemplateRef('actions')
const scrim = useTemplateRef('scrim')
const { height: scrimHeight } = useElementSize(scrim)
const belowScrim = computed(() => `-${scrimHeight.value}px 0px 0px 0px`)
const aboutOpen = shallowRef(false)

useIntersectionObserver(hero, (entries) => {
  dark.value = !!entries.at(-1)?.isIntersecting
}, { root: scroll, rootMargin: '-64px 0px 0px 0px' })
useIntersectionObserver(actions, (entries) => {
  const entry = entries.at(-1)
  pinned.value = !!entry && !entry.isIntersecting && entry.boundingClientRect.bottom < (entry.rootBounds?.top ?? 0)
}, { root: scroll, rootMargin: belowScrim })

const kept = computed(() => library.saved.some(item => item.id === props.listing.id))
const saves = computed(() => library.stats.get(props.listing.id)?.activeSaves ?? 0)
const screens = computed(() => props.listing.media?.screenshots ?? props.listing.submissions[0]?.screenshots ?? [])
const xAccount = computed(() => props.listing.submissions.find(submission => submission.xAccount)?.xAccount)
const about = computed(() => props.listing.media?.description || props.listing.submissions[0]?.description || props.listing.description || props.listing.url)
const facts = computed(() => {
  const item = props.listing
  const network = item.type ? [[i18n.t('Pay with'), item.type === 'nimiq' ? 'NIM' : 'USDT'], [i18n.t('Network'), item.type === 'nimiq' ? 'Nimiq' : 'EVM']] : []
  return [[i18n.t('Category'), library.groupLabels[groupFor(item)]], ...network]
})
const related = computed(() => {
  const item = props.listing
  return [...library.listings.values()]
    .filter(other => other.id !== item.id && groupFor(other) === groupFor(item))
    .sort((a, b) => Number(b.category === item.category) - Number(a.category === item.category))
    .slice(0, 6)
})
</script>

<template>
  <motion.section
    ref="scroll" class="detail ion-content-scroll-host"
    :class="{ animated: app.showAnimations }"
    :initial="app.showAnimations && offset ? { x: offset, opacity: 0.65 } : false" :animate="{ x: 0, opacity: 1 }" :exit="app.showAnimations ? { opacity: 0, scale: 0.97 } : undefined"
    :transition="transition"
  >
    <div ref="scrim" class="scrim" :class="{ show: !dark }" />
    <article ref="hero" class="detail-hero">
      <MiniAppIcon class="art" :src="artwork(listing) || store.logoFor(listing)" :url="listing.url" />
      <div class="detail-top">
        <RoundIconButton class="glass" :icon="chevronBack" :label="$t('Back')" @click="emit('back')" />
        <RoundIconButton class="glass" :icon="shareOutline" :label="$t('Share')" @click="shareMiniApp(listing)" />
      </div>
      <div class="identity">
        <MiniAppIcon :src="store.logoFor(listing)" :url="listing.url" />
        <span class="min-w-0">
          <strong>{{ listing.name }}</strong>
          <small>{{ library.kind(listing) }}</small>
        </span>
      </div>
      <div ref="actions" class="actions">
        <button class="open relative" :disabled="openingMiniAppUrl !== null" :aria-busy="isOpeningMiniApp(listing.url)" @click="emit('open')">
          <LoadingSpinnerIcon v-if="isOpeningMiniApp(listing.url)" class="absolute inset-0 m-auto size-[18px]" />
          <span class="inline-flex items-center gap-1.5" :class="{ 'opacity-0': isOpeningMiniApp(listing.url) }">
            <IonIcon v-if="listing.category === 'Games'" :icon="play" />{{ listing.category === 'Games' ? $t('Play') : $t('Open') }}
          </span>
        </button>
        <MiniAppHeartButton
          class="heart" :kept="kept" :class="{ press: app.showAnimations }" data-testid="detail-heart" :disabled="!library.ready" @click="emit('toggle')"
        />
      </div>
      <p v-if="kept" class="hint">
        <IonIcon :icon="heart" class="text-[#ff6b3d]" />{{ $t('In your My Apps, page {page}', { page: library.pageOf(listing.id) }) }}
      </p>
      <p v-else-if="saves" class="hint">
        <IonIcon :icon="heartOutline" />{{ $tc('{count} person keeps it in My Apps | {count} people keep it in My Apps', saves, { count: formatCount(saves, app.language) }) }}
      </p>
    </article>
    <div class="detail-body">
      <dl class="facts">
        <div v-for="[label, value] in facts" :key="label">
          <dt>{{ label }}</dt><dd>{{ value }}</dd>
        </div>
      </dl>
      <div v-if="screens.length" class="rail shots">
        <img v-for="url in screens" :key="url" :src="url" :alt="listing.name" referrerpolicy="no-referrer" loading="lazy" @error="($event.target as HTMLImageElement).hidden = true">
      </div>
      <h2>{{ $t('About') }}</h2>
      <p class="about" :class="{ open: aboutOpen }">
        {{ about }}
      </p>
      <button v-if="!aboutOpen && about.length > 140" class="more" @click="aboutOpen = true">
        {{ $t('Read more') }}
      </button>
      <template v-if="related.length">
        <div class="section-head">
          <h2>{{ $t('You might also like') }}</h2>
          <button @click="emit('showGroup', groupFor(listing))">
            {{ $t('See all') }}
          </button>
        </div>
        <div class="rail">
          <button v-for="item in related" :key="item.id" v-hold="(event: PointerEvent) => emit('menu', item, event)" class="like" @click="emit('details', item.id)">
            <MiniAppIcon :src="artwork(item) || store.logoFor(item)" :url="item.url" loading="lazy" :class="{ contain: artwork(item) === item.logo }" />
            <span class="like-title">
              <MiniAppIcon :src="store.logoFor(item)" :url="item.url" loading="lazy" />
              <span class="min-w-0">
                <strong>{{ item.name }}</strong>
                <small>{{ library.kind(item) }}</small>
              </span>
            </span>
          </button>
        </div>
      </template>
      <h2>{{ $t('Information') }}</h2>
      <dl class="info">
        <div v-if="listing.developer || listing.submissions[0]?.githubLogin">
          <dt>{{ $t('Developer') }}</dt><dd>{{ listing.developer || listing.submissions[0]?.githubLogin }}</dd>
        </div>
        <div v-if="xAccount">
          <dt>X</dt>
          <dd>
            <button type="button" class="link" @click="Browser.open({ url: `https://x.com/${encodeURIComponent(xAccount)}`, toolbarColor: '#0582CA' })">
              @{{ xAccount }}
            </button>
          </dd>
        </div>
        <div><dt>{{ $t('Website') }}</dt><dd>{{ safeHostname(listing.url) }}</dd></div>
        <div v-if="listing.type">
          <dt>{{ $t('Network') }}</dt><dd>{{ listing.type === 'nimiq' ? 'Nimiq' : 'EVM' }}</dd>
        </div>
        <div><dt>{{ $t('Category') }}</dt><dd>{{ library.groupLabels[groupFor(listing)] }}</dd></div>
      </dl>
    </div>
  </motion.section>
</template>

<style scoped>
.detail { position: absolute; inset: 0; z-index: 3; background: #f8f8f8; overflow-y: auto; text-align: left; scrollbar-width: none; --ionicon-stroke-width: 48px; }
.detail::-webkit-scrollbar { display: none; }
.detail.animated :is(.identity, .actions, .hint, .facts, .shots) { animation: rise .45s cubic-bezier(0.2,0,0,1) both; }
.detail.animated .actions { animation-delay: 50ms; }
.detail.animated .hint { animation-delay: 100ms; }
.detail.animated .facts { animation-delay: 150ms; }
.detail.animated .shots { animation-delay: 200ms; }
@keyframes rise { from { opacity: 0; transform: translateY(14px); } }
.rail { display: flex; align-items: stretch; gap: 14px; margin: 0 -24px; padding: 0 24px; overflow-x: auto; scrollbar-width: none; scroll-snap-type: x proximity; scroll-padding: 0 24px; }
.rail > * { scroll-snap-align: start; }
.scrim { position: sticky; top: 0; z-index: 4; height: var(--ion-safe-area-top, 0px); margin-bottom: calc(-1 * var(--ion-safe-area-top, 0px)); background: #f8f8f8; opacity: 0; transition: opacity .2s ease-out; }
.scrim.show { opacity: 1; box-shadow: 0 1px 0 #1f234814; }
.detail-hero { position: relative; overflow: hidden; display: flex; flex-direction: column; justify-content: flex-end; gap: 22px; min-height: min(540px, 66dvh); padding: calc(var(--ion-safe-area-top, 0px) + 72px) 24px 60px; background: #1f2348; color: white; }
.detail-hero > .art { position: absolute; inset: 0 0 auto; width: 100%; height: 64%; object-fit: cover; }
.detail-hero::after { content: ''; position: absolute; inset: 0; pointer-events: none; background: linear-gradient(180deg, #1f234899 0, #1f234800 20%, #1f234800 34%, #1f2348e0 54%, #1f2348 64%); }
.detail-hero > :not(.art) { position: relative; z-index: 1; }
.detail-hero > .detail-top { position: absolute; top: calc(var(--ion-safe-area-top, 0px) + 12px); left: 16px; right: 16px; display: flex; justify-content: space-between; }
.glass { width: 40px; height: 40px; font-size: 20px; background: #ffffff2e; color: white; }
.identity { display: flex; align-items: center; gap: 12px; }
.identity > img { width: 70px; height: 70px; flex: none; border-radius: 18px; background: white; object-fit: contain; }
.identity strong { display: block; font-size: 36px; font-weight: 800; line-height: 1.1; letter-spacing: -0.02em; overflow-wrap: anywhere; }
.identity small { display: block; margin-top: 2px; font-size: 15px; color: #ffffffb3; }
.actions { display: flex; align-items: center; gap: 12px; }
.open { display: inline-flex; flex: 1; align-items: center; justify-content: center; gap: 6px; height: 52px; padding: 0 24px; border-radius: 999px; background: var(--radial-gradient-light-blue); color: white; font-size: 17px; font-weight: 700; }
.open:disabled:not([aria-busy=true]) { opacity: .6; }
.round.heart { width: 52px; height: 52px; font-size: 22px; background: #ffffff24; color: white; transition: background-color .2s ease-out, color .2s ease-out; }
.round.press { transition: transform .22s ease-out, background-color .2s ease-out, color .2s ease-out; }
.press:active:not(:disabled) { transform: scale(.82); }
.heart.kept :deep(ion-icon) { animation: pop .35s cubic-bezier(0.175,0.885,0.32,1.275); }
@keyframes pop { from { transform: scale(.4); } }
.heart.kept { background: white; color: #ff6b3d; }
.hint { display: flex; align-items: center; gap: 6px; margin-top: -10px; font-size: 14px; color: #ffffffb3; }
.detail-body { position: relative; z-index: 2; display: flex; flex-direction: column; gap: 12px; margin-top: -28px; padding: 24px 24px calc(var(--ion-safe-area-bottom, 0px) + 112px); border-radius: 28px 28px 0 0; background: #f8f8f8; }
.detail-body > * { flex: none; }
.detail-body h2 { margin-top: 20px; font-size: 18px; font-weight: 800; }
.section-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-top: 20px; }
.section-head h2 { margin-top: 0; }
.section-head button { font-size: 15px; font-weight: 700; color: #0582ca; }
.section-head + .rail { margin-top: 14px; }
.facts { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; padding: 10px 0; border-radius: 16px; background: white; text-align: center; box-shadow: theme('boxShadow.card'); }
.facts div + div { border-left: 1px solid #1f234814; }
.facts dt { font-size: 11px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: #1f234880; }
.facts dd { margin-top: 2px; font-size: 16px; font-weight: 700; }
.shots { margin-top: 18px; }
.shots img { flex: none; height: 288px; max-width: 80%; border-radius: 16px; object-fit: contain; }
.about { font-size: 15px; color: #1f2348b3; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.about.open { display: block; }
.more { align-self: flex-start; margin-top: -6px; font-size: 15px; font-weight: 700; color: #0582ca; }
.like { flex: none; width: 220px; text-align: left; }
.like > img { width: 100%; height: 124px; border-radius: 16px; object-fit: cover; background: white; outline: 1px solid #1f23480f; outline-offset: -1px; }
.like > img.contain { object-fit: contain; padding: 24px; }
.like-title { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
.like-title img { width: 22px; height: 22px; flex: none; border-radius: 6px; background: white; object-fit: contain; }
.like-title strong, .like-title small { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.like-title small { font-size: 13px; color: #1f234885; }
.info div { display: flex; justify-content: space-between; gap: 16px; padding: 10px 0; border-bottom: 1px solid #1f234814; }
.info dt { color: #1f234880; }
.info dd { font-weight: 700; text-align: right; overflow-wrap: anywhere; }
.info .link { color: #0582ca; }
</style>

<script setup lang="ts">
import { IonButton } from '@ionic/vue'
import { motion } from 'motion-v'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import AssetSwitcher from '@/components/AssetSwitcher.vue'
import HomeIcon from '@/components/icons/home.vue'
import { useDevice } from '@/composables/useDevice'
import { isMiniAppsEnabled } from '@/lib'
import { initializeFlow } from '@/lib/flows'
import { FlowName } from '@/lib/flows/steps.types'
import { applyIconFallback } from '@/lib/mini-app-icons'
import { useApp } from '@/stores/app'
import { stripTrailingSlash, useMiniApps } from '@/stores/mini-apps'

const props = defineProps<{
  isPaymentDisabled: boolean
  showingApps?: boolean
  page?: number
  pageCount?: number
}>()
const emit = defineEmits<{ page: [page: number] }>()
const showHint = ref(isMiniAppsEnabled && !localStorage.getItem('myAppsHintSeen'))
watch(() => props.showingApps, (visible) => {
  if (visible && showHint.value) {
    showHint.value = false
    localStorage.setItem('myAppsHintSeen', '1')
  }
})

const { isIOS } = useDevice()
const { showAnimations, isNimiqAsset } = storeToRefs(useApp())
const miniApps = useMiniApps()
const { featuredDApps, nonFeaturedDApps, recentlyViewedDApps } = storeToRefs(miniApps)

const topDAppIcons = computed(() => {
  const selectedDApps = new Set<string>()
  const icons: Array<{ icon: string, url: string }> = []

  const appendIcons = (dapps: Array<{ url: string, icon: string }>) => {
    for (const dapp of dapps) {
      if (icons.length >= 3)
        return

      const key = stripTrailingSlash(dapp.url)
      if (selectedDApps.has(key))
        continue

      selectedDApps.add(key)
      icons.push({ icon: miniApps.iconForUrl(dapp.url) ?? dapp.icon, url: dapp.url })
    }
  }

  appendIcons(recentlyViewedDApps.value.slice(0, 1))
  appendIcons(featuredDApps.value)
  appendIcons([...nonFeaturedDApps.value].sort((a, b) => a.name.localeCompare(b.name)))

  return icons
})
</script>

<template>
  <div slot="bottom" class="footer grid grid-cols-[1fr_2fr_1fr] items-center px-4 pt-1 bg-white relative">
    <button v-if="showHint && !showingApps" class="hint" @click="emit('page', 1)">
      <strong class="block">{{ $t('Your apps are one swipe away') }}</strong>
      {{ $t('Swipe left, or tap here') }} →
    </button>
    <div v-if="isMiniAppsEnabled" class="page-switch" :class="{ apps: showingApps }">
      <button :aria-label="$t('Home')" :aria-pressed="!showingApps" @click="emit('page', 0)">
        <HomeIcon class="size-3" />
      </button>
      <button v-for="i in pageCount || 1" :key="i" :aria-label="`${$t('My Apps')} ${i}`" :aria-pressed="page === i" @click="emit('page', i)">
        <span class="block rounded-full bg-current h-2" :class="page === i ? 'w-5' : 'w-2'" />
      </button>
    </div>
    <AssetSwitcher />

    <motion.div
      class="w-full"
      :initial="{ opacity: 0, y: 50 }"
      :animate="{ opacity: 1, y: 0 }"
      :transition="{ duration: showAnimations ? 0.4 : 0, ease: 'easeOut' }"
    >
      <div>
        <IonButton
          aria-label="Pay"
          class="w-3/4 py-2 mx-auto text-base" expand="block"
          :class="{ 'pb-0': isIOS, 'usdt-button': !isNimiqAsset }"
          :disabled="isPaymentDisabled"
          @click="initializeFlow(FlowName.Payment, { isFullscreen: true, analyticsSource: 'footer_pay_button' })"
        >
          {{ $t('Pay') }}
        </IonButton>
      </div>
    </motion.div>

    <div class="flex justify-end">
      <button
        v-if="isMiniAppsEnabled"
        aria-label="Mini Apps"
        class="p-2 relative overflow-hidden rounded-3xl"
        @click="emit('page', showingApps ? 0 : 1)"
      >
        <div class="relative h-7 w-16">
          <img
            v-for="(item, i) in topDAppIcons"
            :key="i"
            :src="item.icon"
            class="size-7 aspect-square shrink-0 rounded-full ring-2 ring-gray-100 bg-white object-contain object-center absolute top-0"
            :style="{ zIndex: 3 - i, left: `${i * 14}px` }"
            alt=""
            decoding="async"
            referrerpolicy="no-referrer"
            @error="applyIconFallback($event, item.url)"
          >
        </div>
      </button>
    </div>
  </div>
</template>

<style scoped>
.hint { position: absolute; right: 16px; bottom: calc(100% + 36px); background: #1f2348; color: white; border-radius: 16px; padding: 12px 16px; font-size: 13px; text-align: left; line-height: 1.5; }
.page-switch {
  position: absolute;
  bottom: 100%;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  padding: 0 5px;
  background: #ffffffeb;
  border-radius: 20px;
}
.page-switch.apps { background: transparent; }
.page-switch button { display: grid; place-items: center; height: 36px; width: 28px; color: #1f23484d; }
.page-switch button[aria-pressed=true] { color: #1f2348; }
.footer {
  padding-bottom: var(--ion-safe-area-bottom, 0px);
}

ion-button {
  --box-shadow: 0px 6px 14px 0px #1F234826;
}

ion-button.usdt-button {
  --background: var(--radial-gradient-green-usdt);
}
</style>

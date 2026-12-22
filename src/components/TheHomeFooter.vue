<script setup lang="ts">
import { IonButton } from '@ionic/vue'
import { motion } from 'motion-v'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import AssetSwitcher from '@/components/AssetSwitcher.vue'
import AppsAddIcon from '@/components/icons/apps-add.vue'
import { useDevice } from '@/composables/useDevice'
import { Modal, useModal } from '@/composables/useModal'
import { isMiniAppsEnabled } from '@/lib'
import { initializeFlow } from '@/lib/flows'
import { FlowName } from '@/lib/flows/steps.types'
import { applyIconFallback } from '@/lib/mini-app-icons'
import { useApp } from '@/stores/app'
import { stripTrailingSlash, useMiniApps } from '@/stores/mini-apps'
import { useMyApps } from '@/stores/my-apps'

defineProps<{
  isPaymentDisabled: boolean
}>()

const page = defineModel<number>('page', { default: 0 })

const { isIOS } = useDevice()
const { showAnimations, isNimiqAsset } = storeToRefs(useApp())
const { showModal } = useModal()
const miniApps = useMiniApps()
const { featuredDApps, nonFeaturedDApps, recentlyViewedDApps } = storeToRefs(miniApps)
const myApps = isMiniAppsEnabled ? useMyApps() : undefined

const stack = computed<Array<{ key: string, appUrl?: string }>>(() => {
  const apps = myApps?.appTiles.slice(0, 3).map(tile => ({ key: tile.id, appUrl: tile.appUrl })) ?? []
  return apps.length < 2 ? [{ key: 'catalog' }, ...apps] : apps
})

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
        v-if="myApps?.enabled"
        type="button"
        :aria-label="page > 0 ? $t('Back to Home') : $t('My Apps')"
        class="rounded-3xl p-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky"
        :class="page > 0 ? 'bg-sky/10' : 'active:bg-space/[0.06]'"
        @click="page = page > 0 ? 0 : 1"
      >
        <span data-testid="my-apps-stack" class="flex" :class="stack.length === 2 ? '[&>*+*]:-ml-1.5' : '[&>*+*]:-ml-3.5'">
          <template v-for="(item, i) in stack" :key="item.key">
            <span
              v-if="!item.appUrl"
              data-testid="footer-catalog-glyph"
              class="relative grid size-7 shrink-0 place-items-center rounded-full text-white ring-2 ring-gray-100"
              :style="{ zIndex: 3 - i, background: 'var(--radial-gradient-light-blue)' }"
            >
              <AppsAddIcon class="size-3.5" />
            </span>
            <img
              v-else
              :src="myApps.iconFor(item.appUrl)"
              class="relative size-7 shrink-0 rounded-full bg-white object-cover ring-2 ring-gray-100"
              :style="{ zIndex: 3 - i }"
              alt=""
              decoding="async"
              referrerpolicy="no-referrer"
              @error="applyIconFallback($event, item.appUrl)"
            >
          </template>
        </span>
      </button>
      <button
        v-else-if="isMiniAppsEnabled"
        aria-label="Mini Apps"
        class="p-2 relative overflow-hidden rounded-3xl"
        @click="showModal(Modal.MiniApps, { analytics: { featureName: 'mini_apps', source: 'footer' } })"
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

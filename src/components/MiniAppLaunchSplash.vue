<script setup lang="ts">
import type { Listing } from '@/stores/mini-app-catalog'
import { IonIcon, useBackButton } from '@ionic/vue'
import { useTimeoutFn } from '@vueuse/core'
import { close } from 'ionicons/icons'
import { AnimatePresence, motion } from 'motion-v'
import { onBeforeUnmount, shallowRef, watch } from 'vue'
import MiniAppIcon from '@/components/MiniAppIcon.vue'
import { isMiniAppActive } from '@/composables/useMiniAppHost'
import { cancelMiniAppLaunch, openingMiniAppUrl } from '@/lib/mini-app-launcher'
import { useMiniApps } from '@/stores/mini-apps'
import { useMyApps } from '@/stores/my-apps'

const launching = defineModel<{ app: Pick<Listing, 'name' | 'url' | 'logo'>, icon: DOMRect }>()
const catalog = useMiniApps()
const library = useMyApps()
const stalled = shallowRef(false)
const launchTransition = { duration: 0.24, ease: [0.16, 1, 0.3, 1] as const }
const returnTransition = { duration: 0.2, ease: [0.4, 0, 0.8, 0.6] as const }

const { start: watchLaunch, stop: forgetLaunch } = useTimeoutFn(() => {
  stalled.value = true
}, 4000, { immediate: false })

watch([openingMiniAppUrl, isMiniAppActive], ([opening, active]) => {
  if (!opening && !active)
    launching.value = undefined
})

watch(() => !!launching.value && !!openingMiniAppUrl.value, (waiting) => {
  stalled.value = false
  if (waiting)
    watchLaunch()
  else
    forgetLaunch()
})

function logoFrom(icon: DOMRect) {
  return { x: icon.left + icon.width / 2 - window.innerWidth / 2, y: icon.top + icon.height / 2 - window.innerHeight * 0.42, scale: icon.width / 84 }
}

const { unregister } = useBackButton(11, (processNextHandler) => {
  if (stalled.value && library.page)
    cancelMiniAppLaunch()
  else
    processNextHandler()
})
onBeforeUnmount(unregister)
</script>

<template>
  <Teleport to="body">
    <AnimatePresence>
      <motion.div
        v-if="launching" key="launch" class="launch" :style="{ zIndex: 99997 }"
        :initial="{ opacity: 0 }" :animate="{ opacity: 1, transition: { duration: 0.14, ease: 'easeOut' } }" :exit="{ opacity: 0, transition: { duration: 0.2, ease: 'easeIn' } }"
      >
        <AnimatePresence>
          <motion.div
            v-if="stalled" key="stalled" class="launch-stalled"
            :initial="{ opacity: 0, y: 8 }" :animate="{ opacity: 1, y: 0 }" :exit="{ opacity: 0 }" :transition="{ duration: 0.2, ease: 'easeOut' }"
          >
            <small>{{ $t('Taking longer than usual') }}</small>
            <button class="launch-close" @click="cancelMiniAppLaunch()">
              <IonIcon :icon="close" />{{ $t('Close') }}
            </button>
          </motion.div>
        </AnimatePresence>
        <motion.strong class="launch-name" :initial="{ opacity: 0, y: 6 }" :animate="{ opacity: 1, y: 0, transition: { duration: 0.16, delay: 0.1 } }" :exit="{ opacity: 0, transition: { duration: 0.08 } }">
          {{ launching.app.name }}
        </motion.strong>
      </motion.div>
      <motion.span
        v-if="launching" key="launch-logo" class="launch-logo" :style="{ zIndex: 99998 }" aria-hidden="true"
        :initial="logoFrom(launching.icon)" :animate="{ x: 0, y: 0, scale: 1, transition: launchTransition }" :exit="{ ...logoFrom(launching.icon), transition: returnTransition }"
      >
        <motion.i
          class="launch-ring" :initial="{ scale: 0.94, opacity: 0 }" :animate="{ scale: 1.25, opacity: [0.5, 0] }"
          :transition="{ duration: 1.2, ease: 'easeOut', delay: 0.35, repeat: Infinity }"
        />
        <MiniAppIcon :src="catalog.logoFor(launching.app)" :url="launching.app.url" />
      </motion.span>
    </AnimatePresence>
  </Teleport>
</template>

<style scoped>
.launch { position: fixed; inset: 0; background: #f8f8f9; color: #1f2348; }
.launch-logo { position: fixed; left: calc(50% - 42px); top: calc(42% - 42px); width: 84px; height: 84px; pointer-events: none; will-change: transform; }
.launch-logo img { position: relative; width: 100%; height: 100%; border-radius: 24%; object-fit: contain; background: white; box-shadow: 0 8px 24px #1f23481f; }
.launch-ring { position: absolute; inset: -6px; border-radius: 30%; border: 2px solid #0582ca; }
.launch-stalled { position: absolute; left: 24px; right: 24px; top: calc(42% + 96px); display: flex; flex-direction: column; align-items: center; gap: 14px; }
.launch-stalled small { display: block; color: #1f234880; font-size: 13px; }
.launch-close { display: flex; align-items: center; gap: 6px; padding: 10px 18px; border-radius: 999px; background: #1f23480f; font-size: 15px; font-weight: 600; --ionicon-stroke-width: 48px; }
.launch-name { position: absolute; left: 24px; right: 24px; top: calc(42% + 58px); text-align: center; font-size: 18px; font-weight: bold; }
</style>

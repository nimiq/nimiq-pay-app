<script setup lang="ts">
import type { Transition } from 'motion-v'
import type { Listing } from '@/stores/mini-app-catalog'
import type { TileSize } from '@/stores/my-apps'
import { IonIcon } from '@ionic/vue'
import { close } from 'ionicons/icons'
import { motion } from 'motion-v'
import { computed } from 'vue'
import RoundIconButton from '@/components/RoundIconButton.vue'
import { i18n } from '@/i18n/i18n-setup'
import { CATALOG_ICON } from '@/lib/mini-app-icons'
import { useApp } from '@/stores/app'
import { artwork, sizeLabel, useMyApps } from '@/stores/my-apps'

defineProps<{ pick?: Listing, transition: Transition }>()
const emit = defineEmits<{ pick: [size: TileSize], close: [] }>()
const app = useApp()
const library = useMyApps()
const shapes = computed<{ size: TileSize, name: string, blurb: string }[]>(() => [
  { size: 'icon', name: i18n.t('Icon'), blurb: i18n.t('Just the catalog') },
  { size: 'featured', name: i18n.t('Featured'), blurb: i18n.t('A money app to add') },
  { size: 'banner', name: i18n.t('Banner'), blurb: i18n.t('Opens the catalog') },
  { size: 'large', name: i18n.t('Featured'), blurb: i18n.t('A money app to add') },
])
</script>

<template>
  <motion.div
    class="sheet absolute inset-0 z-30 bg-space/40 flex items-end"
    :initial="app.showAnimations ? { opacity: 0 } : false" :animate="{ opacity: 1 }" :exit="app.showAnimations ? { opacity: 0 } : undefined" :transition="transition"
    @click.self="emit('close')"
  >
    <motion.div
      class="options" role="dialog" aria-modal="true"
      :initial="app.showAnimations ? { y: 36 } : false" :animate="{ y: 0 }" :exit="app.showAnimations ? { y: 36 } : undefined" :transition="transition"
    >
      <header class="flex items-start gap-3 mb-4">
        <span class="mr-auto">
          <strong class="block">{{ $t('Catalog widgets') }}</strong>
          <small>{{ $t('Pick how the catalog shows on your page') }}</small>
        </span>
        <RoundIconButton class="circle" :icon="close" :label="$t('Close')" @click="emit('close')" />
      </header>
      <div class="grid grid-cols-2 gap-3">
        <button
          v-for="shape in shapes" :key="shape.size" class="preview" :class="shape.size"
          :aria-pressed="shape.size === library.size" :disabled="shape.size !== library.size && !library.fits(shape.size)" @click="emit('pick', shape.size)"
        >
          <span v-if="shape.size === library.size" class="badge">{{ $t('On your page') }}</span>
          <span class="flex gap-2 items-center"><span class="glyph"><IonIcon :icon="CATALOG_ICON" /></span>{{ $t('Catalog') }}</span>
          <img v-if="(shape.size === 'featured' || shape.size === 'large') && pick" :src="artwork(pick)" class="rounded-xl h-16 w-full object-cover mt-2" alt="" referrerpolicy="no-referrer">
          <strong class="block mt-2">{{ shape.name }} · {{ sizeLabel(shape.size) }}</strong>
          <small>{{ shape.blurb }}</small>
        </button>
      </div>
    </motion.div>
  </motion.div>
</template>

<style scoped>
small { display: block; color: #1f234880; font-size: 13px; }
.circle { background: #1f23480f; }
.glyph { flex: none; display: grid; place-items: center; width: 40px; height: 40px; border-radius: 24%; background: linear-gradient(140deg,#0582ca,#2858dc); color: white; font-size: 16px; }
.options, .preview { background: white; border-radius: 24px; box-shadow: 0 3px 13px #1f234813, 0 1px 3px #1f23480d; padding: 14px; }
.options { width: 100%; padding: 22px 22px 44px; border-radius: 24px 24px 0 0; max-height: 100%; overflow: auto; }
.preview { position: relative; border: 2px solid transparent; text-align: left; transition: opacity 0.15s ease-out, scale 0.2s ease-out; }
.preview:is(.banner,.large) { grid-column: span 2; }
.preview[aria-pressed=true] { border-color: #0582ca; }
.preview:disabled { opacity: 0.4; }
.badge { position: absolute; top: 10px; right: 10px; padding: 2px 8px; border-radius: 999px; background: #0582ca; color: white; font-size: 11px; font-weight: bold; }
</style>

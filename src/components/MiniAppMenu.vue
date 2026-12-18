<script setup lang="ts">
import type { MiniAppMenuApp } from '@/stores/mini-apps'
import { Browser } from '@capacitor/browser'
import { IonIcon } from '@ionic/vue'
import { unrefElement } from '@vueuse/core'
import { heartOutline, informationCircleOutline, shareOutline, trashOutline } from 'ionicons/icons'
import { motion } from 'motion-v'
import { computed, onMounted, shallowRef, useTemplateRef, watch } from 'vue'
import FlagIcon from '@/components/icons/flag.vue'
import MiniAppIcon from '@/components/MiniAppIcon.vue'
import { shareMiniApp } from '@/lib/mini-app-deeplink'
import { useApp } from '@/stores/app'
import { useMiniApps } from '@/stores/mini-apps'

const props = withDefaults(defineProps<{
  app?: MiniAppMenuApp
  title?: string
  save?: 'add' | 'remove'
  details?: boolean
  anchor: DOMRect
  x?: number
  gap?: number
  inset?: number
}>(), { gap: 10, inset: 0 })

const emit = defineEmits<{
  details: []
  toggle: []
  close: []
}>()

const settings = useApp()
const transition = computed(() => ({ duration: settings.showAnimations ? 0.22 : 0, ease: 'easeOut' as const }))
const card = useTemplateRef('card')
const below = shallowRef(true)
const placement = shallowRef<Record<string, string>>({})

function place() {
  const host = (unrefElement(card) as HTMLElement | undefined)?.offsetParent
  if (!(host instanceof HTMLElement))
    return
  const box = host.getBoundingClientRect()
  const width = box.width - 32
  const caret = Math.max(28, Math.min(width - 28, (props.x ?? props.anchor.left + 28) - box.left - 16))
  below.value = props.anchor.bottom + 200 < box.bottom - props.inset
  placement.value = {
    'width': `${width}px`,
    'left': '16px',
    '--caret': `${caret}px`,
    'top': `${(below.value ? props.anchor.bottom + props.gap : props.anchor.top - props.gap) - box.top + host.scrollTop}px`,
    'transformOrigin': `${caret}px ${below.value ? 'top' : 'bottom'}`,
    ...(below.value ? {} : { translate: '0 -100%' }),
  }
}
onMounted(place)
watch(() => [props.anchor, props.x, props.gap, props.inset], place)

function share(app: MiniAppMenuApp) {
  shareMiniApp(app)
  emit('close')
}

function report(app: MiniAppMenuApp) {
  void Browser.open({ url: useMiniApps().getMiniAppReportUrl(app.url), toolbarColor: '#0582CA' })
  emit('close')
}
</script>

<template>
  <motion.div
    ref="card" class="card" role="dialog" :aria-label="app?.name ?? title" :style="placement"
    :initial="settings.showAnimations ? { opacity: 0, scale: 0.94 } : false" :animate="{ opacity: 1, scale: 1 }"
    :exit="settings.showAnimations ? { opacity: 0, scale: 0.97 } : undefined" :transition="transition"
  >
    <span class="caret" :class="below ? 'up' : 'down'" />
    <header>
      <MiniAppIcon v-if="app" :src="app.icon" :url="app.url" />
      <slot v-else name="glyph" />
      <strong>{{ app?.name ?? title }}</strong>
      <button v-if="details" class="info" :aria-label="$t('Details')" @click="emit('details')">
        <IonIcon :icon="informationCircleOutline" />
      </button>
    </header>
    <div class="actions">
      <slot name="actions">
        <template v-if="app">
          <button class="action" data-testid="mini-app-share-action" @click="share(app)">
            <IonIcon :icon="shareOutline" />{{ $t('Share') }}
          </button>
          <button class="action" data-testid="mini-app-report-action" @click="report(app)">
            <FlagIcon class="size-[22px]" />{{ $t('Report') }}
          </button>
          <button v-if="save" class="action" :class="{ remove: save === 'remove' }" data-testid="mini-app-toggle-action" @click="emit('toggle')">
            <IonIcon :icon="save === 'remove' ? trashOutline : heartOutline" />{{ save === 'remove' ? $t('Remove') : $t('Add') }}
          </button>
        </template>
      </slot>
    </div>
  </motion.div>
</template>

<style scoped>
.card { position: absolute; z-index: 25; background: white; border-radius: 24px; box-shadow: 0 14px 36px #1f23482e, 0 2px 8px #1f234814; text-align: left; color: #1f2348; }
header { display: flex; align-items: center; gap: 12px; padding: 14px 16px; }
header img { width: 36px; height: 36px; flex: none; border-radius: 10px; object-fit: contain; background: white; }
header strong { margin-right: auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.caret { position: absolute; left: var(--caret); width: 18px; height: 18px; margin-left: -9px; rotate: 45deg; border-radius: 3px; background: #f1f1f4; bottom: -7px; }
.caret.up { background: white; bottom: auto; top: -7px; }
.info { display: grid; place-items: center; width: 36px; height: 36px; margin: -6px -6px -6px 0; font-size: 24px; color: #1f234899; }
.actions { position: relative; display: flex; background: #f1f1f4; border-radius: 0 0 24px 24px; padding: 6px; }
.action, :slotted(.action) { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 10px 12px; border-radius: 16px; flex: 1; font-size: 15px; font-weight: 600; }
.action ion-icon, :slotted(.action ion-icon) { font-size: 22px; --ionicon-stroke-width: 40px; }
.remove { color: #da334d; }
</style>

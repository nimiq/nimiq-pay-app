<script setup lang="ts">
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { IonButton, useBackButton } from '@ionic/vue'
import { useElementSize } from '@vueuse/core'
import { AnimatePresence, motion, useReducedMotion } from 'motion-v'
import { storeToRefs } from 'pinia'
import { DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'
import { computed, onBeforeUnmount, useTemplateRef, watch } from 'vue'
import LoadingSpinner from '@/components/icons/loading-spinner.vue'
import { keepOpenForToasts } from '@/lib/my-apps-pager'
import { useApp } from '@/stores/app'

const { open, looking } = defineProps<{
  open: boolean
  /** Try it was tapped and the page is still finding an app to show: the sheet stays as it is until the page closes it. */
  looking: boolean
}>()

const emit = defineEmits<{
  (e: 'later' | 'try'): void
}>()

const CELL_PX = 70
const ART_WIDTH_PX = 4 * CELL_PX
const ART_HEIGHT_PX = 2 * CELL_PX

const MAKING_ROOM = ([
  { color: 'bg-grape', col: 2, row: 0, whileFirstIsWidget: [1, 0], whileSecondIsWidget: [1, 0] },
  { color: 'bg-salmon', col: 3, row: 0, whileFirstIsWidget: [-1, 1], whileSecondIsWidget: [-3, 1] },
  { color: 'bg-ocean', col: 0, row: 1, whileFirstIsWidget: [3, 0], whileSecondIsWidget: [1, 0] },
] as const).map(({ color, col, row, whileFirstIsWidget: [firstX, firstY], whileSecondIsWidget: [secondX, secondY] }) => ({
  color,
  style: {
    'left': `${col * CELL_PX + 12}px`,
    'top': `${row * CELL_PX + 6}px`,
    '--first-x': `${firstX * CELL_PX}px`,
    '--first-y': `${firstY * CELL_PX}px`,
    '--second-x': `${secondX * CELL_PX}px`,
    '--second-y': `${secondY * CELL_PX}px`,
  },
}))

const { showAnimations } = storeToRefs(useApp())
const reducedMotion = useReducedMotion()
const still = computed(() => reducedMotion.value || !showAnimations.value)

const stage = useTemplateRef<HTMLElement>('stage')
const { width: stageWidth } = useElementSize(stage)
const artScale = computed(() => Math.min(1, (stageWidth.value || Number.POSITIVE_INFINITY) / ART_WIDTH_PX))

watch(() => open, (isOpen) => {
  if (isOpen)
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => {})
}, { immediate: true })

function answer(choice: 'later' | 'try') {
  if (open && !looking)
    emit(choice)
}

// Reka's sheet only knows Escape; Android's back button goes to Ionic.
const { unregister: unregisterBack } = useBackButton(110, next => open ? answer('later') : next())
onBeforeUnmount(unregisterBack)
</script>

<template>
  <DialogRoot :open="open" @update:open="(value) => !value && answer('later')">
    <!-- Inside ion-app, so Ionic's toasts (z 60000 and up, appended to ion-app) show above the sheet -->
    <DialogPortal to="ion-app">
      <AnimatePresence>
        <DialogOverlay v-if="open" key="overlay" as-child force-mount>
          <motion.div
            data-hold-ui
            class="fixed inset-0 bg-[#0D102C]/40"
            :style="{ zIndex: 50000 }"
            :initial="{ opacity: 0 }"
            :animate="{ opacity: 1 }"
            :exit="{ opacity: 0 }"
            :transition="{ duration: showAnimations ? 0.25 : 0 }"
          />
        </DialogOverlay>
        <DialogContent v-if="open" key="content" as-child force-mount @interact-outside="keepOpenForToasts">
          <motion.div
            data-hold-ui
            data-testid="whats-new-sheet"
            class="fixed inset-x-0 bottom-0 mx-auto flex w-full max-w-md flex-col rounded-t-[28px] bg-white shadow outline-none"
            :style="{ zIndex: 50001, maxHeight: 'min(max(74dvh, 34rem), calc(100dvh - var(--ion-modal-offset-top, var(--ion-safe-area-top)) - 1rem))' }"
            :initial="reducedMotion ? { opacity: 0 } : { y: '100%' }"
            :animate="{ opacity: 1, y: 0 }"
            :exit="reducedMotion ? { opacity: 0 } : { y: '100%' }"
            :transition="{ duration: showAnimations ? 0.3 : 0, ease: [0.2, 0.8, 0.2, 1] }"
          >
            <div class="shrink-0 pt-2">
              <div class="mx-auto h-1 w-9 rounded-full bg-ash" />
            </div>

            <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pt-3">
              <div ref="stage" class="rounded-[22px] bg-snow px-4 py-3">
                <div
                  data-testid="whats-new-art"
                  class="whats-new-art mx-auto"
                  aria-hidden="true"
                  :data-static="still || undefined"
                  :style="{ width: `${ART_WIDTH_PX * artScale}px`, height: `${ART_HEIGHT_PX * artScale}px` }"
                >
                  <div class="relative origin-top-left" :style="{ width: `${ART_WIDTH_PX}px`, height: `${ART_HEIGHT_PX}px`, transform: `scale(${artScale})` }">
                    <span v-for="icon in MAKING_ROOM" :key="icon.color" class="art-mover absolute size-[46px] rounded-[24%] shadow-card" :class="icon.color" :style="icon.style" />
                    <span class="art-ring art-ring-first absolute left-[7px] top-px size-14 rounded-[16px] border-2 border-sky" />
                    <span class="art-ring art-ring-second absolute left-[77px] top-px size-14 rounded-[16px] border-2 border-sky" />

                    <span class="art-card art-card-square absolute left-[5px] top-[5px] size-[130px] origin-top-left rounded-[14px] bg-white shadow-card">
                      <span class="art-face art-face-square absolute inset-x-2.5 bottom-2 top-[9px] flex flex-col">
                        <span class="flex h-5 shrink-0 items-center pl-[26px]">
                          <span class="h-1.5 w-11 rounded-full bg-space/10" />
                        </span>
                        <svg viewBox="0 0 100 32" preserveAspectRatio="none" class="my-1.5 min-h-0 w-full flex-1 text-sky">
                          <polyline points="0,26 14,21 26,23 40,15 52,18 66,10 78,13 100,4" fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke" stroke-linejoin="round" />
                        </svg>
                        <span class="h-[5px] w-10 shrink-0 rounded-full bg-space/10" />
                        <span class="mt-1.5 h-2.5 w-16 shrink-0 rounded-full bg-space/20" />
                      </span>
                    </span>
                    <span class="art-icon art-icon-first absolute left-[12px] top-[6px] size-[46px] origin-top-left rounded-[24%] bg-algae shadow-card" />

                    <span class="art-card art-card-wide absolute left-[75px] top-[5px] h-[60px] w-[130px] origin-top-left rounded-[14px] bg-white shadow-card">
                      <span class="art-face art-face-wide absolute inset-x-2.5 bottom-[9px] top-2 flex flex-col">
                        <span class="flex h-4 shrink-0 items-center pl-[22px]">
                          <span class="h-1.5 w-11 rounded-full bg-space/10" />
                        </span>
                        <span class="mt-1.5 h-2.5 w-14 shrink-0 rounded-full bg-space/20" />
                        <span class="mt-auto h-1 w-full shrink-0 overflow-hidden rounded-full bg-space/10">
                          <span class="block h-full w-[42%] rounded-full bg-sky" />
                        </span>
                      </span>
                    </span>
                    <span class="art-icon art-icon-second absolute left-[82px] top-[6px] size-[46px] origin-top-left rounded-[24%] bg-gold shadow-card" />
                  </div>
                </div>
              </div>

              <div class="px-2 pt-4">
                <span class="inline-block rounded-full bg-sky/10 px-2 py-0.5 text-[11px] font-bold text-sky">{{ $t('New in My Apps') }}</span>
                <DialogTitle class="mt-2 text-[19px] font-bold leading-tight text-space">
                  {{ $t('Your apps can be widgets now') }}
                </DialogTitle>
                <DialogDescription class="mt-1.5 text-[15px] leading-snug text-space/60">
                  {{ $t('A widget shows live info right on your page, like a price, a balance or a savings goal. Press and hold an app and tap Widgets to pick a size, or drag a corner.') }}
                </DialogDescription>
              </div>
            </div>

            <div class="flex shrink-0 gap-3 px-5 pt-5" :style="{ paddingBottom: 'max(env(safe-area-inset-bottom), 0.75rem)' }">
              <IonButton
                data-testid="whats-new-later"
                fill="clear"
                expand="block"
                class="flex-1"
                :disabled="looking"
                @click="answer('later')"
              >
                {{ $t('Later') }}
              </IonButton>
              <!-- aria-busy is always set: ion-button moves aria attributes onto its inner button when it loads, so removing one later never reaches it -->
              <IonButton
                data-testid="whats-new-try"
                fill="solid"
                expand="block"
                class="flex-1"
                :disabled="looking"
                :aria-busy="looking ? 'true' : 'false'"
                :aria-label="$t('Try it')"
                @click="answer('try')"
              >
                <LoadingSpinner v-if="looking" class="w-4 h-4 m-auto text-white" />
                <span v-else>{{ $t('Try it') }}</span>
              </IonButton>
            </div>
          </motion.div>
        </DialogContent>
      </AnimatePresence>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.art-mover {
  transform: translate(var(--first-x), var(--first-y));
}
.art-ring,
.art-card-wide,
.art-face-wide {
  opacity: 0;
}
.art-icon-first {
  transform: translate(3px, 8px) scale(0.4348);
}
.art-icon-second {
  transform: translateX(70px);
}

.whats-new-art:not([data-static]) {
  --loop: 10s cubic-bezier(0.16, 1, 0.3, 1) infinite;
}
.whats-new-art:not([data-static]) .art-mover {
  animation: art-move var(--loop);
}
.whats-new-art:not([data-static]) .art-ring-first {
  animation: art-ring-first var(--loop);
}
.whats-new-art:not([data-static]) .art-ring-second {
  animation: art-ring-second var(--loop);
}
.whats-new-art:not([data-static]) .art-card-square {
  animation: art-card-square var(--loop);
}
.whats-new-art:not([data-static]) .art-face-square {
  animation: art-face-square var(--loop);
}
.whats-new-art:not([data-static]) .art-icon-first {
  animation: art-icon-first var(--loop);
}
.whats-new-art:not([data-static]) .art-card-wide {
  animation: art-card-wide var(--loop);
}
.whats-new-art:not([data-static]) .art-face-wide {
  animation: art-face-wide var(--loop);
}
.whats-new-art:not([data-static]) .art-icon-second {
  animation: art-icon-second var(--loop);
}

@keyframes art-move {
  0%, 15% { transform: none; }
  22%, 43% { transform: translate(var(--first-x), var(--first-y)); }
  48%, 65% { transform: none; }
  72%, 93% { transform: translate(var(--second-x), var(--second-y)); }
  98%, 100% { transform: none; }
}
@keyframes art-ring-first {
  0%, 3% { opacity: 0; transform: scale(1.15); }
  7%, 14% { opacity: 1; transform: none; }
  17%, 100% { opacity: 0; transform: none; }
}
@keyframes art-ring-second {
  0%, 53% { opacity: 0; transform: scale(1.15); }
  57%, 64% { opacity: 1; transform: none; }
  67%, 100% { opacity: 0; transform: none; }
}
@keyframes art-card-square {
  0%, 15% { opacity: 0; transform: translate(7px, 1px) scale(0.3538); }
  22%, 43% { opacity: 1; transform: none; }
  48%, 100% { opacity: 0; transform: translate(7px, 1px) scale(0.3538); }
}
@keyframes art-face-square {
  0%, 21% { opacity: 0; }
  26%, 42% { opacity: 1; }
  45%, 100% { opacity: 0; }
}
@keyframes art-icon-first {
  0%, 15% { transform: none; }
  22%, 43% { transform: translate(3px, 8px) scale(0.4348); }
  48%, 100% { transform: none; }
}
@keyframes art-card-wide {
  0%, 65% { opacity: 0; transform: translate(7px, 1px) scale(0.3538, 0.7667); }
  72%, 93% { opacity: 1; transform: none; }
  98%, 100% { opacity: 0; transform: translate(7px, 1px) scale(0.3538, 0.7667); }
}
@keyframes art-face-wide {
  0%, 70% { opacity: 0; }
  75%, 91% { opacity: 1; }
  94%, 100% { opacity: 0; }
}
@keyframes art-icon-second {
  0%, 15% { transform: none; }
  22%, 43% { transform: translateX(70px); }
  48%, 65% { transform: none; }
  72%, 93% { transform: translate(2px, 7px) scale(0.3478); }
  98%, 100% { transform: none; }
}
</style>

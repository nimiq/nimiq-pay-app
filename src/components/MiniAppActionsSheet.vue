<script setup lang="ts">
import type { WidgetSize } from '@/lib/mini-app-widgets'
import type { MiniAppMenuContext } from '@/stores/mini-apps'
import { Browser } from '@capacitor/browser'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { Share } from '@capacitor/share'
import { useBackButton } from '@ionic/vue'
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'
import { computed, onBeforeUnmount, watch } from 'vue'
import FlagIcon from '@/components/icons/flag.vue'
import PenIcon from '@/components/icons/pen.vue'
import RemoveIcon from '@/components/icons/remove.vue'
import ShareIcon from '@/components/icons/share.vue'
import { i18n } from '@/i18n/i18n-setup'
import { miniAppOpenDeeplink } from '@/lib/mini-app-deeplink'
import { applyIconFallback, MINI_APP_FALLBACK_ICON as FALLBACK_ICON, WIDGET_ICON_ATTRS } from '@/lib/mini-app-icons'
import { WIDGET_SIZES } from '@/lib/mini-app-widgets'

const props = defineProps<{
  open: boolean
  context: MiniAppMenuContext | null
}>()

const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
  (e: 'remove'): void
  (e: 'size', size: WidgetSize): void
  (e: 'removeWidget'): void
  (e: 'useNewName'): void
  (e: 'stopSharing'): void
  (e: 'usePermissions'): void
}>()

const widgetSizes = computed(() => WIDGET_SIZES.filter(size => props.context?.widget?.sizes.includes(size)))
// Literal calls, so the i18n extraction finds every size name.
const sizeLabels = computed<Record<WidgetSize, string>>(() => ({ icon: i18n.t('Icon'), small: i18n.t('Small'), medium: i18n.t('Medium'), large: i18n.t('Large') }))

// Reka's sheet only knows Escape; Android's back button goes to Ionic, ahead of any modal underneath while open.
const { unregister: unregisterBack } = useBackButton(110, (next) => {
  if (props.open)
    close()
  else
    next()
})
onBeforeUnmount(unregisterBack)

function close() {
  emit('update:open', false)
}

function onShare() {
  if (props.context) {
    const { name, url } = props.context.app
    Share.share({
      title: name,
      text: i18n.t('Check out {name}! You can try this Mini App in Nimiq Pay.', { name }),
      url: miniAppOpenDeeplink(url),
    }).catch(() => {}) // user dismissing the share sheet rejects; not an error
  }
  close()
}

function onReport() {
  if (props.context?.reportUrl)
    void Browser.open({ url: props.context.reportUrl, toolbarColor: '#0582CA' })
  close()
}

function onRemove() {
  emit('remove')
  close()
}

function onSize(size: WidgetSize) {
  emit('size', size)
  close()
}

function onUseNewName() {
  emit('useNewName')
  close()
}

function onUsePermissions() {
  emit('usePermissions')
  close()
}

function onStopSharing() {
  emit('stopSharing')
  close()
}

function onRemoveWidget() {
  emit('removeWidget')
  close()
}

// Color tokens differ per row; the shared layout classes live on the button in the template.
const actions = computed(() => {
  const context = props.context
  if (!context)
    return []
  return [
    ...(context.shareable === false
      ? []
      : [{ testid: 'mini-app-share-action', label: i18n.t('Share'), icon: ShareIcon, classes: 'text-space active:bg-space/[0.04] focus-visible:ring-sky', onClick: onShare }]),
    ...(context.reportUrl
      ? [{ testid: 'mini-app-report-action', label: i18n.t('Report'), icon: FlagIcon, classes: 'text-space active:bg-space/[0.04] focus-visible:ring-sky', onClick: onReport }]
      : []),
    ...(context.stoppedPermissions
      ? [{ testid: 'mini-app-share-again-action', label: i18n.t('Share your addresses again'), icon: ShareIcon, classes: 'text-space active:bg-space/[0.04] focus-visible:ring-sky', onClick: onUsePermissions }]
      : []),
    ...(context.sharesAddresses
      ? [{ testid: 'mini-app-stop-sharing-action', label: i18n.t('Stop sharing your addresses'), icon: RemoveIcon, classes: 'text-space active:bg-space/[0.04] focus-visible:ring-sky', onClick: onStopSharing }]
      : []),
    ...(context.widget
      ? [{ testid: 'mini-app-remove-widget-action', label: i18n.t('Remove from Home'), icon: RemoveIcon, classes: 'text-cherry active:bg-cherry/[0.06] focus-visible:ring-cherry', onClick: onRemoveWidget }]
      : []),
    ...(context.removable
      ? [{ testid: 'mini-app-remove-action', label: i18n.t('Remove from Recently Viewed'), icon: RemoveIcon, classes: 'text-cherry active:bg-cherry/[0.06] focus-visible:ring-cherry', onClick: onRemove }]
      : []),
  ]
})

// What the Mini App changed and waits for the user, kept apart from the usual actions.
const updates = computed(() => {
  const context = props.context
  if (!context)
    return []
  return [
    ...(context.newName
      ? [{ testid: 'mini-app-use-new-name-action', label: i18n.t('Use the new name: {name}', { name: context.newName }), icon: PenIcon, onClick: onUseNewName }]
      : []),
    ...(context.newPermissions
      ? [{ testid: 'mini-app-new-permissions-action', label: i18n.t('Allow sending your addresses'), icon: PenIcon, onClick: onUsePermissions }]
      : []),
  ]
})

// Light tap when the sheet appears, matching SwipeToDeleteRow's haptic vocabulary.
watch(() => props.open, (isOpen) => {
  if (isOpen)
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => {})
})
</script>

<template>
  <DialogRoot :open="open" @update:open="(v) => emit('update:open', v)">
    <DialogPortal>
      <!-- z-index inline: variables.css pushes every `body>div:not(#app)` (camera-preview rule)
           to z -100 with id-level specificity, which beats utility classes on portaled elements. -->
      <DialogOverlay class="mini-app-sheet-overlay fixed inset-0 bg-[#0D102C]/40" :style="{ zIndex: 99998 }" />
      <DialogContent
        class="mini-app-sheet fixed inset-x-0 bottom-0 mx-auto w-full max-w-md rounded-t-2xl bg-white px-4 pt-2 shadow outline-none"
        :class="{ 'max-h-[calc(100dvh-var(--ion-safe-area-top)-1rem)] overflow-y-auto': context?.widget }"
        :style="{ zIndex: 99999, paddingBottom: 'max(env(safe-area-inset-bottom), 1rem)' }"
      >
        <div class="mx-auto mt-1 mb-3 h-1 w-9 rounded-full bg-ash" />

        <template v-if="context">
          <div class="flex items-center gap-3 px-2 pb-3">
            <img
              :src="context.app.icon || FALLBACK_ICON"
              :alt="context.app.name"
              class="w-10 h-10 rounded-full object-contain bg-white/10 p-1 shrink-0"
              loading="lazy"
              decoding="async"
              v-bind="context.widget ? WIDGET_ICON_ATTRS : { referrerpolicy: 'no-referrer', onError: (event: Event) => applyIconFallback(event, context!.app.url) }"
            >
            <div class="flex min-w-0 flex-col">
              <DialogTitle :dir="context.widget ? 'auto' : undefined" class="text-lg font-semibold text-space break-words">
                {{ context.app.name }}
              </DialogTitle>
              <p v-if="context.widget?.name" data-testid="mini-app-widget-name" dir="auto" class="text-sm font-semibold text-space break-words">
                {{ context.widget.name }}
              </p>
              <p v-if="context.address" data-testid="mini-app-address" dir="auto" class="text-sm text-space/60 break-words">
                {{ context.address }}
              </p>
            </div>
          </div>
          <DialogDescription class="sr-only">
            {{ $t('Actions for {name}', { name: context.widget?.name ?? context.app.name }) }}
          </DialogDescription>

          <div v-if="updates.length" data-testid="mini-app-updates" class="mb-3 flex flex-col rounded-xl bg-sky/[0.08] p-1">
            <p class="px-3 pt-2 pb-1 text-xs font-bold uppercase tracking-wider text-sky">
              {{ $t('Waiting for you') }}
            </p>
            <div class="flex flex-col divide-y divide-sky/10">
              <button
                v-for="update in updates"
                :key="update.testid"
                type="button"
                :data-testid="update.testid"
                class="flex items-center gap-3 w-full min-h-[56px] px-3 rounded-lg text-left text-lg font-semibold text-space transition-colors active:bg-sky/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky"
                @click="update.onClick"
              >
                <component :is="update.icon" class="w-6 h-6 shrink-0 text-sky" />
                <span>{{ update.label }}</span>
              </button>
            </div>
          </div>

          <div v-if="context.widget && widgetSizes.length > 1" data-testid="mini-app-widget-size" class="flex flex-col items-start gap-2 px-2 pb-3">
            <span class="text-lg font-semibold text-space">{{ $t('Size') }}</span>
            <div class="-me-2 flex flex-wrap gap-x-1 gap-y-3 rounded-[1.25rem] bg-space/[0.06] p-1" role="group" :aria-label="$t('Widget size')">
              <button
                v-for="size in widgetSizes"
                :key="size"
                type="button"
                :data-testid="`mini-app-widget-size-${size}`"
                :aria-pressed="size === context.widget.size"
                class="relative rounded-full px-3 py-1.5 text-sm font-bold before:absolute before:inset-x-0 before:content-[''] before:-inset-y-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky"
                :class="size === context.widget.size ? 'bg-white text-space shadow' : 'text-space/60'"
                @click="onSize(size)"
              >
                {{ sizeLabels[size] }}
              </button>
            </div>
          </div>
          <div class="flex flex-col divide-y divide-ash">
            <button
              v-for="action in actions"
              :key="action.testid"
              type="button"
              :data-testid="action.testid"
              class="flex items-center gap-3 w-full min-h-[56px] px-2 rounded-lg text-left text-lg font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2"
              :class="action.classes"
              @click="action.onClick"
            >
              <component :is="action.icon" class="w-6 h-6 shrink-0" />
              <span>{{ action.label }}</span>
            </button>
          </div>

          <DialogClose as-child>
            <button
              type="button"
              class="mt-3 w-full rounded-full bg-space/[0.06] py-3 text-base font-bold text-space transition-colors active:bg-space/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky"
            >
              {{ $t('Cancel') }}
            </button>
          </DialogClose>
        </template>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
/* Reka's Presence waits for these keyframe animations before unmounting on close. */
.mini-app-sheet-overlay[data-state="open"] {
  animation: mini-app-sheet-fade-in 200ms ease-out;
}
.mini-app-sheet-overlay[data-state="closed"] {
  animation: mini-app-sheet-fade-out 180ms ease-in;
}
.mini-app-sheet[data-state="open"] {
  animation: mini-app-sheet-slide-up 250ms cubic-bezier(0.16, 1, 0.3, 1);
}
.mini-app-sheet[data-state="closed"] {
  animation: mini-app-sheet-slide-down 200ms cubic-bezier(0.16, 1, 0.3, 1);
}

@keyframes mini-app-sheet-fade-in {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes mini-app-sheet-fade-out {
  from { opacity: 1; }
  to { opacity: 0; }
}
@keyframes mini-app-sheet-slide-up {
  from { transform: translateY(100%); }
  to { transform: translateY(0); }
}
@keyframes mini-app-sheet-slide-down {
  from { transform: translateY(0); }
  to { transform: translateY(100%); }
}

/* Reduced motion: cross-fade only, no vertical travel. */
@media (prefers-reduced-motion: reduce) {
  .mini-app-sheet[data-state="open"] {
    animation: mini-app-sheet-fade-in 150ms ease-out;
  }
  .mini-app-sheet[data-state="closed"] {
    animation: mini-app-sheet-fade-out 150ms ease-in;
  }
}
</style>

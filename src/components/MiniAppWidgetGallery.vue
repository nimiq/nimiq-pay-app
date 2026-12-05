<script setup lang="ts">
import type { WidgetDefinition, WidgetSize } from '@/lib/mini-app-widgets'
import type { WidgetRefusal } from '@/stores/mini-app-widgets'
import { IonButton, IonSkeletonText } from '@ionic/vue'
import { storeToRefs } from 'pinia'
import { computed, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import AddWidgetsPill from '@/components/AddWidgetsPill.vue'
import MiniAppWidget from '@/components/MiniAppWidget.vue'
import { useToast } from '@/composables/useToast'
import { i18n } from '@/i18n/i18n-setup'
import { requestUserConfirmation } from '@/lib/mini-app-confirmation'
import { WIDGET_ICON_ATTRS } from '@/lib/mini-app-icons'
import { localizeDefinition, WIDGET_GRID_CLASS, WIDGET_LIMITS, WIDGET_SIZES } from '@/lib/mini-app-widgets'
import { safeOrigin } from '@/lib/url-safety'
import { useApp } from '@/stores/app'
import { useFeatureFlags } from '@/stores/feature-flags'
import { useMiniAppWidgets } from '@/stores/mini-app-widgets'
import { useMiniApps } from '@/stores/mini-apps'

const { active } = defineProps<{ active: boolean }>()
const emit = defineEmits<{ browse: [] }>()

const widgets = useMiniAppWidgets()
const { recentlyViewedDApps } = storeToRefs(useMiniApps())
const toast = useToast()
const app = useApp()
// Try again leaves with its message, and focus with it unless moved here.
const heading = useTemplateRef<HTMLElement>('heading')

// Only on request: listing the catalog by itself would contact all its sites whenever the gallery opens.
const lookedInCatalog = ref(false)
const catalog = computed(() => widgets.catalogScopes())
const recentScopes = computed(() => widgets.galleryScopesFor([...new Set(recentlyViewedDApps.value.map(dapp => safeOrigin(dapp.url, '')).filter(Boolean))]))
const scopes = computed(() => lookedInCatalog.value ? [...new Set([...recentScopes.value, ...catalog.value])] : recentScopes.value)
const canLookInCatalog = computed(() => !lookedInCatalog.value && catalog.value.some(scope => !recentScopes.value.includes(scope)))

watch(() => active, (isActive) => {
  if (isActive)
    void useFeatureFlags().refreshBlockedWidgetOrigins()
}, { immediate: true })

async function load(list: string[]) {
  await widgets.loadGallery(list)
  if (active)
    void widgets.loadPreviewImages(list)
}

// Joined: the list is built again with every search a launch records.
watch([() => active, () => scopes.value.join('\n')], ([isActive]) => {
  if (!isActive) {
    widgets.clearPreviewImages()
    return
  }
  void load(scopes.value)
}, { immediate: true })

const isLoading = computed(() => scopes.value.some(scope => widgets.galleryFiles.get(scope) === 'loading'))
const isUnreachable = computed(() => scopes.value.some(scope => widgets.isGalleryUnreachable(scope)))

// Literal calls, so the i18n extraction finds every size name and refusal.
const sizeLabels = computed<Record<WidgetSize, string>>(() => ({ icon: i18n.t('Icon'), small: i18n.t('Small'), medium: i18n.t('Medium'), large: i18n.t('Large') }))
const refusals = computed<Record<WidgetRefusal, string>>(() => ({
  // Only when the switch for everyone lands while the gallery is open.
  disabled: i18n.t('Widgets are paused for now.'),
  cannot_serve: i18n.t('Widgets of this Mini App are not available'),
  blocked: i18n.t('Widgets of this Mini App are not available'),
  unreadable: i18n.t('Home widgets cannot be changed right now. Please try again later.'),
  home_full: i18n.t('Home holds at most {count} widgets', { count: WIDGET_LIMITS.widgetsOnHome }),
  mini_app_limit: i18n.t('A Mini App can have at most {count} widgets on Home', { count: WIDGET_LIMITS.widgetsPerMiniApp }),
}))

const sections = computed(() => scopes.value.flatMap((scope) => {
  const file = widgets.galleryFiles.get(scope)
  if (!file || file === 'loading' || !file.widgets.length)
    return []
  const items = file.widgets.map((definition) => {
    const { name, description } = localizeDefinition(definition, app.language)
    return {
      definition,
      name,
      description,
      sizes: WIDGET_SIZES.filter(size => definition.sizes.includes(size)).map(size => sizeLabels.value[size]).join(' · '),
      view: widgets.previewView(scope, definition),
      onHome: widgets.isOnHome(scope, definition.id),
    }
  })
  return [{ scope, items }]
}))
const foundNoMore = computed(() => lookedInCatalog.value && !isLoading.value && !isUnreachable.value && sections.value.every(section => recentScopes.value.includes(section.scope)))

// Closing the modal unmounts this without `active` turning false.
onUnmounted(() => widgets.clearPreviewImages())

let asking = false

async function add(scope: string, definition: WidgetDefinition) {
  const permissions = definition.permissions ?? []
  if (permissions.length && !widgets.addRefusal(scope)) {
    if (asking)
      return
    asking = true
    const confirmed = await requestUserConfirmation({ type: 'widget', url: scope, ...widgets.consentFor(scope, definition) }).finally(() => asking = false)
    if (!confirmed)
      return
  }
  const refusal = widgets.add(scope, definition, permissions, 'gallery')
  if (refusal)
    toast.setToast({ message: refusals.value[refusal], type: 'error' })
}
</script>

<template>
  <div class="flex min-h-full w-full flex-col gap-6 px-6 pb-8 text-left" data-testid="mini-app-widget-gallery">
    <div class="flex flex-col gap-1">
      <p ref="heading" data-testid="gallery-heading" tabindex="-1" class="text-2xl font-bold">
        {{ $t('Widgets') }}
      </p>
      <p v-if="sections.length" data-testid="gallery-contact-notice" class="text-sm text-space/60">
        {{ $t('Widgets from Mini Apps may contact their site regularly to stay up to date.') }}
      </p>
    </div>

    <section v-for="section in sections" :key="section.scope" class="flex flex-col gap-3" :data-testid="`gallery-app-${section.scope}`">
      <div class="flex min-w-0 items-center gap-2">
        <img :src="section.items[0]!.view.appIcon" alt="" class="size-6 shrink-0 rounded-full object-contain" v-bind="WIDGET_ICON_ATTRS">
        <div class="flex min-w-0 flex-col">
          <p dir="auto" class="text-lg font-bold text-space break-words">
            {{ section.items[0]!.view.appName }}
          </p>
          <p v-if="section.items[0]!.view.appAddress" :data-testid="`gallery-address-${section.scope}`" dir="auto" class="text-sm text-space/60 break-words">
            {{ section.items[0]!.view.appAddress }}
          </p>
        </div>
      </div>
      <div v-for="item in section.items" :key="item.definition.id" class="flex flex-col gap-3 rounded-md bg-space/[0.04] p-3">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <p dir="auto" class="truncate font-bold text-space">
              {{ item.name }}
            </p>
            <p v-if="item.description" dir="auto" class="text-sm text-space/60">
              {{ item.description }}
            </p>
            <p class="text-xs text-space/50">
              {{ item.sizes }}
            </p>
            <p v-if="item.definition.permissions?.length" :data-testid="`gallery-permissions-${item.definition.id}`" class="mt-1 text-xs text-space/70">
              {{ $t('Sends your addresses to its site with every refresh') }}
            </p>
          </div>
          <button
            type="button"
            :data-testid="`gallery-add-${item.definition.id}`"
            :disabled="item.onHome"
            :aria-label="item.onHome ? undefined : $t('Add {name} to Home', { name: item.name })"
            class="relative shrink-0 rounded-full px-4 py-1.5 before:absolute before:inset-x-0 before:-inset-y-1.5 before:content-[''] text-sm font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky"
            :class="item.onHome ? 'bg-space/[0.06] text-space/50' : 'bg-sky text-white active:bg-sky/80'"
            @click="add(section.scope, item.definition)"
          >
            {{ item.onHome ? $t('On Home') : $t('Add') }}
          </button>
        </div>
        <div :class="WIDGET_GRID_CLASS">
          <MiniAppWidget :view="item.view" preview />
        </div>
      </div>
    </section>

    <div v-if="isLoading" data-testid="gallery-loading" class="flex flex-col gap-3">
      <IonSkeletonText :animated="true" class="h-5 w-1/3 rounded" />
      <IonSkeletonText :animated="true" class="h-24 w-full rounded-md" />
    </div>

    <!-- Always there, so screen readers announce what appears in it; empty, it takes no gap. -->
    <div role="status" class="flex flex-col gap-6 empty:-mt-6">
      <div v-if="isUnreachable" data-testid="gallery-unreachable" class="flex flex-col items-center text-center">
        <p class="text-sm text-space/60">
          {{ $t('Some Mini Apps couldn\'t be reached. Try again later.') }}
        </p>
        <IonButton data-testid="gallery-retry" class="mt-4 min-h-11" @click="heading?.focus(); widgets.retryGallery(scopes).then(() => load(scopes))">
          {{ $t('Try again') }}
        </IonButton>
      </div>

      <p v-if="!lookedInCatalog" class="text-center text-sm text-space/60">
        {{ $t('Mini Apps with widgets appear here once you\'ve opened them.') }}
      </p>
      <p v-else-if="foundNoMore" data-testid="gallery-none-found" class="text-center text-sm text-space/60">
        {{ $t('No other Mini Apps offer widgets yet') }}
      </p>
    </div>

    <AddWidgetsPill v-if="canLookInCatalog" data-testid="gallery-find-more" @click="lookedInCatalog = true">
      {{ $t('Find widgets from more Mini Apps') }}
    </AddWidgetsPill>

    <AddWidgetsPill v-if="!isLoading && !sections.length" data-testid="gallery-browse" @click="emit('browse')">
      {{ $t('Browse Mini Apps') }}
    </AddWidgetsPill>
  </div>
</template>

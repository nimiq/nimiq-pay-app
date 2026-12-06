<script setup lang="ts">
import type { WidgetView } from '@/stores/mini-app-widgets'
import type { MiniAppMenuContext } from '@/stores/mini-apps'
import { useDocumentVisibility, useIntervalFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import MiniAppActionsSheet from '@/components/MiniAppActionsSheet.vue'
import MiniAppWidget from '@/components/MiniAppWidget.vue'
import { requestUserConfirmation } from '@/lib/mini-app-confirmation'
import { launchMiniApp } from '@/lib/mini-app-launcher'
import { shapeSize } from '@/lib/mini-app-widgets'
import { useApp } from '@/stores/app'
import { useLocks } from '@/stores/locks'
import { TICK_MS, useMiniAppWidgets } from '@/stores/mini-app-widgets'
import { useMiniApps } from '@/stores/mini-apps'

const widgets = useMiniAppWidgets()
const { active, views } = storeToRefs(widgets)
const { isAppInBackground, isHomeVisible } = storeToRefs(useLocks())
const documentVisibility = useDocumentVisibility()
const isShown = computed(() => isHomeVisible.value && !isAppInBackground.value && documentVisibility.value === 'visible')
const isActive = computed(() => active.value && views.value.length > 0 && isShown.value)

watch(isShown, (shown) => {
  if (shown)
    void widgets.readAgain()
})

watch(isActive, (on) => {
  if (on)
    void widgets.tick()
}, { immediate: true })
useIntervalFn(() => {
  if (isActive.value)
    void widgets.tick()
}, TICK_MS)

const menuView = ref<WidgetView>()
const menuOpen = ref(false)
const menuContext = computed<MiniAppMenuContext | null>(() => {
  const view = menuView.value
  if (!view)
    return null
  return {
    app: { name: view.appName, url: view.scope, icon: view.appIcon },
    address: view.appAddress,
    shareable: view.url !== undefined,
    reportUrl: useMiniApps().getMiniAppReportUrl(view.scope),
    removable: false,
    widget: { name: view.widgetName, size: view.size, sizes: view.sizes },
    newName: view.pendingAppName,
    sharesAddresses: view.sharesAddresses,
    newPermissions: view.pendingPermissions,
    stoppedPermissions: view.stoppedPermissions,
  }
})

function openMenu(view: WidgetView) {
  menuView.value = view
  menuOpen.value = true
}

async function allowPermissions(view: WidgetView) {
  const permissions = widgets.askablePermissions(view.scope, view.widgetId)
  if (!permissions.length)
    return
  if (await requestUserConfirmation({ type: 'widgetPermissions', url: view.scope, widgetName: widgets.widgetName(view.scope, view.widgetId) }))
    widgets.grantPermissions(view.scope, view.widgetId, permissions)
}

function open(view: WidgetView, url: string) {
  const app = useApp()
  // A widget's folder, path and query can be the user's: analytics get only its site.
  void launchMiniApp({ url, title: view.launchTitle, source: 'home_widget', icon: view.appIcon, language: app.language, userFiat: app.selectedFiat, analyticsUrl: `${new URL(view.scope).origin}/`, analyticsName: view.analyticsName })
}
</script>

<template>
  <section v-if="active && views.length" data-testid="home-widgets" class="flex flex-col gap-3">
    <h2 class="text-lg font-bold text-space">
      {{ $t('Widgets') }}
    </h2>
    <div class="grid auto-rows-[90px] grid-cols-4 gap-2.5">
      <MiniAppWidget
        v-for="view in views"
        :key="view.key"
        :view="view"
        :shape="view.size"
        :row-height="100"
        :style="{ gridColumn: `span ${shapeSize(view.size).w}`, gridRow: `span ${shapeSize(view.size).h}` }"
        @open="url => open(view, url)"
        @menu="openMenu(view)"
      />
    </div>
    <MiniAppActionsSheet
      v-model:open="menuOpen"
      :context="menuContext"
      @size="size => menuView && widgets.setSize(menuView.scope, menuView.widgetId, size)"
      @remove-widget="menuView && widgets.remove(menuView.scope, menuView.widgetId)"
      @use-permissions="menuView && allowPermissions(menuView)"
      @stop-sharing="menuView && widgets.revokePermissions(menuView.scope, menuView.widgetId)"
      @use-new-name="menuView?.pendingAppName && widgets.approveName(menuView.scope, menuView.pendingAppName)"
    />
  </section>
</template>

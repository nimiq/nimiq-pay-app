<script setup lang="ts">
import { App } from '@capacitor/app'
import { SystemBars, SystemBarsStyle } from '@capacitor/core'
import { ScreenOrientation } from '@capacitor/screen-orientation'
import { StatusBar, Style } from '@capacitor/status-bar'
import { EdgeToEdge } from '@capawesome/capacitor-android-edge-to-edge-support'
import { CameraPreview } from '@capgo/camera-preview'
import { alertController, IonApp, IonFab, IonFabButton, IonIcon, IonRouterOutlet, modalController, useBackButton, useIonRouter } from '@ionic/vue'
import { onLongPress } from '@vueuse/core'
import { ExtendedDialog } from 'capacitor-extended-dialog'
import { bugOutline } from 'ionicons/icons'
import { storeToRefs } from 'pinia'
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import NetworkOverrideBadge from '@/components/NetworkOverrideBadge.vue'
import { useDecrypt } from '@/composables/useDecrypt'
import { useDevice } from '@/composables/useDevice'
import { useLogger } from '@/composables/useLogger'
import { Modal, useModal } from '@/composables/useModal'
import { trackCurrentAppOpen } from '@/lib/analytics'
import { DEFERRED_DEEPLINK_HELD_AT_KEY, DEFERRED_DEEPLINK_KEY, DEFERRED_DEEPLINK_PAGE_KEY, PAGE_LOAD_ID, RELOADED_AFTER_BACKGROUND_KEY, shouldPreserveMiniAppSession, shouldReloadAppAfterBackground, takeDeferredDeepLink } from '@/lib/app-resume'
import { isDev } from '@/lib/index'
import { isMockEnabled } from '@/lib/mock-mode'
import { useApp } from '@/stores/app'
import { useConn } from '@/stores/conn'
import { useFeatureFlags } from '@/stores/feature-flags'
import { useLocks } from '@/stores/locks'

const logger = useLogger('App.vue')
const router = useRouter()
const ionRouter = useIonRouter()

const devFabRef = ref<HTMLElement | null>(null)
const isDevFabHidden = ref(false)
onLongPress(
  devFabRef,
  () => { isDevFabHidden.value = true },
  { modifiers: { prevent: true }, delay: 3 * 1e3 },
)

onMounted(async () => {
  // The native loading sheet survives a webview reload. Native builds without this method reject.
  ExtendedDialog.dismissLoading().catch(() => {})

  try {
    const { version, build } = await App.getInfo()
    logger.log(`Nimiq Pay v${version} (build ${build})`)
  }
  catch (error) {
    logger.error('Failed to get app version', error)
  }

  document.body.classList.remove('native-qr-scanner-modal-open')
  try {
    await CameraPreview.stop()
  }
  catch {}

  if (!useDevice().isWeb) {
    try {
      await StatusBar.setBackgroundColor({ color: '#F8F8F8' })
      await StatusBar.setStyle({ style: Style.Light })
      await SystemBars.setStyle({ style: SystemBarsStyle.Light })
      await EdgeToEdge.setStatusBarColor({ color: '#F8F8F8' })
      await EdgeToEdge.setNavigationBarColor({ color: '#FFFFFF' })
    }
    catch (error) {
      logger.error('Failed to set status bar style', error)
    }
  }

  if (!useDevice().isWeb) {
    try {
      await ScreenOrientation.lock({ orientation: 'portrait' })
    }
    catch (error) {
      logger.error('Failed to lock screen orientation', error)
    }
  }
})

let lastPauseTimestamp = 0
// Stays true until the page reloads: InAppBrowser.close() fires its own pause/resume on Android,
// and those later resumes must not start sync on the page being torn down
let isReloadingAfterResume = false
// The resume that reloaded this page stopped before its flag reload, and nothing else fetches the flags at a page start.
if (sessionStorage.getItem(RELOADED_AFTER_BACKGROUND_KEY)) {
  sessionStorage.removeItem(RELOADED_AFTER_BACKGROUND_KEY)
  void useFeatureFlags().reloadFlags({ force: true })
}

const { unregister: unregisterRootBack } = useBackButton(-1, async (processNextHandler) => {
  if (ionRouter.canGoBack() || await modalController.getTop() || await alertController.getTop())
    return processNextHandler()
  await App.minimizeApp()
})
onBeforeUnmount(unregisterRootBack)

App.addListener('appUrlOpen', async (event) => {
  // Hold a link that wakes the app until resume decides on the reload (iOS fires appUrlOpen first). The
  // reload drops every plugin listener (Capacitor resets the bridge on navigation), so a Mini App launched
  // on this page never reports it loaded and gets closed.
  const hasWallet = useDevice().isWeb ? useDecrypt().hasPin() : useConn().dbExists
  const waitsForPin = hasWallet && !useDecrypt().decrypted.value
  if (isReloadingAfterResume || lastPauseTimestamp !== 0 || waitsForPin) {
    logger.log('Deeplink held until resume or unlock')
    sessionStorage.setItem(DEFERRED_DEEPLINK_KEY, event.url)
    sessionStorage.setItem(DEFERRED_DEEPLINK_PAGE_KEY, PAGE_LOAD_ID)
    sessionStorage.setItem(DEFERRED_DEEPLINK_HELD_AT_KEY, String(Date.now()))
    return
  }
  const { handleDeepLink } = await import('@/lib/deep-link')
  await handleDeepLink(event)
})
App.addListener('pause', () => {
  const { isAppInBackground } = storeToRefs(useLocks())
  lastPauseTimestamp = Date.now()
  isAppInBackground.value = true
})

App.addListener('resume', async () => {
  if (isReloadingAfterResume)
    return
  const { reopenMiniAppWebviewAfterResume } = storeToRefs(useApp())
  const now = Date.now()
  const timeInBackground = now - lastPauseTimestamp
  logger.log(`App resumed, time in background: ${timeInBackground / 1000}s`)
  if (shouldReloadAppAfterBackground(lastPauseTimestamp, now)) {
    isReloadingAfterResume = true
    logger.log('Reloading app after being in background for more than 2 minutes')
    await logger.forceSaveToFile()

    const { closeActiveMiniApp, getActiveMiniAppSession, hideActiveMiniApp } = await import('@/composables/useMiniAppHost')
    const { clearSession, saveSession } = await import('@/composables/useMiniAppSession')
    const activeSession = getActiveMiniAppSession()
    const preserveSession = shouldPreserveMiniAppSession({
      hasActiveMiniAppSession: !!activeSession,
      reopenMiniAppWebviewAfterResume: reopenMiniAppWebviewAfterResume.value,
    })

    if (preserveSession && activeSession) {
      try {
        await hideActiveMiniApp()
        saveSession(activeSession)
        logger.log('Mini-app webview hidden, session saved for reconnection after PIN')
      }
      catch (err) {
        logger.error('Failed to hide webview, falling back to close:', err)
        await clearSession()
        try {
          await closeActiveMiniApp()
        }
        catch {}
      }
    }
    else {
      await clearSession()
      if (activeSession && !reopenMiniAppWebviewAfterResume.value)
        logger.log('Mini-app webview auto-reopen disabled, closing webview on app reload')
      try {
        await closeActiveMiniApp()
      }
      catch {}
    }

    lastPauseTimestamp = 0
    sessionStorage.setItem(RELOADED_AFTER_BACKGROUND_KEY, '1')
    // go(0) only schedules the reload; stop here so resume sync doesn't run on the dying page
    router.go(0)
    return
  }
  lastPauseTimestamp = 0
  const heldDeepLink = useDecrypt().decrypted.value ? takeDeferredDeepLink() : null
  if (heldDeepLink) {
    void import('@/lib/deep-link')
      .then(({ handleDeepLink }) => handleDeepLink({ url: heldDeepLink.url }))
      .catch(err => logger.error('Held deeplink failed:', err))
  }
  const { useRemoteSignerApi } = await import('@/composables/useApi')
  const { useNimiqNetwork } = await import('@/stores/nimiq-network')
  const { height: localHeight } = storeToRefs(useNimiqNetwork())
  const { isAppStarting, isAppInBackground } = storeToRefs(useLocks())
  isAppInBackground.value = false

  if (isAppStarting.value)
    return
  // Flags may change while backgrounded. Before any wait: Home's tick starts now, and its own reload would come first.
  void useFeatureFlags().reloadFlags({ force: true })

  trackCurrentAppOpen('resume')

  if (useDecrypt().decrypted.value) {
    const { useTransactions } = await import('@/stores/transactions')
    const { useSync } = await import('@/stores/sync')
    await useTransactions().refreshFromDb()
    void useSync().updateTransactionHistory()
  }

  const { getStatus } = useRemoteSignerApi()
  const { data, hasError } = await getStatus()
  if (hasError)
    return
  const { blockHeight: remoteHeight } = data

  logger.log('App resumed', { localHeight: localHeight.value, remoteHeight })
  if (localHeight.value < remoteHeight - Nimiq.Policy.BLOCKS_PER_BATCH) {
    logger.log('Local height is behind remote height, reconnecting...')
    useNimiqNetwork().reconnect()
  }
})
</script>

<template>
  <IonApp>
    <IonRouterOutlet />
    <NetworkOverrideBadge />
    <IonFab v-if="isDev && !isDevFabHidden && !isMockEnabled" slot="fixed" horizontal="end" vertical="bottom" style="z-index: 999999;">
      <IonFabButton ref="devFabRef" @click="useModal().showModal(Modal.Dev, { isOnTop: true })">
        <IonIcon :icon="bugOutline" />
      </IonFabButton>
    </IonFab>
  </IonApp>
</template>

<style>
ion-toolbar {
  --background: transparent;
}

input.pin {
  font-size: 40px;
  letter-spacing: clamp(10px, 8vw, 10rem);
  @apply w-full border-0 outline-none text-center caret-transparent ml-8;
}

input.phone {
  font-size: 20px;
}

.ios ion-modal {
  --border-radius: 20px;
}

.md ion-modal {
  --border-radius: 20px 20px 0 0;
}

ion-modal ion-toolbar {
    --border-color: transparent;
    --background: var(--ion-background-color, #fff);
}

.sc-ion-buttons-md-s ion-button,
.sc-ion-buttons-ios-s ion-button {
  --padding-top: 9px;
  --padding-bottom: 10px;
  --padding-start: 12px;
  --padding-end: 12px;
}

ion-button {
  --border-radius: 10rem !important;
  --padding-start: 12px;
  --padding-end: 12px;
  --padding-top: 22px;
  --padding-bottom: 22px;
  @apply uppercase font-bold;
}

ion-button:not(.button-clear){
  --background: var(--radial-gradient-light-blue);
}

ion-back-button {
  @apply text-space/30;
}

ion-toast.notification-alert-toast{
  --background: #fff;
  --border-radius: 100px;
  --box-shadow: 0px 0px 4.12454px 0px rgba(31, 35, 72, 0.03), 0px 0px 12.51868px 0px rgba(31, 35, 72, 0.05), 0px 0px 32.00036px 0px rgba(31, 35, 72, 0.06), 0px 0px 80px 0px rgba(31, 35, 72, 0.07);
  --width: fit-content;
  --max-width: calc(100vw - 20px);
  padding-top: 100px;
}

ion-toast.notification-alert-toast::part(container){
  padding: 0 6px;
}

ion-toast.notification-alert-toast::part(icon) {
    width: 16px;
    height: 16px;
}

ion-toast.notification-alert-toast::part(message) {
    @apply text-black text-lg font-semibold;
}

ion-toast.notification-alert-toast::part(header) {
    @apply text-black text-[15px] font-bold leading-snug;
}

ion-toast.notification-alert-toast.two-line-alert-toast {
  --border-radius: 18px;
}

ion-toast.notification-alert-toast.two-line-alert-toast::part(content) {
  padding-top: 10px;
  padding-bottom: 10px;
}

ion-toast.notification-alert-toast.two-line-alert-toast::part(message) {
    @apply text-black/60 text-[13px] font-normal leading-snug;
}

body.scanner-active ion-app>:not(ion-modal) {
    display: none;
}

body.scanner-active ion-content, body.scanner-active .ion-page, body.scanner-active ion-modal {
    --background: none;
}

p, a, h1, h2, h3, h4, h5, h6 {
  @apply text-space;
}
</style>

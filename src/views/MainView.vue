<script setup lang="ts">
import type { PaymentRequestData } from '@/lib/flows/steps.types'
import { App } from '@capacitor/app'
import { Clipboard } from '@capacitor/clipboard'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { IonPage, IonRouterOutlet, IonTabs } from '@ionic/vue'
import { refDebounced, refThrottled, until, useEventListener, useSwipe } from '@vueuse/core'
import { animate, motion, useMotionValue, useMotionValueEvent, useTransform } from 'motion-v'
import { storeToRefs } from 'pinia'
import { computed, defineAsyncComponent, markRaw, onMounted, onUnmounted, ref, watch, watchEffect } from 'vue'
import { useRouter } from 'vue-router'
import AlertIcon from '@/components/icons/alert.vue'
import InfoIcon from '@/components/icons/info.vue'
import WorldIcon from '@/components/icons/WorldIcon.vue'
import PaymentRequestDetectedNotification from '@/components/PaymentRequestDetectedNotification.vue'
import StatusMessage from '@/components/StatusMessage.vue'
import TheHomeFooter from '@/components/TheHomeFooter.vue'
import { useDevice } from '@/composables/useDevice'
import { useLogger } from '@/composables/useLogger'
import { useNotifications } from '@/composables/useNotifications'
import { i18n } from '@/i18n/i18n-setup'
import { debounceDelay, debounceMaxWait, isMiniAppsEnabled, isTestnet } from '@/lib'
import { trackFundsProcessing, trackPaymentRequestDetected } from '@/lib/analytics'
import { Asset, Chain } from '@/lib/assets'
import { addressesEqual } from '@/lib/ethereum'
import { isMockEnabled } from '@/lib/mock-mode'
import { sleep } from '@/lib/utils'
import { useApp } from '@/stores/app'
import { useConn } from '@/stores/conn'
import { useFeatureFlags } from '@/stores/feature-flags'
import { useLocalWallet } from '@/stores/local-wallet'
import { useLocks } from '@/stores/locks'
import { useMyApps } from '@/stores/my-apps'
import { useNimiqNetwork } from '@/stores/nimiq-network'
import { usePoints } from '@/stores/points'
import { usePolygonUsdt } from '@/stores/polygon-usdt'
import { useRemoteSigner } from '@/stores/remote-signer'
import { useSync } from '@/stores/sync'
import { Rail } from '@/types/transactions'

const logger = useLogger('HomeView')

const router = useRouter()
const MyApps = defineAsyncComponent(() => import('@/components/MyApps.vue'))
const library = isMiniAppsEnabled ? useMyApps() : undefined
const showingApps = computed(() => !!library?.page)
watch(() => library?.pages.length, (count) => {
  if (library && count && library.page > count)
    library.page = count
})
const { isRemoteOk, isHtlcActive, remoteBalance, hasHtlcExpired } = storeToRefs(useRemoteSigner())
const { phoneNumberVerified, displayedPaymentRequests, activeAsset, isNimiqAsset, htlcThreshold, showAnimations } = storeToRefs(useApp())
const { isCryptocityPointsEnabled, isUsdtMaintenanceActive, usdtMaintenanceNotice } = storeToRefs(useFeatureFlags())
const { locked, dbExists } = storeToRefs(useConn())
const { pointsBalance } = storeToRefs(usePoints())
const { updatePointsBalance, updateTasks, updateStatus: updatePointsStatus } = usePoints()
const { consensus, isConsensusDelayed } = storeToRefs(useNimiqNetwork())
const { balance: polygonBalance, consensus: polygonConsensus } = storeToRefs(usePolygonUsdt())
const { isTransactionPending, hasPendingHtlcCreation, pendingHtlcCreationTransactions, htlcCanBeExtended, blocksUntilNextMacroBlock, htlcHistoryChecked, htlcCheckHoldStartedAt, lastFundsBlockReason } = storeToRefs(useSync())
const { isProcessingRemote, isSyncingWallets, isConsensusNeeded, isScannerActive } = storeToRefs(useLocks())
const { localBalance } = storeToRefs(useLocalWallet())

const homeOutlet = ref<InstanceType<typeof IonRouterOutlet>>()
const viewportWidth = useMotionValue(window.innerWidth)
const pageOffset = () => -(library?.page ?? 0) * viewportWidth.get()
const pagerOffset = useMotionValue(pageOffset())
const appsPanelX = useTransform([pagerOffset, viewportWidth], ([offset, width]: number[]) => Math.max(offset + width, 0))
const appsPagesX = useTransform([pagerOffset, viewportWidth], ([offset, width]: number[]) => Math.min(offset + width, 0))
const appsMounted = ref(false)
onMounted(() => setTimeout(() => appsMounted.value = true, 1500))
let swipe: { x: number, y: number, page: number, origin: number, locked: boolean, samples: { x: number, time: number }[], listeners: AbortController } | undefined
useMotionValueEvent(pagerOffset, 'change', (offset) => {
  if (homeOutlet.value)
    homeOutlet.value.$el.style.transform = offset ? `translate3d(${offset}px, 0, 0)` : ''
})

function settlePager(velocity = pagerOffset.getVelocity()) {
  const target = pageOffset()
  if (!showAnimations.value) {
    pagerOffset.jump(target)
    return
  }
  animate(pagerOffset, target, {
    type: 'spring',
    stiffness: 380,
    damping: 40,
    restDelta: 0.5,
    velocity,
  })
}
watch(() => library?.page, () => swipe?.locked || settlePager(), { flush: 'sync' })
useEventListener(window, 'resize', () => {
  viewportWidth.set(window.innerWidth)
  if (swipe?.locked)
    return
  pagerOffset.jump(pageOffset())
})

function endPageSwipe(page?: number, velocity?: number) {
  if (!swipe)
    return
  const { locked, listeners } = swipe
  listeners.abort()
  swipe = undefined
  if (!locked || !library)
    return
  if (page !== undefined)
    library.show(page, 'swipe')
  settlePager(velocity)
}

function startPageSwipe(event: TouchEvent) {
  endPageSwipe()
  if (!library || isScannerActive.value || event.touches.length !== 1)
    return
  if (event.composedPath().some(node => node instanceof HTMLElement && node.hasAttribute('data-no-page-swipe')))
    return
  const page = Math.max(0, Math.min(library.pages.length, Math.round(-pagerOffset.get() / viewportWidth.get())))
  swipe = { x: event.touches[0].clientX, y: event.touches[0].clientY, page, origin: 0, locked: false, samples: [], listeners: new AbortController() }
  const { signal } = swipe.listeners
  event.target?.addEventListener('touchend', event => finishPageSwipe(event as TouchEvent), { signal })
  event.target?.addEventListener('touchcancel', () => endPageSwipe(), { signal })
}

function movePageSwipe(event: TouchEvent) {
  if (!swipe || !library)
    return
  if ((event.target as Element).closest('[data-no-page-swipe]'))
    return endPageSwipe()
  const dx = event.touches[0].clientX - swipe.x
  const dy = event.touches[0].clientY - swipe.y
  if (!swipe.locked) {
    if (Math.hypot(dx, dy) < 4)
      return
    if (Math.abs(dx) <= Math.abs(dy) || !event.cancelable || event.composedPath().some(node => node instanceof HTMLElement
      && node.scrollWidth > node.clientWidth && ['auto', 'scroll'].includes(getComputedStyle(node).overflowX))) {
      return endPageSwipe()
    }
    pagerOffset.stop()
    swipe.origin = pagerOffset.get() - dx
    swipe.locked = true
    appsMounted.value = true
    // Ionic's tap-click clears the pressed state of .ion-activatable elements on this event
    document.dispatchEvent(new CustomEvent('ionGestureCaptured'))
  }
  event.preventDefault()
  swipe.samples = [...swipe.samples.filter(sample => event.timeStamp - sample.time < 100), { x: event.touches[0].clientX, time: event.timeStamp }]
  const min = -library.pages.length * viewportWidth.get()
  const offset = swipe.origin + dx
  pagerOffset.set(offset > 0 ? offset / 4 : offset < min ? min + (offset - min) / 4 : offset)
}

function finishPageSwipe(event: TouchEvent) {
  if (!swipe?.locked || !library || (event.target as Element).closest('[data-no-page-swipe]'))
    return endPageSwipe()
  const { page, samples } = swipe
  const first = samples.find(sample => event.timeStamp - sample.time < 100) ?? samples[0]
  const elapsed = event.timeStamp - first.time
  const velocity = elapsed > 0 ? (event.changedTouches[0].clientX - first.x) / elapsed * 1000 : 0
  const position = -pagerOffset.get() / viewportWidth.get()
  const target = Math.abs(velocity) > 300 ? (velocity < 0 ? Math.ceil(position) : Math.floor(position)) : Math.round(position)
  endPageSwipe(Math.max(0, page - 1, Math.min(library.pages.length, page + 1, target)), velocity)
}

const isFirstRender = ref(true)

const isNimPaymentDisabled = computed(() =>
  (pointsBalance.value === 0 && (!(isRemoteOk.value && isHtlcActive.value) || remoteBalance.value === 0)) || isProcessingRemote.value || isTransactionPending.value || hasHtlcExpired.value || htlcCanBeExtended.value,
)
const isUsdtPaymentDisabled = computed(() =>
  isUsdtMaintenanceActive.value || polygonBalance.value === 0 || isProcessingRemote.value || isTransactionPending.value,
)
const isPaymentDisabled = computed(() => isNimiqAsset.value ? isNimPaymentDisabled.value : isUsdtPaymentDisabled.value)

const isConsensusMessageShown = computed(() =>
  isNimiqAsset.value && consensus.value !== 'established' && (isConsensusDelayed.value || isConsensusNeeded.value || htlcCanBeExtended.value || hasHtlcExpired.value),
)
const isConsensusMessageShownDebounced = refThrottled(isConsensusMessageShown, debounceDelay)

const isProcessingFunds = computed(() =>
  ((remoteBalance.value > 0 || (localBalance.value > 0 && (remoteBalance.value === 0 || localBalance.value >= htlcThreshold.value))) && !isHtlcActive.value && !isSyncingWallets.value)
  || isProcessingRemote.value
  || hasPendingHtlcCreation.value,
)

const FUNDS_STUCK_MS = 2 * 60 * 1e3
function trackFundsProcessingState(state: 'stuck' | 'resolved', durationMs: number) {
  trackFundsProcessing(state, {
    duration_ms: durationMs,
    last_block_reason: lastFundsBlockReason.value,
    is_htlc_active: isHtlcActive.value,
    is_remote_ok: isRemoteOk.value,
    is_processing_remote: isProcessingRemote.value,
    has_local_balance: localBalance.value > 0,
    has_remote_balance: remoteBalance.value > 0,
    htlc_history_checked: htlcHistoryChecked.value === true,
    consensus: consensus.value,
    pending_htlc_creation_hashes: pendingHtlcCreationTransactions.value.map(tx => tx.transactionHash),
  })
}
watch(isProcessingFunds, (processing, _, onCleanup) => {
  if (!processing)
    return
  const startedAt = Date.now()
  let reported = false
  const timeout = setTimeout(() => {
    reported = true
    trackFundsProcessingState('stuck', Date.now() - startedAt)
  }, FUNDS_STUCK_MS)
  onCleanup(() => {
    clearTimeout(timeout)
    if (reported && !isProcessingFunds.value)
      trackFundsProcessingState('resolved', Date.now() - startedAt)
  })
}, { immediate: true })

const statusMessageText = ref('')
const statusMessageBgColor = ref('bg-[#F9EDE1]')
const statusMessageTextColor = ref('text-pumpkin')
const statusMessageIconColor = ref('text-pumpkin/60')
const statusMessageIcon = ref(markRaw(InfoIcon))
const isStatusMessageShown = ref(false)
watchEffect(async () => {
  if (isFirstRender.value)
    return

  if (!isNimiqAsset.value) {
    if (isUsdtMaintenanceActive.value) {
      statusMessageText.value = usdtMaintenanceNotice.value
      statusMessageBgColor.value = 'bg-[#F9EDE1]'
      statusMessageTextColor.value = 'text-pumpkin'
      statusMessageIconColor.value = 'text-pumpkin/60'
      statusMessageIcon.value = markRaw(InfoIcon)
      isStatusMessageShown.value = true
    }
    else if (isTestnet && !isMockEnabled) {
      statusMessageText.value = i18n.t('USDT is only available on mainnet. Switch to mainnet to use USDT.')
      statusMessageBgColor.value = 'bg-[#F9EDE1]'
      statusMessageTextColor.value = 'text-pumpkin'
      statusMessageIconColor.value = 'text-pumpkin/60'
      statusMessageIcon.value = markRaw(InfoIcon)
      isStatusMessageShown.value = true
    }
    else if (polygonConsensus.value !== 'established') {
      statusMessageText.value = i18n.t('Connecting to Polygon')
      statusMessageBgColor.value = 'bg-[#F9EDE1]'
      statusMessageTextColor.value = 'text-pumpkin'
      statusMessageIconColor.value = 'text-pumpkin/60'
      statusMessageIcon.value = markRaw(InfoIcon)
      isStatusMessageShown.value = true
    }
    else {
      isStatusMessageShown.value = false
    }
    return
  }

  if (!isRemoteOk.value) {
    await until(isRemoteOk).toBe(true, { timeout: 5000 })
    if (!isRemoteOk.value) {
      statusMessageText.value = i18n.t('Server not available')
      statusMessageBgColor.value = 'bg-[#F9EDE1]'
      statusMessageTextColor.value = 'text-pumpkin'
      statusMessageIconColor.value = 'text-pumpkin/60'
      statusMessageIcon.value = markRaw(AlertIcon)
      isStatusMessageShown.value = true
    }
  }
  else if (htlcCheckHoldStartedAt.value !== undefined && !htlcHistoryChecked.value) {
    statusMessageText.value = i18n.t('Checking your account')
    statusMessageBgColor.value = 'bg-[#F9EDE1]'
    statusMessageTextColor.value = 'text-pumpkin'
    statusMessageIconColor.value = 'text-pumpkin/60'
    statusMessageIcon.value = markRaw(InfoIcon)
    isStatusMessageShown.value = true
  }
  else if (isProcessingFunds.value) {
    statusMessageText.value = i18n.tc(
      'Processing funds… | Processing funds. Wait ~{blocks} second to pay. | Processing funds. Wait ~{blocks} seconds to pay.',
      blocksUntilNextMacroBlock.value,
      { blocks: blocksUntilNextMacroBlock.value },
    )
    statusMessageBgColor.value = 'bg-[#F9EDE1]'
    statusMessageTextColor.value = 'text-pumpkin'
    statusMessageIconColor.value = 'text-pumpkin/60'
    statusMessageIcon.value = markRaw(InfoIcon)
    isStatusMessageShown.value = true
  }
  else {
    return isStatusMessageShown.value = false
  }
})

const statusMessageBgColorDebounced = refDebounced(statusMessageBgColor, debounceDelay, { maxWait: debounceMaxWait })
const statusMessageTextColorDebounced = refDebounced(statusMessageTextColor, debounceDelay, { maxWait: debounceMaxWait })
const statusMessageIconColorDebounced = refDebounced(statusMessageIconColor, debounceDelay, { maxWait: debounceMaxWait })
const statusMessageIconDebounced = refDebounced(statusMessageIcon, debounceDelay, { maxWait: debounceMaxWait })
const isStatusMessageShownDebounced = refThrottled(isStatusMessageShown, debounceDelay)

const prNotificationRef = ref<HTMLDivElement | null>(null)
const detectedPaymentRequest = ref<string | null>('')
const detectedPaymentAsset = ref<Asset>()
function isDetectedPaymentDisabled(asset: Asset) {
  return asset === Asset.USDT ? isUsdtPaymentDisabled.value : isNimPaymentDisabled.value
}
const isMessageAboveFooter = computed(() => !!detectedPaymentRequest.value || (!showingApps.value && (isStatusMessageShownDebounced.value || isConsensusMessageShownDebounced.value)))
const { lengthX, isSwiping } = useSwipe(prNotificationRef, {
  threshold: 10,
  onSwipe: () => {
    if (lengthX.value > 0) {
      const distance = Math.abs(lengthX.value)
      prNotificationRef.value!.style.marginLeft = `-${distance}px`
      prNotificationRef.value!.style.opacity = `${1.25 - distance / prNotificationRef.value!.clientWidth}`
    }
    else {
      prNotificationRef.value!.style.marginLeft = '0'
      prNotificationRef.value!.style.opacity = '1'
    }
  },
  onSwipeEnd() {
    if (lengthX.value > 0 && (Math.abs(lengthX.value) / prNotificationRef.value!.clientWidth) >= 0.5) {
      prNotificationRef.value!.style.marginLeft = '-100%'
      prNotificationRef.value!.style.opacity = '0'
      detectedPaymentRequest.value = null
    }
    else {
      prNotificationRef.value!.style.marginLeft = '0'
      prNotificationRef.value!.style.opacity = '1'
    }
  },
})

if (import.meta.env.DEV) {
  watchEffect(() => {
    // eslint-disable-next-line no-console
    console.log('👛 Instant Pay Wallet', {
      Ready: isRemoteOk.value,
      Valid: isHtlcActive.value,
      Balance: remoteBalance.value,
    })
  })
}

watch(consensus, (value) => {
  if (value === 'established')
    isConsensusNeeded.value = false
})

watch([hasHtlcExpired], ([expired]) => {
  if (expired)
    isConsensusNeeded.value = true
  else if (consensus.value === 'established')
    isConsensusNeeded.value = false
}, { immediate: true })

async function isOwnRecipient({ recipient, chain }: PaymentRequestData) {
  if (chain === Chain.Polygon) {
    const ownEth = useLocalWallet().getEthAddress().data
    return !!ownEth && addressesEqual(recipient, ownEth)
  }
  if (chain === Chain.Nimiq) {
    const { localAddress: ownNim } = useLocalWallet()
    if (ownNim.toUserFriendlyAddress() === recipient)
      return true
    const ours = await useRemoteSigner().getOurRemoteSignerAddresses()
    return ours.has(recipient)
  }
  return false
}

const pendingPaymentRequests = new Map<string, boolean>()

async function getValidPaymentRequest(pr: string) {
  const { useStringParser } = await import('@/composables/useStringParser')
  const { isPaymentRequest, getPaymentRequestData } = useStringParser()
  if (!isPaymentRequest(pr))
    return
  const { data, error } = await getPaymentRequestData(pr)
  if (!error && data && !(await isOwnRecipient(data)))
    return data
}

function showDetectedPaymentRequest(pr: string, { asset = Asset.NIM, rail }: PaymentRequestData) {
  detectedPaymentAsset.value = rail === Rail.BitcoinLightning ? undefined : asset
  detectedPaymentRequest.value = pr
  if (detectedPaymentAsset.value === Asset.USDT && !isTestnet && !isMockEnabled)
    usePolygonUsdt().updateBalance().catch(error => logger.error('Error updating USDT balance for detected payment request:', error))
}

async function reportDetectedPaymentRequest(asset: Asset, active_asset: Asset) {
  const disabled = await until(() => isDetectedPaymentDisabled(asset)).toBe(false, { timeout: 10_000 })
  trackPaymentRequestDetected({ asset, active_asset, disabled })
}

async function detectPaymentRequest() {
  // iOS asks for paste permission on every read of another app's clipboard (APP-344)
  if (useDevice().isIOS)
    return
  try {
    const { type, value: pr } = await Clipboard.read()
    if (type !== 'text/plain' || !pr || displayedPaymentRequests.value.includes(pr))
      return
    const isValidated = pendingPaymentRequests.get(pr)
    if (isValidated !== undefined) {
      if (!isValidated || detectedPaymentRequest.value === pr)
        return
      pendingPaymentRequests.set(pr, false)
      try {
        const data = await getValidPaymentRequest(pr)
        if (data)
          showDetectedPaymentRequest(pr, data)
      }
      finally {
        if (pendingPaymentRequests.has(pr))
          pendingPaymentRequests.set(pr, true)
      }
      return
    }
    pendingPaymentRequests.set(pr, false)
    try {
      const data = await getValidPaymentRequest(pr)
      if (data) {
        pendingPaymentRequests.set(pr, true)
        showDetectedPaymentRequest(pr, data)
        void reportDetectedPaymentRequest(detectedPaymentAsset.value ?? activeAsset.value, activeAsset.value)
        await sleep(100)
        Haptics.impact({ style: ImpactStyle.Light })
        await until(consensus).toBe('established')
        displayedPaymentRequests.value.push(pr)
      }
    }
    finally {
      pendingPaymentRequests.delete(pr)
    }
  }
  catch (error) {
    logger.error('Error reading clipboard:', error)
  }
}

watch([isCryptocityPointsEnabled, dbExists, locked, phoneNumberVerified], async ([enabled, hasDb, isLocked, phoneVerified], _, onCleanup) => {
  if (!enabled || !hasDb || isLocked)
    return

  let current = true
  onCleanup(() => {
    current = false
  })

  try {
    await updatePointsStatus()
  }
  catch (error) {
    logger.error('Error updating points status:', error)
  }

  if (current && phoneVerified) {
    try {
      await Promise.all([updatePointsBalance(), updateTasks()])
    }
    catch (error) {
      logger.error('Error updating points balance or tasks:', error)
    }
  }
}, { immediate: true })

onMounted(async () => {
  if (!dbExists.value) {
    logger.log('No DB found, redirecting to setup')
    await router.replace('/setup')
    return
  }
  if (locked.value) {
    logger.log('DB locked, redirecting to pin')
    await router.replace('/pin')
    return
  }

  try {
    const notifs = useNotifications()
    notifs.init()
    void notifs.installLocalNotificationsTapHandler()
  }
  catch (error) {
    logger.error('Error initializing notifications:', error)
  }

  logger.log('Initial checks done, starting sync process')
  useSync().syncWallets().catch(error => logger.error('Wallet sync failed', error))
  detectPaymentRequest()

  isFirstRender.value = false
})

const resumeListener = App.addListener('resume', detectPaymentRequest)
onUnmounted(() => resumeListener.then(listener => listener.remove()))
</script>

<template>
  <IonPage class="touch-pan-y" @touchstart.passive="startPageSwipe" @touchmove="movePageSwipe">
    <IonTabs>
      <IonRouterOutlet v-show="!isScannerActive" ref="homeOutlet" :inert="showingApps" />
      <motion.div v-if="library && (appsMounted || showingApps) && !isScannerActive" class="absolute inset-0" :inert="!showingApps" :style="{ x: appsPanelX }">
        <MyApps :offset="appsPagesX" @home="library && (library.page = 0)" />
      </motion.div>
      <div class="absolute left-0 w-full bottom-0">
        <Transition name="slide-left" style="--slide-left-distance: 100vw">
          <div
            v-if="detectedPaymentRequest"
            ref="prNotificationRef" data-no-page-swipe
            class="w-full px-2 py-3"
            :class="{ 'transition-all': !isSwiping }"
          >
            <PaymentRequestDetectedNotification :invoice="detectedPaymentRequest" :disabled="isDetectedPaymentDisabled(detectedPaymentAsset ?? activeAsset)" @on-continue="detectedPaymentRequest = null" />
          </div>
        </Transition>

        <Transition name="slide-fade">
          <StatusMessage
            v-if="!showingApps && isStatusMessageShownDebounced"
            :message="statusMessageText"
            :text-color="statusMessageTextColorDebounced"
            :bg-color="statusMessageBgColorDebounced"
            :icon-color="statusMessageIconColorDebounced"
            :icon="statusMessageIconDebounced"
            class="w-full px-2 py-3"
          />
        </Transition>

        <Transition name="slide-fade">
          <div v-if="!showingApps && isConsensusMessageShownDebounced" class="flex justify-center items-center font-semibold gap-2 pt-3 bg-white" :class="{ 'drop-shadow-[0_-3px_7px_rgb(31_35_72/0.08)]': isMiniAppsEnabled }">
            <!-- Using rem breaks the svg in iOS -->
            <WorldIcon class="size-[16px]" />
            <span class="text-space/50">
              {{ `${$t('Establishing consensus')}...` }}
            </span>
          </div>
        </Transition>
      </div>

      <TheHomeFooter :is-payment-disabled="isPaymentDisabled" :hide-page-switch="isMessageAboveFooter" :page="library?.page" :page-count="library?.pages.length" @page="library?.show($event, 'footer')" />
    </IonTabs>
  </IonPage>
</template>

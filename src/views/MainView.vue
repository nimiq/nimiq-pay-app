<script setup lang="ts">
import type { PaymentRequestData } from '@/lib/flows/steps.types'
import { App } from '@capacitor/app'
import { Clipboard } from '@capacitor/clipboard'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { IonPage, IonRouterOutlet, IonTabs, useBackButton } from '@ionic/vue'
import { refDebounced, refThrottled, until, useElementVisibility, useEventListener, useSwipe } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, markRaw, onBeforeUnmount, onMounted, onUnmounted, ref, watch, watchEffect } from 'vue'
import { useRouter } from 'vue-router'
import AlertIcon from '@/components/icons/alert.vue'
import InfoIcon from '@/components/icons/info.vue'
import WorldIcon from '@/components/icons/WorldIcon.vue'
import MyAppsPage from '@/components/MyAppsPage.vue'
import MyAppsPager from '@/components/MyAppsPager.vue'
import PaymentRequestDetectedNotification from '@/components/PaymentRequestDetectedNotification.vue'
import StatusMessage from '@/components/StatusMessage.vue'
import TheHomeFooter from '@/components/TheHomeFooter.vue'
import { useDevice } from '@/composables/useDevice'
import { useLogger } from '@/composables/useLogger'
import { useNotifications } from '@/composables/useNotifications'
import { i18n } from '@/i18n/i18n-setup'
import { debounceDelay, debounceMaxWait, isMiniAppsEnabled, isTestnet } from '@/lib'
import { trackFundsProcessing } from '@/lib/analytics'
import { Chain } from '@/lib/assets'
import { addressesEqual } from '@/lib/ethereum'
import { isMiniAppActive } from '@/lib/mini-app-active'
import { isMockEnabled } from '@/lib/mock-mode'
import { sleep } from '@/lib/utils'
import { useApp } from '@/stores/app'
import { useConn } from '@/stores/conn'
import { useFeatureFlags } from '@/stores/feature-flags'
import { useLiveChat } from '@/stores/livechat'
import { useLocalWallet } from '@/stores/local-wallet'
import { useLocks } from '@/stores/locks'
import { useNimiqNetwork } from '@/stores/nimiq-network'
import { usePoints } from '@/stores/points'
import { usePolygonUsdt } from '@/stores/polygon-usdt'
import { useRemoteSigner } from '@/stores/remote-signer'
import { useSync } from '@/stores/sync'

const logger = useLogger('HomeView')

const router = useRouter()

const { isRemoteOk, isHtlcActive, remoteBalance, hasHtlcExpired } = storeToRefs(useRemoteSigner())
const { phoneNumberVerified, displayedPaymentRequests, isNimiqAsset, htlcThreshold } = storeToRefs(useApp())
const { isCryptocityPointsEnabled, isUsdtMaintenanceActive, usdtMaintenanceNotice } = storeToRefs(useFeatureFlags())
const { locked, dbExists } = storeToRefs(useConn())
const { pointsBalance } = storeToRefs(usePoints())
const { updatePointsBalance, updateTasks, updateStatus: updatePointsStatus } = usePoints()
const { consensus, isConsensusDelayed } = storeToRefs(useNimiqNetwork())
const { balance: polygonBalance, consensus: polygonConsensus } = storeToRefs(usePolygonUsdt())
const { isTransactionPending, hasPendingHtlcCreation, pendingHtlcCreationTransactions, htlcCanBeExtended, blocksUntilNextMacroBlock, htlcHistoryChecked, htlcCheckHoldStartedAt, lastFundsBlockReason } = storeToRefs(useSync())
const { isProcessingRemote, isSyncingWallets, isConsensusNeeded, isScannerActive, isAppInBackground, isMyAppsVisible } = storeToRefs(useLocks())
const { localBalance } = storeToRefs(useLocalWallet())
const { shown: isLiveChatShown } = storeToRefs(useLiveChat())

const isFirstRender = ref(true)

const myAppsPagerPage = ref(0)
const pagerArea = ref<HTMLElement | null>(null)
const isPagerAreaVisible = useElementVisibility(pagerArea)
const openModalCount = ref(0)
useEventListener(document, 'ionModalDidPresent', () => {
  openModalCount.value++
})
useEventListener(document, 'ionModalDidDismiss', () => {
  openModalCount.value = Math.max(0, openModalCount.value - 1)
})
watchEffect(() => {
  isMyAppsVisible.value = myAppsPagerPage.value > 0 && isPagerAreaVisible.value && openModalCount.value === 0 && !isMiniAppActive.value && !isAppInBackground.value
})
const { unregister: unregisterMyAppsBack } = useBackButton(1, (processNextHandler) => {
  if (isMyAppsVisible.value)
    myAppsPagerPage.value = 0
  else
    processNextHandler()
})
onBeforeUnmount(() => {
  unregisterMyAppsBack()
  isMyAppsVisible.value = false
})

const isPaymentDisabled = computed(() =>
  isNimiqAsset.value
    ? (pointsBalance.value === 0 && (!(isRemoteOk.value && isHtlcActive.value) || remoteBalance.value === 0)) || isProcessingRemote.value || isTransactionPending.value || hasHtlcExpired.value || htlcCanBeExtended.value
    : isUsdtMaintenanceActive.value || polygonBalance.value === 0 || isProcessingRemote.value || isTransactionPending.value,
)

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

async function isValidPaymentRequest(pr: string) {
  const { useStringParser } = await import('@/composables/useStringParser')
  const { isPaymentRequest, getPaymentRequestData } = useStringParser()
  if (!isPaymentRequest(pr))
    return false
  const { data, error } = await getPaymentRequestData(pr)
  return !error && !!data && !(await isOwnRecipient(data))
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
        if (await isValidPaymentRequest(pr))
          detectedPaymentRequest.value = pr
      }
      finally {
        if (pendingPaymentRequests.has(pr))
          pendingPaymentRequests.set(pr, true)
      }
      return
    }
    pendingPaymentRequests.set(pr, false)
    try {
      if (await isValidPaymentRequest(pr)) {
        pendingPaymentRequests.set(pr, true)
        detectedPaymentRequest.value = pr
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
  <IonPage>
    <div class="absolute inset-0 flex flex-col">
      <div ref="pagerArea" class="relative min-h-0 flex-1">
        <MyAppsPager v-if="isMiniAppsEnabled" v-show="!isScannerActive" v-model:page="myAppsPagerPage" :disabled="isLiveChatShown">
          <template #home>
            <IonTabs>
              <IonRouterOutlet />
            </IonTabs>
          </template>
          <template #page="{ index }">
            <MyAppsPage :index="index" />
          </template>
        </MyAppsPager>
        <IonTabs v-else>
          <IonRouterOutlet v-show="!isScannerActive" />
        </IonTabs>

        <div
          class="absolute left-0 w-full bottom-0"
        >
          <Transition name="slide-left" style="--slide-left-distance: 100vw">
            <div
              v-if="detectedPaymentRequest"
              ref="prNotificationRef"
              data-pager-ignore
              class="w-full px-2 py-3"
              :class="{ 'transition-all': !isSwiping }"
            >
              <PaymentRequestDetectedNotification :invoice="detectedPaymentRequest" :disabled="isPaymentDisabled" @on-continue="detectedPaymentRequest = null" />
            </div>
          </Transition>

          <Transition name="slide-fade">
            <StatusMessage
              v-if="isStatusMessageShownDebounced"
              :message="statusMessageText"
              :text-color="statusMessageTextColorDebounced"
              :bg-color="statusMessageBgColorDebounced"
              :icon-color="statusMessageIconColorDebounced"
              :icon="statusMessageIconDebounced"
              class="w-full px-2 py-3"
            />
          </Transition>

          <Transition name="slide-fade">
            <div v-if="isConsensusMessageShownDebounced" class="flex justify-center items-center font-semibold gap-2 pt-3 bg-white">
              <!-- Using rem breaks the svg in iOS -->
              <WorldIcon class="size-[16px]" />
              <span class="text-space/50">
                {{ `${$t('Establishing consensus')}...` }}
              </span>
            </div>
          </Transition>
        </div>
      </div>

      <TheHomeFooter :page="myAppsPagerPage" :is-payment-disabled="isPaymentDisabled" @update:page="page => isLiveChatShown || (myAppsPagerPage = page)" />
    </div>
  </IonPage>
</template>

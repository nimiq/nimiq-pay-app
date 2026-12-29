import type { PlainTransactionDetails } from '@nimiq/core'
import type { Ref } from 'vue'
import type { FundsBlockReason } from '@/lib/analytics'
import type { RecoverablePlainTransactionDetails, TransactionSentByUser } from '@/types/transactions'
import { computedAsync } from '@vueuse/core'
import { defineStore, storeToRefs } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import { useLogger } from '@/composables/useLogger'
import { trackFundsBlocked } from '@/lib/analytics'
import { HTLC_EXTENSIONS_WALKED_KV_KEY, HTLC_HISTORY_CHECKED_KV_KEY } from '@/lib/sql-queries'
import { kv } from '@/stores/app'
import { useLocalWallet } from '@/stores/local-wallet'
import { useNimiqNetwork } from '@/stores/nimiq-network'
import { useRemoteSigner } from '@/stores/remote-signer'

const MAX_BLOCK_HEIGHT_MISMATCH = Nimiq.Policy.BLOCKS_PER_BATCH
// HTLC start/end and the head timestamp are in ms; one block per second turns 120 batches into ms.
export const MAX_MS_HALF_BEFORE_AUTO_EXTEND_PLEASE_DO_IT_WHENEVER_YOU_FEEL_LIKE_NO_STRESS_PURA_VIDA = 120 * Nimiq.Policy.BLOCKS_PER_BATCH * 1000
export const HTLC_HISTORY_CHECK_HOLD_MS = 10 * 60 * 1000

interface FundsBlockProps {
  tx_hash?: string
  pending_tx_hashes?: string[]
  [key: string]: unknown
}

export function upsertPlainPendingByHash(collection: RecoverablePlainTransactionDetails[], transaction: RecoverablePlainTransactionDetails) {
  const index = collection.findIndex(tx => tx.transactionHash === transaction.transactionHash)
  if (index >= 0)
    collection.splice(index, 1, transaction)
  else
    collection.push(transaction)
}

export const useSyncState = defineStore('sync-state', () => {
  const { height: localHeight, lastMacroBlockHeight, headTimestamp } = storeToRefs(useNimiqNetwork())
  const { remoteAddress, remoteHeight, end, start } = storeToRefs(useRemoteSigner())

  const nodesAreSynced = computedAsync(() => remoteHeight.value > (localHeight.value - MAX_BLOCK_HEIGHT_MISMATCH) && remoteHeight.value < (localHeight.value + MAX_BLOCK_HEIGHT_MISMATCH), false)

  const htlcCanBeExtended = computed(() => {
    if (end.value > 0 && start.value > 0)
      return (end.value - (end.value - start.value) / 2) < (headTimestamp.value + MAX_MS_HALF_BEFORE_AUTO_EXTEND_PLEASE_DO_IT_WHENEVER_YOU_FEEL_LIKE_NO_STRESS_PURA_VIDA)
    return false
  })

  const blocksUntilNextMacroBlock = computed(() => {
    const blocksLeft = lastMacroBlockHeight.value > 0 ? lastMacroBlockHeight.value + Nimiq.Policy.BLOCKS_PER_BATCH - localHeight.value : 0
    return blocksLeft < 50 ? blocksLeft : 0
  })

  const pendingTransactions: Ref<RecoverablePlainTransactionDetails[]> = ref([])
  const pendingPaymentTransactions: Ref<PlainTransactionDetails[]> = ref([])
  const pendingRemoteDrainTxs: Ref<TransactionSentByUser[]> = ref([])
  const pendingHtlcCreationTransactions: Ref<RecoverablePlainTransactionDetails[]> = ref([])
  const isCreationActivated = (transaction: Pick<PlainTransactionDetails, 'recipient' | 'timestamp'>) => !!remoteAddress.value
    && (transaction.recipient === remoteAddress.value.toUserFriendlyAddress()
      || (typeof transaction.timestamp === 'number' && start.value >= transaction.timestamp))
  const hasPendingHtlcCreation = computed(() => pendingHtlcCreationTransactions.value.some(
    transaction => transaction.state !== 'confirmed'
      && (transaction.state !== 'included' || !isCreationActivated(transaction)),
  ))
  const isTransactionPending = computed(() => pendingTransactions.value.length > 0
    || pendingRemoteDrainTxs.value.length > 0
    || hasPendingHtlcCreation.value)
  const isVerifyingRemoteSignersDb = ref(false)
  const isUpdatingBalancesNow = ref(false)
  const shouldUpdateBalancesAgain = ref(false)
  const walletContextGeneration = ref(0)
  const logger = useLogger('sync-state')
  const htlcHistoryChecked = shallowRef<boolean>()
  const htlcExtensionsWalked = shallowRef<boolean>()
  const htlcCheckHoldStartedAt = shallowRef<number>()
  const lastFundsBlockReason = shallowRef<FundsBlockReason>()
  const reportedFundsBlocks = new Set<string>()
  let walletContext: { address: string, network: string } | undefined

  function setWalletContext(address: string, network: string) {
    walletContextGeneration.value += 1
    if (
      !walletContext
      || walletContext.address !== address
      || walletContext.network !== network
    ) {
      pendingTransactions.value = []
      pendingPaymentTransactions.value = []
      pendingRemoteDrainTxs.value = []
      pendingHtlcCreationTransactions.value = []
      reportedFundsBlocks.clear()
      lastFundsBlockReason.value = undefined
    }
    walletContext = { address, network }
    return walletContextGeneration.value
  }

  async function loadHtlcHistoryFlags() {
    if (htlcHistoryChecked.value === undefined || htlcExtensionsWalked.value === undefined) {
      try {
        const [checked, walked] = await Promise.all([kv().getItem(HTLC_HISTORY_CHECKED_KV_KEY), kv().getItem(HTLC_EXTENSIONS_WALKED_KV_KEY)])
        htlcHistoryChecked.value ??= checked === '1'
        htlcExtensionsWalked.value ??= walked === '1'
      }
      catch (error) {
        logger.error('Failed to load the HTLC history check state', error)
      }
    }
    return { checked: htlcHistoryChecked.value, walked: htlcExtensionsWalked.value }
  }

  function reportFundsBlocked(reason: FundsBlockReason, props?: FundsBlockProps) {
    lastFundsBlockReason.value = reason
    const transactionHashes = props?.pending_tx_hashes?.length ? props.pending_tx_hashes : [props?.tx_hash]
    const blocks = transactionHashes.map(hash => `${reason}:${hash}`)
    if (blocks.every(block => reportedFundsBlocks.has(block)))
      return
    blocks.forEach(block => reportedFundsBlocks.add(block))
    trackFundsBlocked(reason, props)
  }

  useLocalWallet()

  return {
    pendingTransactions,
    pendingPaymentTransactions,
    pendingRemoteDrainTxs,
    pendingHtlcCreationTransactions,
    isTransactionPending,
    hasPendingHtlcCreation,
    isCreationActivated,
    isVerifyingRemoteSignersDb,
    isUpdatingBalancesNow,
    shouldUpdateBalancesAgain,
    walletContextGeneration,
    htlcHistoryChecked,
    htlcExtensionsWalked,
    htlcCheckHoldStartedAt,
    lastFundsBlockReason,
    reportFundsBlocked,
    setWalletContext,
    loadHtlcHistoryFlags,
    nodesAreSynced,
    htlcCanBeExtended,
    blocksUntilNextMacroBlock,
  }
})

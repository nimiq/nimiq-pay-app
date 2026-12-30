import type { TypedDataFundsAccessKind } from '@/composables/useMiniAppHost'
import type { PaymentRequestErrorReason } from '@/composables/useStringParser'
import type { CplRecipientCheck, StepName } from '@/lib/flows/steps.types'
import type { MyAppsEntryPoint, MyAppsMetric, TileSize } from '@/stores/my-apps'
import type { TargetedRemoteSignerRecoveryResult } from '@/stores/sync/remote-signers'
import type { PaymentMethod, Rail, TransactionSendResult, UserReceiptTransaction } from '@/types/transactions'
import { Device } from '@capacitor/device'
import { Posthog } from '@capawesome/capacitor-posthog'
import { CapacitorUpdater } from '@capgo/capacitor-updater'
import { useDecrypt } from '@/composables/useDecrypt'
import { useDevice } from '@/composables/useDevice'
import { redact, reportException, useLogger } from '@/composables/useLogger'
import { isDev } from '@/lib'
import { Asset, assetRegistry } from '@/lib/assets'
import { useApp } from '@/stores/app'
import { useConn } from '@/stores/conn'
import { Transfer } from '@/types/transactions'

const logger = useLogger('Analytics')

function capture(event: string, properties: object): void {
  if (isDev)
    return
  void Posthog.capture({ event, properties: properties as Record<string, unknown> })
}

export function reportCriticalError(error: unknown, context?: Record<string, unknown>): void {
  const err = error instanceof Error ? error : new Error(String(error))
  reportException(err, { message: err.message, name: err.name, properties: context })
}

export type DAppOpenSource = 'my_apps' | 'featured' | 'recent' | 'search' | 'deeplink' | 'resume'

export type AppOpenSource = 'cold_start' | 'resume'

export interface AppOpenedProperties {
  openSource: AppOpenSource
  hasWallet: boolean
  isUnlocked: boolean
  activeAsset?: Asset
}

export type WalletEntryMethod = 'create' | 'create_with_promo_code' | 'import'

export type FeatureName
  = | 'pay'
    | 'top_up'
    | 'withdraw'
    | 'backup'
    | 'points'
    | 'referral'
    | 'mini_apps'
    | 'verify_phone'

export interface FeatureOpenedProperties {
  featureName: FeatureName
  source: string
  channel: 'flow' | 'modal'
  activeAsset?: Asset
}

export function trackAppOpened(props: AppOpenedProperties): void {
  capture('app_opened', {
    open_source: props.openSource,
    has_wallet: props.hasWallet,
    is_unlocked: props.isUnlocked,
    ...(props.activeAsset ? { active_asset: props.activeAsset } : {}),
  })
}

export function trackWalletEntrySelected(entryMethod: WalletEntryMethod): void {
  capture('wallet_entry_selected', { entry_method: entryMethod })
}

export function trackWalletCreated(props: { entryMethod: Exclude<WalletEntryMethod, 'import'>, hasReferralCode: boolean }): void {
  capture('wallet_created', {
    entry_method: props.entryMethod,
    has_referral_code: props.hasReferralCode,
  })
}

export function trackWalletImported(): void {
  capture('wallet_imported', { entry_method: 'import' })
}

export function trackWalletImportStep(step: StepName, outcome: 'viewed' | 'error' | 'exited'): void {
  capture('wallet_import_step', { step, outcome })
}

export function trackDeepLinkReplayedAfterUnlock(pageReloaded: boolean): void {
  capture('deeplink_replayed_after_unlock', { page_reloaded: pageReloaded })
}

export function trackCurrencyChanged(): void {
  capture('currency_changed', { minutes_since_app_opened: Math.floor((Date.now() - performance.timeOrigin) / 60_000) })
}

export function trackFeatureOpened(props: FeatureOpenedProperties): void {
  capture('feature_opened', {
    feature_name: props.featureName,
    source: props.source,
    channel: props.channel,
    ...(props.activeAsset ? { active_asset: props.activeAsset } : {}),
  })
}

export function trackCurrentAppOpen(openSource: AppOpenSource): void {
  const isWeb = useDevice().isWeb
  trackAppOpened({
    openSource,
    hasWallet: isWeb ? useDecrypt().hasPin() : useConn().dbExists,
    isUnlocked: useDecrypt().decrypted.value,
    activeAsset: useApp().activeAsset,
  })
}

export type AmountRange = '<1' | '1-10' | '10-100' | '100-1000' | '1000-10000' | '10000-50000' | '50000-100000' | '100000+'

export interface PaymentEventProperties {
  asset: Asset | 'Points'
  payment_method: PaymentMethod
  transfer_type: Rail | undefined
  amount_range: AmountRange
  is_atomic_swap: boolean
  cpl_recipient_check?: CplRecipientCheck
  has_message: boolean
}

export type PaymentAnalyticsStatus = 'started' | 'completed' | 'failed' | 'cancelled' | 'unknown'

export interface PaymentAnalyticsState {
  startedAt: number
  status: PaymentAnalyticsStatus
}

export function startPaymentAnalytics(startedAt = Date.now()): PaymentAnalyticsState {
  return { startedAt, status: 'started' }
}

export function finishPaymentAnalytics(
  state: PaymentAnalyticsState,
  status: Exclude<PaymentAnalyticsStatus, 'started'>,
): PaymentAnalyticsState {
  return { ...state, status }
}

export function buildPaymentAnalyticsProps(opts: {
  asset: Asset
  paymentMethod: PaymentMethod
  payWithPuntos: boolean
  rail: Rail | undefined
  amount: number
  transfer: Transfer | undefined
  cplRecipientCheck?: CplRecipientCheck
  hasMessage: boolean
}): PaymentEventProperties {
  const { decimals } = assetRegistry[opts.asset]
  const humanAmount = opts.amount / (10 ** decimals)
  return {
    asset: opts.payWithPuntos ? 'Points' : opts.asset,
    payment_method: opts.paymentMethod,
    transfer_type: opts.rail,
    amount_range: getAmountRange(humanAmount),
    is_atomic_swap: opts.transfer === Transfer.UserPaymentToAtomicSwap,
    cpl_recipient_check: opts.cplRecipientCheck,
    has_message: opts.hasMessage,
  }
}

export function getAmountRange(amount: number): AmountRange {
  if (amount < 1)
    return '<1'
  if (amount <= 10)
    return '1-10'
  if (amount <= 100)
    return '10-100'
  if (amount <= 1000)
    return '100-1000'
  if (amount <= 10000)
    return '1000-10000'
  if (amount <= 50000)
    return '10000-50000'
  if (amount <= 100000)
    return '50000-100000'
  return '100000+'
}

// Incoming deposit ("Top-Up"). Callers must only invoke this for genuinely-new deposits and
// never for our own HTLC claims (NIM: excluded by the isOwnHtlcDrain guard; USDT: excluded by
// the htlcContract-sender check). currentBalance is in the asset's smallest units.
export function trackTopUpReceived(receipt: UserReceiptTransaction, currentBalance: number): void {
  const asset = receipt.asset || Asset.NIM
  const { decimals } = assetRegistry[asset]
  capture('top_up_received', {
    asset,
    amount_range: getAmountRange(receipt.amount / 10 ** decimals),
    balance_range: getAmountRange(currentBalance / 10 ** decimals),
  })
}

export function trackPaymentLinkRejected(reason: PaymentRequestErrorReason): void {
  capture('payment_link_rejected', { reason })
}

export function trackPaymentStarted(props: PaymentEventProperties): void {
  capture('payment_started', props)
}

export function trackPaymentCompleted(props: PaymentEventProperties & { duration_ms: number }): void {
  capture('payment_completed', props)
}

export function trackPaymentFailed(props: PaymentEventProperties & { error_reason: string }): void {
  capture('payment_failed', { ...props, error_reason: redact(props.error_reason) })
}

export function trackPaymentUnknown(props: PaymentEventProperties & { error_reason: string, duration_ms: number }): void {
  capture('payment_unknown', { ...props, error_reason: redact(props.error_reason) })
}

export function trackPaymentCancelled(props: PaymentEventProperties & { cancelled_at_step: 'pin' }): void {
  capture('payment_cancelled', props)
}

const SWAP_PROVIDER = 'fastspot' as const

function assetToSwapPair(asset: Asset): string {
  return asset === Asset.USDT ? 'USDT_BTC_LN' : 'NIM_BTC_LN'
}

export function trackSwapCompleted(props: { swap_duration_ms: number, asset: Asset }): void {
  capture('swap_completed', { ...props, swap_pair: assetToSwapPair(props.asset), swap_provider: SWAP_PROVIDER })
}

interface SwapSettlementStats {
  polls: number
  last_status: string | null
}

export interface SwapStepProps {
  quote: { reused: boolean, invoice_expires_in_s: number, quote_expires_in_s: number }
  confirm: { already_confirmed: boolean, swap_status: string }
  verify: { invoice_expires_in_s: number, htlc_timeout_in_s: number }
  cosign: { head_height: number, remote_height: number, status: number, replayed: boolean, tx_sent: boolean | null }
  relay: { tx_state: string }
  broadcast: { tx_state: string | null, execution_result: boolean | null }
  funding_proof: { swap_status: string, has_preimage: boolean }
  settlement_slow: SwapSettlementStats
  settlement: SwapSettlementStats & { preimage_source: 'funding_proof' | 'poll' }
  refund: { tx_state: string, execution_result: boolean | null, rebroadcast: boolean }
}

export type SwapStep = keyof SwapStepProps

export type SwapStepEvent<S extends SwapStep> = {
  step: S
  ok: boolean
  asset: Asset
  swap_id?: string
  duration_ms?: number
  error_reason?: string
} & Partial<SwapStepProps[S]>

export function trackSwapStep<S extends SwapStep>(props: SwapStepEvent<S>): void {
  capture('swap_step', {
    ...props,
    ...(props.error_reason ? { error_reason: redact(props.error_reason) } : {}),
    swap_pair: assetToSwapPair(props.asset),
    swap_provider: SWAP_PROVIDER,
  })
}

export function trackConsensusEstablished(props: { duration_ms: number, network: string, sync_mode: string }): void {
  capture('consensus_established', props)
}

export function trackConsensusSlow(props: { duration_ms: number, network: string, sync_mode: string, peer_count: number, has_client: boolean }): void {
  capture('consensus_slow', props)
}

export function trackUpdatingConnection(modal: HTMLIonModalElement): void {
  const openedAt = Date.now()
  capture('updating_connection_opened', {})
  void modal.onDidDismiss().then(({ role }) => {
    capture('updating_connection_closed', {
      duration_ms: Date.now() - openedAt,
      closed_by: role === 'confirm' ? 'auto' : role === 'cancel' ? 'close_button' : 'other',
    })
  })
}

export function trackSwapFailed(props: { error_reason: string, asset: Asset }): void {
  capture('swap_failed', { ...props, error_reason: redact(props.error_reason), swap_pair: assetToSwapPair(props.asset), swap_provider: SWAP_PROVIDER })
}

export function trackPaymentRequestDetected(props: { asset: Asset, active_asset: Asset, disabled: boolean }): void {
  capture('payment_request_detected', props)
}

export type FundsBlockReason
  = | 'pending_tx'
    | 'remote_balance_error'
    | 'history_check_hold'
    | 'history_check_error'
    | 'deposit_busy'
    | 'deposit_failed'
    | 'nodes_not_synced'
    | 'htlc_expired'
    | 'liquidation_busy'
    | 'liquidation_failed'
    | 'htlc_not_ready'
    | 'activation_failed'

export function trackFundsBlocked(reason: FundsBlockReason, props: Record<string, unknown> = {}): void {
  capture('funds_blocked', { reason, ...props })
}

export type HtlcCreationOutcome
  = | 'sending_tx'
    | 'no_consensus'
    | 'height_not_saved'
    | 'not_found'
    | 'no_recipient'
    | 'not_in_history'
    | 'history_error'
    | 'rollback_incomplete'
    | 'rollback_error'
    | 'activation_error'
    | 'unconfirmed'
    | 'included'
    | 'confirmed'
    | 'failed'
    | 'expired'

export function trackHtlcCreationCheck(props: {
  outcome: HtlcCreationOutcome
  tx_hash: string
  state: string
  validity_start_height?: number | null
  local_height: number
  last_macro_block_height: number
}): void {
  capture('htlc_creation_check', props)
}

export function trackFundsProcessing(state: 'stuck' | 'resolved', props: {
  duration_ms: number
  last_block_reason?: FundsBlockReason
  is_htlc_active: boolean
  is_remote_ok: boolean
  is_processing_remote: boolean
  has_local_balance: boolean
  has_remote_balance: boolean
  htlc_history_checked: boolean
  consensus: string
  pending_htlc_creation_hashes: string[]
}): void {
  capture(`funds_processing_${state}`, props)
}

export function trackStrayHtlcRecovery(props: {
  status: TargetedRemoteSignerRecoveryResult['status']
  reason?: Extract<TargetedRemoteSignerRecoveryResult, { status: 'deferred' }>['reason']
  funded_count: number
  has_active: boolean
}): void {
  capture('stray_htlc_recovery', props)
}

export function trackUsdtPaymentRecovery(props: { outcome: 'resolved' | 'rejected' | 'unknown' }): void {
  capture('usdt_payment_recovery', props)
}

export function trackHistorySyncKeptStoredTxs(props: { count: number }): void {
  capture('history_sync_kept_stored_txs', props)
}

export function trackSyncSlow(props: { duration_ms: number, finished: boolean, discovery_complete?: boolean, error_count?: number }): void {
  capture('sync_slow', { stage: 'remote_signer_verification', ...props })
}

export type Web3RequestType
  = | 'request_accounts'
    | 'sign_message'
    | 'sign_typed_data'
    | 'sign_transaction'
    | 'switch_chain'
    | 'add_chain'
    | 'nimiq_list_accounts'
    | 'nimiq_sign'
    | 'nimiq_send_transaction'
    | `nimiq_staking_${string}`
    | 'request_device_identifier'

type MyAppsPostHogMetric
  = | MyAppsMetric
    | { event: 'detail_viewed', appId: string }
    | { event: 'layout_changed', action: 'reorder' | 'resize', appId: string, size?: TileSize }
    | { event: 'viewed', entry: MyAppsEntryPoint, appCount: number, pageCount: number, bigCount: number, catalogSize: TileSize }
    | { event: 'resize_blocked', appId: string, limit: 'full' | 'max', size?: TileSize }

export function trackMyAppsMetric({ event, ...props }: MyAppsPostHogMetric): void {
  capture(`my_apps_${event}`, Object.fromEntries(Object.entries(props).flatMap(([key, value]) => value === undefined ? [] : [[key.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`), value]])))
}

export function trackDAppOpened(url: string, name: string, source: DAppOpenSource): void {
  capture('miniapp_opened', { dapp_url: url, dapp_name: name, source })
}

export type MiniAppLaunchFailure = 'load_error' | 'setup_error' | 'timeout' | 'cancelled' | 'closed'

export function trackDAppLaunchFailed({ name, ...props }: { name?: string, source: DAppOpenSource, reason: MiniAppLaunchFailure, duration_ms: number }): void {
  capture('miniapp_launch_failed', { ...props, ...(name ? { dapp_name: name } : {}) })
}

export function trackMiniAppWarningClosed(props: { confirmed: boolean, flagged_chars: number, link_length: number }): void {
  capture('miniapp_warning_closed', props)
}

export function trackMiniAppCatalogLoadFailed(props: { status?: number, has_saved_catalog: boolean }): void {
  capture('miniapp_catalog_load_failed', props)
}

export function trackDAppSheetHeld(url: string, name: string, requestType: string, heldMs: number, presented: boolean): void {
  capture('miniapp_sheet_held', { dapp_url: url, dapp_name: name, request_type: requestType, held_ms: heldMs, presented })
}

export function trackDAppClosed(url: string, name: string, durationMs: number): void {
  capture('miniapp_closed', { dapp_url: url, dapp_name: name, session_duration_ms: durationMs })
}

export function trackDAppPopupClosed(url: string, name: string): void {
  capture('miniapp_popup_closed', { dapp_url: url, dapp_name: name })
}

export function trackWeb3Request(opts: {
  requestType: Web3RequestType
  blockchain: 'ethereum' | 'nimiq' | 'host'
  dappUrl: string
  dappName: string
  approved: boolean
  success: boolean
  chainId?: string
  timedOut?: boolean
  sheetWaitMs?: number
  sheetCloseMs?: number
  sendMs?: number
  txOutcome?: TransactionSendResult['outcome'] | 'failed'
  exceededProviderTimeout?: boolean
  broadcastMs?: number
  broadcastResult?: 'hash' | 'rpc_error' | 'timeout' | 'network_error'
  typedDataFundsAccess?: TypedDataFundsAccessKind
}): void {
  capture('miniapp_web3_request', {
    request_type: opts.requestType,
    ...(opts.requestType.startsWith('nimiq_staking_') ? { transaction_kind: 'staking' } : {}),
    ...(opts.requestType === 'nimiq_send_transaction' ? { transaction_kind: 'send' } : {}),
    blockchain: opts.blockchain,
    dapp_url: opts.dappUrl,
    dapp_name: opts.dappName,
    approved: opts.approved,
    success: opts.success,
    ...(opts.chainId ? { chain_id: opts.chainId } : {}),
    ...(opts.timedOut === undefined ? {} : { timed_out: opts.timedOut }),
    ...(opts.sheetWaitMs === undefined ? {} : { sheet_wait_ms: opts.sheetWaitMs }),
    ...(opts.sheetCloseMs === undefined ? {} : { sheet_close_ms: opts.sheetCloseMs }),
    ...(opts.sendMs === undefined ? {} : { send_ms: opts.sendMs }),
    ...(opts.txOutcome === undefined ? {} : { tx_outcome: opts.txOutcome }),
    ...(opts.exceededProviderTimeout === undefined ? {} : { exceeded_provider_timeout: opts.exceededProviderTimeout }),
    ...(opts.broadcastMs === undefined ? {} : { broadcast_ms: opts.broadcastMs }),
    ...(opts.broadcastResult === undefined ? {} : { broadcast_result: opts.broadcastResult }),
    ...(opts.typedDataFundsAccess === undefined ? {} : { typed_data_funds_access: opts.typedDataFundsAccess }),
  })
}

export function trackEvmBroadcastUnknownResolved(opts: {
  dappUrl: string
  dappName: string
  chainId?: string
  broadcastResult: 'timeout' | 'network_error'
  landed: boolean
}): void {
  capture('miniapp_evm_broadcast_unknown_resolved', {
    dapp_url: opts.dappUrl,
    dapp_name: opts.dappName,
    ...(opts.chainId ? { chain_id: opts.chainId } : {}),
    broadcast_result: opts.broadcastResult,
    landed: opts.landed,
  })
}

export function trackChainSwitched(dappUrl: string, fromChainId: string, toChainId: string): void {
  capture('miniapp_chain_switched', { dapp_url: dappUrl, from_chain_id: fromChainId, to_chain_id: toChainId })
}

export function trackLightningPrep(url: string, name: string, stage: 'prepare' | 'recheck', outcome: 'ok' | 'timeout' | 'cancelled' | 'failed', durationMs: number, asset: string): void {
  capture('miniapp_lightning_prep', { dapp_url: url, dapp_name: name, stage, outcome, duration_ms: durationMs, asset })
}

export async function identifyUser() {
  try {
    const { identifier } = await Device.getId()
    Posthog.identify({ distinctId: identifier, userProperties: { isDev } })
    // $app_version is the native version; OTA bundles only show up here.
    const { bundle } = await CapacitorUpdater.current()
    await Posthog.register({ key: 'bundle_version', value: bundle.version })
  }
  catch (error) {
    logger.error('Failed to identify user in Posthog', error)
  }
}

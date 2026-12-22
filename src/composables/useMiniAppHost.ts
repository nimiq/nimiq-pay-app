import type { PluginListenerHandle } from '@capacitor/core'
import type { Address } from '@nimiq/core'
import type { BirpcReturn } from 'birpc'
import type { ChainApprovalRequest, NativeFunctions, RequestParams, WebviewFunctions } from '../../web3-provider/src/birpc-types'
import type { Web3RequestType } from '@/lib/analytics'
import type { PaymentRequestData } from '@/lib/flows/steps.types'
import type { WidgetErrorType, WidgetFile, WidgetPermission } from '@/lib/mini-app-widgets'
import type { WidgetRefusal } from '@/stores/mini-app-widgets'
import type { PartialSendTxArgs, PartialStakingTxArgs, PartialUserTxArgs, StakingData, TransactionSendResult } from '@/types/transactions'
import { Toast } from '@capacitor/toast'
import { InAppBrowser } from '@capgo/capacitor-inappbrowser'
import { POLYGON_TOKENS } from '@nimiq/gasless-sdk/core'
import { until } from '@vueuse/core'
import { createBirpc } from 'birpc'
import { ExtendedDialog } from 'capacitor-extended-dialog'
import { formatUnits, getAddress, Interface, keccak256, TypedDataEncoder } from 'ethers'
import { watch } from 'vue'
import { i18n } from '@/i18n/i18n-setup'
import { isTestnet } from '@/lib'
import { trackChainSwitched, trackEvmBroadcastUnknownResolved, trackLightningPrep, trackWeb3Request } from '@/lib/analytics'
import { Asset, formatUsdtAmount } from '@/lib/assets'
import { deriveAppScopedId } from '@/lib/device-identifier'
import { hexToBytes } from '@/lib/ethereum/hex-utils'
import { addressesEqual, isValidEthAddress, parseChainId } from '@/lib/ethereum/validation'
import { isMiniAppActive } from '@/lib/mini-app-active'
import { parseWidgetState, WIDGET_ID_RE, WIDGET_LIMITS, widgetFileUrl } from '@/lib/mini-app-widgets'
import { appUrlFor } from '@/lib/my-apps-apps'
import { polygonFundsSignatureContracts, polygonUsdtConfig } from '@/lib/polygon/config'
import { SQLQuery } from '@/lib/sql-queries'
import { safeOrigin } from '@/lib/url-safety'
import { promiseWithTimeout, sleep } from '@/lib/utils'
import { nimiqAddresses } from '@/lib/wallet-addresses'
import { useConn } from '@/stores/conn'
import { useFeatureFlags } from '@/stores/feature-flags'
import { useLocalWallet } from '@/stores/local-wallet'
import { useMiniAppWidgets } from '@/stores/mini-app-widgets'
import { useMiniApps } from '@/stores/mini-apps'
import { useMyApps } from '@/stores/my-apps'
import { STAKING_CONTRACT_ADDRESS, useNimiqNetwork } from '@/stores/nimiq-network'
import { usePolygonUsdt } from '@/stores/polygon-usdt'
import { useRemoteSigner } from '@/stores/remote-signer'
import { useTransactions } from '@/stores/transactions'
import { isSentByLocalWallet, Rail, Transfer } from '@/types/transactions'
import { ALLOWED_EVM_CHAIN_IDS, EVM_CHAIN_NAMES } from '../../web3-provider/src/allowedChains'
import { MINI_APP_PROVIDER_TIMEOUT_MS } from '../../web3-provider/src/birpc-types'
import {
  TRANSACTION_OUTCOME_UNKNOWN_CODE,
  TRANSACTION_OUTCOME_UNKNOWN_MESSAGE,
  USER_REJECTED_REQUEST_CODE,
  USER_REJECTED_REQUEST_MESSAGE,
} from '../../web3-provider/src/provider-errors'
import { generateUUID } from '../../web3-provider/src/utils'
import { parseBitcoinLightningInvoice } from './useBitcoinLightning'
import { useFastspotApiV1 } from './useFastspotv1'
import { useFastspotApiV2 } from './useFastspotV2'
import { useLogger } from './useLogger'

const logger = useLogger('MiniAppHost')
// Must not include the wallet address: the caller may not have been granted eth_requestAccounts.
const ETH_ADDRESS_MISMATCH_MESSAGE = 'Requested address does not match the wallet address'
// Policy::MINIMUM_STAKE in core-rs-albatross primitives/src/policy.rs (luna); the web-client does not export it
const MINIMUM_STAKE = 10_000_000
const erc20Interface = new Interface([
  'function transfer(address to, uint256 amount) returns (bool)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function transferFrom(address from, address to, uint256 amount) returns (bool)',
])
const PERMIT2_PRIMARY_TYPES = new Set([
  'PermitSingle',
  'PermitBatch',
  'PermitTransferFrom',
  'PermitBatchTransferFrom',
  'PermitWitnessTransferFrom',
  'PermitBatchWitnessTransferFrom',
])
// Permit2 caps allowances at uint160; ERC-20 approvals use uint256
const UNLIMITED_TOKEN_AMOUNT = (1n << 160n) - 1n

export interface MiniAppSessionState {
  url: string
  title: string
  chainId: string
  evmRpcUrls?: Record<string, string>
  analyticsUrl?: string
  analyticsName?: string
}

/**
 * Origin gate of the main webview. Popups share the plugin's event stream and
 * inherit the bridge, so events are keyed by webview id and only `mainId` counts.
 * `open` is what the bridge honors; `urlOk` is whether the latest reported URL is
 * on the Mini App origin.
 */
interface BridgeGate {
  mainId?: string
  urlOk: boolean
  open: boolean
}

let _activeMiniAppSession: MiniAppSessionState | null = null
let _activeMiniAppHost: MiniAppHost | null = null

export { isMiniAppActive }

export function getActiveMiniAppSession(): MiniAppSessionState | null {
  return _activeMiniAppSession ? { ..._activeMiniAppSession } : null
}

/**
 * Closes the active Mini App, popups first, newest first. close() without an id
 * hits the plugin's active webview, which is the top popup while one is open.
 */
export async function closeActiveMiniApp({ animated = true } = {}): Promise<void> {
  const host = _activeMiniAppHost
  // Popups close without animation: iOS close() resolves while an animated dismiss
  // still runs, and UIKit ignores the main webview's dismiss started before it ends.
  for (const id of [...(host?.popupIds ?? [])].reverse())
    await InAppBrowser.close({ id, isAnimated: false }).catch(error => logger.warn('Could not close Mini App popup', error))
  if (host?.mainId !== undefined) {
    await InAppBrowser.close({ id: host.mainId, isAnimated: animated })
    return
  }
  // No main id: still opening, or a webview left from before a reload. Each close()
  // hits the top webview, so a popup can take a second close to reach the Mini App.
  for (let attempt = 0; attempt < 2; attempt++) {
    await InAppBrowser.close({ isAnimated: animated })
    await until(isMiniAppActive).toBe(false, { timeout: 3000 })
    if (!isMiniAppActive.value)
      return
  }
}

/**
 * Hides the active Mini App's main webview after closing its popups, which
 * hide() without an id would hit instead. A popup can't outlive the reload that
 * follows a hide anyway: the relaunch closes the old webview.
 */
export async function hideActiveMiniApp(): Promise<void> {
  const host = _activeMiniAppHost
  for (const id of [...(host?.popupIds ?? [])].reverse())
    await InAppBrowser.close({ id, isAnimated: false }).catch(error => logger.warn('Could not close Mini App popup', error))
  await InAppBrowser.hide({ id: host?.mainId })
}

export interface SignatureResult {
  publicKey: string
  signature: string
}

export interface LightningPaymentResult {
  hash: string
  swapId: string
}

interface MiniAppLightningAttempt {
  origin: string
  owner: string
  swap_id: string
  tx_hash: string | null
}

interface TypedData {
  types: Record<string, Array<{ name: string, type: string }>>
  domain: Record<string, unknown>
  primaryType: string
  message: Record<string, unknown>
}

export type TypedDataFundsAccessKind = 'meta_transaction' | 'permit' | 'permit2' | 'gasless_transfer' | 'unknown'

export interface TypedDataFundsAccess {
  kind: TypedDataFundsAccessKind
  verifyingContract: string
  primaryType: string
  spender?: string
  allowances: Array<{ token: string, amount: string, unlimited: boolean }>
  transfer?: TypedDataFundsAccess['allowances'][number] & { receiver: string }
  fee?: TypedDataFundsAccess['allowances'][number] & { receiver: string }
  expiry?: string | null
}

function tokenAllowance(token: unknown, value: unknown): TypedDataFundsAccess['allowances'][number] {
  const amount = BigInt(String(value))
  const knownToken = POLYGON_TOKENS.find(({ address }) => addressesEqual(address, String(token)))
  return {
    token: knownToken?.symbol ?? getAddress(String(token)),
    amount: knownToken ? formatUnits(amount, knownToken.decimals) : amount.toString(),
    unlimited: amount >= UNLIMITED_TOKEN_AMOUNT,
  }
}

function decodeFundsMessage({ primaryType, message, domain }: TypedData): Pick<TypedDataFundsAccess, 'kind' | 'spender' | 'allowances' | 'transfer' | 'fee' | 'expiry'> {
  if (primaryType === 'MetaTransaction') {
    const call = erc20Interface.parseTransaction({ data: String(message.functionSignature) })
    if (!call)
      return { kind: 'meta_transaction', allowances: [] }
    const spender = call.name === 'transferFrom' ? call.args[1] : call.args[0]
    return { kind: 'meta_transaction', spender: getAddress(String(spender)), allowances: [tokenAllowance(domain.verifyingContract, call.args.at(-1))] }
  }
  if (primaryType === 'Permit') {
    return {
      kind: 'permit',
      spender: getAddress(String(message.spender)),
      allowances: [tokenAllowance(domain.verifyingContract, message.value)],
      expiry: null,
    }
  }
  if (primaryType === 'GaslessTransfer') {
    return {
      kind: 'gasless_transfer',
      allowances: [tokenAllowance(message.token, BigInt(String(message.amount)) + BigInt(String(message.fee)))],
      transfer: { receiver: getAddress(String(message.to)), ...tokenAllowance(message.token, message.amount) },
      fee: { receiver: getAddress(String(message.relay)), ...tokenAllowance(message.token, message.fee) },
      expiry: String(message.deadline),
    }
  }
  if (PERMIT2_PRIMARY_TYPES.has(primaryType)) {
    const isAllowancePermit = primaryType === 'PermitSingle' || primaryType === 'PermitBatch'
    const allowanceDetails = isAllowancePermit ? [message.details].flat() as Array<{ token: unknown, amount: unknown, expiration: unknown }> : undefined
    const permits = allowanceDetails ?? [message.permitted].flat() as Array<{ token: unknown, amount: unknown }>
    return {
      kind: 'permit2',
      spender: getAddress(String(message.spender)),
      allowances: permits.map(({ token, amount }) => tokenAllowance(token, amount)),
      expiry: allowanceDetails
        ? String(allowanceDetails.map(({ expiration }) => BigInt(String(expiration)) || BigInt(String(message.sigDeadline))).reduce((a, b) => a > b ? a : b))
        : String(message.deadline),
    }
  }
  return { kind: 'unknown', allowances: [] }
}

function decodeTypedDataFundsAccess(typedData: TypedData): TypedDataFundsAccess | null {
  const verifyingContract = typedData.domain.verifyingContract
  if (typeof verifyingContract !== 'string' || !polygonFundsSignatureContracts.some(contract => addressesEqual(contract, verifyingContract)))
    return null
  const base = { verifyingContract: getAddress(verifyingContract), primaryType: typedData.primaryType }
  const signedFields = typedData.types[typedData.primaryType] ?? []
  if (Object.keys(typedData.message).some(key => !signedFields.some(({ name }) => name === key)))
    return { ...base, kind: 'unknown', allowances: [] }
  try {
    return { ...base, ...decodeFundsMessage(typedData) }
  }
  catch (error) {
    logger.warn('[MiniAppHost] Failed to decode funds typed data:', error)
    return { ...base, kind: 'unknown', allowances: [] }
  }
}

interface DecodedAssetTransfer {
  assetSymbol: 'USDT'
  network: 'Polygon'
  recipient: string
  amount: string
  tokenAddress: string
}

interface EthAccountsPermission {
  caveats: Array<{
    type: 'restrictReturnedAccounts'
    value: string[]
  }>
  date: number
  id: string
  invoker: string
  parentCapability: 'eth_accounts'
}

interface NimiqSignParams {
  message?: string
  isHex?: boolean
}

interface NimiqTransactionParams {
  recipient?: string
  value?: number | string
  fee?: number | string
  data?: string
}

interface MiniAppBase {
  url: string
  name?: string
}

type Network = 'ethereum' | 'nimiq'

export const MINI_APP_REQUEST_TIMEOUT_MS = 120_000
const LIGHTNING_QUOTE_TIMEOUT_MARGIN_MS = 2_000

// The native timeout fires at about the deadline, so a false this close to it is the timeout, not a decline.
function timedOutBy(deadline: number): boolean {
  return deadline - Date.now() < 1_000
}

export type UserConfirmationRequest
  = | (MiniAppBase & { type: 'accounts', network: Network })
    | (MiniAppBase & {
      type: 'transaction'
      network: Network
      data: Omit<PaymentRequestData, 'transfer'>
      stakingData?: StakingData
    })
    | (MiniAppBase & {
      type: 'lightning-access'
      network: 'nimiq'
      description?: string
    })
    | (MiniAppBase & {
      type: 'lightning-payment'
      network: 'nimiq'
      data: {
        description?: string
        btcAmount: number
        asset: Asset
        amount: number
        usdtFeeAllowance: number
        fees: NonNullable<PaymentRequestData['swap']>['fees']
      }
    })
    | (MiniAppBase & {
      type: 'eth-transaction'
      network: Network
      data: {
        to: string
        from: string
        value: string // wei as hex
        data?: string
        gas: string // gas limit as hex
        maxFeePerGas?: string
        maxPriorityFeePerGas?: string
        gasPrice?: string // legacy transactions
        nonce?: number
        chainId?: string
        chainName?: string
        decodedAssetTransfer?: DecodedAssetTransfer
      }
    })
    | (MiniAppBase & {
      type: 'message'
      network: Network
      data: {
        message: string
        isHex: boolean
      }
    })
    | (MiniAppBase & {
      type: 'typed-data-funds'
      network: Network
      data: TypedDataFundsAccess
    })
    | (MiniAppBase & {
      type: 'chain'
      network: Network
      data: ChainApprovalRequest & {
        chainName?: string
      }
    })
    | (MiniAppBase & {
      type: 'deviceIdentifier'
      reason: string
    })
    | {
      type: 'widget'
      /** The widget's scope. */
      url: string
      /** From the Mini App's widget file: untrusted text. */
      widgetName: string
      /** What the widget will show as its Mini App's name, unless that is only the address. */
      appName?: string
      permissions?: WidgetPermission[]
    }
    | {
      type: 'widgetPermissions'
      /** The widget's scope. */
      url: string
      /** From the Mini App's widget file: untrusted text. */
      widgetName: string
    }
    | {
      type: 'widgetName'
      /** The widget's scope. */
      url: string
      /** The folder's address, which names on one host keep apart. */
      address: string
      /** From the Mini App's widget file: untrusted text. */
      to: string
    }

export interface MiniAppHostConfig {
  url: string
  title: string
  analyticsUrl: string
  analyticsName: string
  evmRpcUrls?: Record<string, string>

  requestUserConfirmation?: (request: UserConfirmationRequest, deadline?: number) => Promise<boolean>
  selectLightningAsset?: (app: { url: string, name: string, description?: string }, deadline?: number) => Promise<Asset | undefined>
}

const NO_FILE_ERRORS = { none: 'NO_WIDGET_FILE', unreachable: 'WIDGET_FILE_UNREACHABLE', invalid: 'INVALID_WIDGET_FILE', blocked: 'WIDGETS_BLOCKED' } as const
const REFUSAL_ERRORS: Record<WidgetRefusal, [WidgetErrorType, string]> = {
  disabled: ['WIDGETS_DISABLED', 'Widgets in My Apps are turned off in Nimiq Pay'],
  cannot_serve: ['NO_WIDGET_FILE', 'This site cannot serve widgets'],
  blocked: ['WIDGETS_BLOCKED', 'Widgets of this Mini App are not available'],
  unreadable: ['WIDGETS_UNAVAILABLE_HERE', 'Widgets in My Apps can\'t be changed right now'],
  my_apps_full: ['MY_APPS_FULL', `My Apps already holds ${WIDGET_LIMITS.widgetsInMyApps} widgets`],
  mini_app_limit: ['MINI_APP_LIMIT', `This site already has ${WIDGET_LIMITS.widgetsPerMiniApp} widgets in My Apps`],
}

function widgetIdParam(params: unknown): string {
  const id = (params as { id?: unknown } | null | undefined)?.id
  if (typeof id !== 'string' || !WIDGET_ID_RE.test(id))
    throw new InvalidRequestError('id must be a widget id from nimiq-pay-widgets.json')
  return id
}

export class MiniAppHost {
  private inAppBrowser: typeof InAppBrowser | null
  private config: MiniAppHostConfig
  private destroyed = false
  private birpc: BirpcReturn<WebviewFunctions, NativeFunctions> | null = null
  private messageFromWebviewListener: PluginListenerHandle | null = null
  private fullscreenChangeListener: PluginListenerHandle | null = null
  private urlChangeListener: PluginListenerHandle | null = null
  private pageLoadedListener: PluginListenerHandle | null = null
  private popupOpenedListener: PluginListenerHandle | null = null
  private closeListener: PluginListenerHandle | null = null
  readonly popupIds = new Set<string>()
  private currentChainId: string = '0x1'
  private ethAccountsPermission: EthAccountsPermission | null = null
  private readonly approvedChainIds = new Set<string>()
  private stopRemoteAddressWatcher: (() => void) | null = null
  private readonly sessionState: MiniAppSessionState
  private readonly evmRpcUrls: Record<string, string>
  private readonly origin: string
  /**
   * The injected bridge survives navigation and reaches popups, so only the main
   * webview, while on `origin`, may talk to the host.
   */
  private bridgeGate: BridgeGate = { urlOk: true, open: true }
  private sharedNimiqAccounts?: string
  private readonly pendingLightningInvoices = new Set<string>()
  /** After a "no", `add` answers false at once for the rest of the session, so a Mini App cannot nag. */
  private readonly declinedWidgetOffers = new Set<string>()
  /** Whole asks in order, so each sees what the one before changed, and two cannot both take My Apps' last slot. */
  private widgetSheets: Promise<void> = Promise.resolve()
  private readonly pendingWidgetAdds = new Map<string, Promise<boolean>>()
  private widgetWrites: Promise<unknown> = Promise.resolve()
  /** Logged once per session: a Mini App can repeat a refused call every few seconds, widgets on or off. */
  private readonly loggedWidgetRefusals = new Set<string>()
  private markClosed!: () => void

  private readonly closed = new Promise<void>((resolve) => {
    this.markClosed = resolve
  })

  /** Fixed at the first page load on the launch origin, so widgets keep one scope per session however the page navigates. */
  private sessionUrl: string
  private sessionLocked = false
  private lightningAccessScope: string | null = null
  private lightningAccessRequest: { scope: string, promise: Promise<boolean> } | null = null

  // Every event names the Mini App this way: a widget session's URL can hold the user's path and query.
  private get analytics() {
    return { dappUrl: this.config.analyticsUrl, dappName: this.config.analyticsName }
  }

  private getRpcUrlForChain(chainId?: string): string | undefined {
    const chain = chainId || this.currentChainId
    return this.evmRpcUrls[chain]
  }

  constructor(inAppBrowser: typeof InAppBrowser, config: MiniAppHostConfig) {
    this.inAppBrowser = inAppBrowser
    this.config = config
    this.evmRpcUrls = { ...config.evmRpcUrls }
    this.origin = new URL(config.url).origin.toLowerCase()
    this.sessionUrl = config.url
    this.setupBirpc()

    _activeMiniAppSession = {
      url: config.url,
      title: config.title,
      chainId: this.currentChainId,
      evmRpcUrls: this.evmRpcUrls,
      analyticsUrl: config.analyticsUrl,
      analyticsName: config.analyticsName,
    }
    this.sessionState = _activeMiniAppSession
    // eslint-disable-next-line ts/no-this-alias -- module-level registry of the active host
    _activeMiniAppHost = this
    isMiniAppActive.value = true

    this.stopRemoteAddressWatcher = watch(
      () => useRemoteSigner().remoteAddress?.toUserFriendlyAddress(),
      () => this.pushNimiqAccounts(),
    )
  }

  public async destroy(): Promise<void> {
    if (this.destroyed) {
      return
    }
    this.destroyed = true
    this.markClosed()
    this.stopRemoteAddressWatcher?.()
    this.stopRemoteAddressWatcher = null
    if (_activeMiniAppSession === this.sessionState) {
      _activeMiniAppSession = null
      _activeMiniAppHost = null
      isMiniAppActive.value = false
    }
    // Remove only own listeners: removeAllListeners would wipe a concurrent launch's closeEvent/browserPageLoaded
    // listeners too.
    const cleanupResults = await Promise.allSettled([
      this.inAppBrowser?.clearAllCookies(),
      this.messageFromWebviewListener?.remove(),
      this.fullscreenChangeListener?.remove(),
      this.urlChangeListener?.remove(),
      this.pageLoadedListener?.remove(),
      this.popupOpenedListener?.remove(),
      this.closeListener?.remove(),
    ])
    for (const result of cleanupResults) {
      if (result.status === 'rejected')
        logger.error('Could not clean up Mini App host', result.reason)
    }
    this.messageFromWebviewListener = null
    this.fullscreenChangeListener = null
    this.urlChangeListener = null
    this.pageLoadedListener = null
    this.popupOpenedListener = null
    this.closeListener = null
    this.birpc?.$close()
    this.birpc = null
    this.inAppBrowser = null
  }

  private setupBirpc(): void {
    if (!this.inAppBrowser) {
      return
    }

    const browser = this.inAppBrowser

    this.birpc = createBirpc<WebviewFunctions, NativeFunctions>({
      handleRequest: async (params: RequestParams): Promise<unknown> => {
        if (this.destroyed)
          throw new InternalError('Host is destroyed')

        const isWidgetRequest = params.network === 'host' && typeof params.name === 'string' && params.name.startsWith('widgets.')
        // Names only: the logs can be exported, and a host call can carry a token. A widget call is logged once answered.
        if (!isWidgetRequest)
          logger.log('[MiniAppHost] handleRequest:', params.network, params.name)

        try {
          switch (params.network) {
            case 'nimiq':
              return await this._handleNimiqMessage(params)
            case 'ethereum':
              return await this._handleEthereumMessage(params)
            case 'host': {
              const answer = await this._handleHostMessage(params)
              if (isWidgetRequest)
                logger.log('[MiniAppHost] handleRequest:', params.network, params.name)
              return answer
            }
            default:
              throw new UnknownRequestError(`Unknown network: ${params.network}`)
          }
        }
        catch (error) {
          const type = error instanceof MiniAppError ? error.type : 'INTERNAL_ERROR'
          if (isWidgetRequest && !this.loggedWidgetRefusals.has(type)) {
            this.loggedWidgetRefusals.add(type)
            logger.log('[MiniAppHost] handleRequest:', params.network, params.name, `refused with ${type}; later ${type} refusals are not logged in this session`)
          }
          // Fullscreen and widget errors are for the Mini App's developer, not the user.
          const isSilentRequest = isWidgetRequest || (params.network === 'host' && (params.name === 'setFullscreen' || params.name === 'getFullscreen'))
          const isTyped = params.network === 'nimiq' || isWidgetRequest
          if (error instanceof MiniAppError) {
            if (!isSilentRequest && !(error instanceof PermissionDeniedError) && !(error instanceof UnknownRequestError)) {
              this.showErrorToast(error.message)
            }
            throw this.createRpcError(this.errorCode(error), error.message, isTyped ? error.type : undefined, params.network === 'nimiq' ? error.data : undefined)
          }
          const message = `An unknown error occurred: ${(error as Error).message}`
          if (!isSilentRequest)
            this.showErrorToast(message)
          throw this.createRpcError(-32603, message, isTyped ? 'INTERNAL_ERROR' : undefined)
        }
      },
      requestChainApproval: async (request: ChainApprovalRequest): Promise<boolean> => {
        if (!this.config.requestUserConfirmation) {
          throw new InternalError('Confirmation handler not provided')
        }

        const numericChainId = parseChainId(request.chainId)
        const chainName = request.chainName || (numericChainId ? EVM_CHAIN_NAMES[numericChainId] : undefined)
        const customRpcUrl = numericChainId && this.isAllowedChain(numericChainId) ? undefined : request.rpcUrl
        const confirmed = await this.config.requestUserConfirmation({
          url: this.config.url,
          name: this.config.title,
          type: 'chain',
          data: {
            ...request,
            chainName,
            rpcUrl: customRpcUrl,
          },
          network: 'ethereum',
        })

        if (!confirmed) {
          trackWeb3Request({
            requestType: request.action === 'add' ? 'add_chain' : 'switch_chain',
            blockchain: 'ethereum',
            ...this.analytics,
            approved: false,
            success: false,
            chainId: request.chainId,
          })
        }
        else if (numericChainId) {
          const chainId = `0x${numericChainId.toString(16)}`
          this.approvedChainIds.add(chainId)
          if (request.action === 'add' && customRpcUrl) {
            logger.log('[MiniAppHost] Chain added:', chainId, 'RPC:', customRpcUrl)
            this.evmRpcUrls[chainId] = customRpcUrl
            trackWeb3Request({ requestType: 'add_chain', blockchain: 'ethereum', ...this.analytics, approved: true, success: true, chainId })
          }
        }

        return confirmed
      },
      onUnsupportedChain: (chainId: string): void => {
        logger.log('[MiniAppHost] Unsupported chain requested:', chainId)
        this.showErrorToast(i18n.t('This network is not supported by Nimiq Pay'))
        trackWeb3Request({ requestType: 'switch_chain', blockchain: 'ethereum', ...this.analytics, approved: false, success: false, chainId })
      },
      onChainAdded: (): void => {},
      onChainChanged: (chainId: string): void => {
        if (this.destroyed || !this.approvedChainIds.has(chainId)) {
          logger.warn('[MiniAppHost] Ignoring unapproved chain change:', chainId)
          return
        }
        const previousChainId = this.currentChainId
        this.currentChainId = chainId
        this.sessionState.chainId = chainId
        logger.log('[MiniAppHost] Chain changed to:', chainId)
        trackChainSwitched(this.config.analyticsUrl, previousChainId, chainId)
        trackWeb3Request({ requestType: 'switch_chain', blockchain: 'ethereum', ...this.analytics, approved: true, success: true, chainId })

        const newRpcUrl = this.getRpcUrlForChain(chainId)
        if (newRpcUrl) {
          this.birpc?.updateRpcUrl(newRpcUrl)
        }

        const numericChainId = Number(chainId)
        Toast.show({
          text: i18n.t('Switched to {chain}', { chain: EVM_CHAIN_NAMES[numericChainId] ?? `Chain ${numericChainId}` }),
          duration: 'short',
          position: 'bottom',
        })
      },
    }, {
      post: (data) => {
        const mainId = this.bridgeGate.mainId
        if (this.destroyed || !browser || mainId === undefined || !this.bridgeGate.open)
          return
        logger.log('[MiniAppHost] birpc post:', data)
        // Without an id the plugin broadcasts to every webview, popups included.
        browser.postMessage({ detail: data, id: mainId })
      },
      on: (fn) => {
        browser.addListener('messageFromWebview', (event) => {
          const id = event.id ?? ''
          if (event.detail && this.isMainWebview(id) && this.bridgeGate.open)
            fn(event.detail)
        }).then((handle: PluginListenerHandle) => {
          if (this.destroyed)
            void handle.remove()
          else
            this.messageFromWebviewListener = handle
        })
      },
      // Fire-and-forget host→webview methods. Without this birpc treats them as
      // request/response and the discarded promises would reject with a 120s
      // timeout if the webview disappears mid-flight (unhandledrejection).
      eventNames: ['updateRpcUrl', 'nimiqAccountsChanged', 'fullscreenChanged'],
      timeout: 120_000,
    })

    void browser.addListener('fullscreenChange', ({ enabled }) => {
      if (!this.destroyed && _activeMiniAppSession === this.sessionState)
        this.birpc?.fullscreenChanged.asEvent(enabled)
    }).then((handle) => {
      if (this.destroyed)
        void handle.remove()
      else
        this.fullscreenChangeListener = handle
    }).catch(error => logger.error('Could not observe Mini App fullscreen changes', error))

    void browser.addListener('urlChangeEvent', ({ id, url }) => {
      if (!this.isMainWebview(id ?? ''))
        return
      const origin = safeOrigin(url, '')
      const gate = this.bridgeGate
      gate.urlOk = origin === this.origin
      // Close at once; reopen only on browserPageLoaded. iOS reports the URL when a
      // navigation starts, so a foreign page that starts navigating back to the
      // Mini App must not regain the bridge before its document is replaced.
      if (!gate.urlOk) {
        gate.open = false
        logger.warn('[MiniAppHost] Webview left the Mini App origin; bridge paused:', origin)
      }
      else if (!this.sessionLocked) {
        this.sessionUrl = url
      }
    }).then((handle) => {
      if (this.destroyed)
        void handle.remove()
      else
        this.urlChangeListener = handle
    }).catch(error => logger.error('Could not observe Mini App navigation', error))

    void browser.addListener('browserPageLoaded', ({ id }: { id?: string }) => {
      if (this.isMainWebview(id ?? '')) {
        this.bridgeGate.open = this.bridgeGate.urlOk
        this.sessionLocked ||= this.bridgeGate.open
        this.pushNimiqAccounts()
      }
    }).then((handle) => {
      if (this.destroyed)
        void handle.remove()
      else
        this.pageLoadedListener = handle
    }).catch(error => logger.error('Could not observe Mini App page loads', error))

    void browser.addListener('popupWindowOpened', ({ id }) => {
      this.popupIds.add(id)
    }).then((handle) => {
      if (this.destroyed)
        void handle.remove()
      else
        this.popupOpenedListener = handle
    }).catch(error => logger.error('Could not observe Mini App popups', error))

    void browser.addListener('closeEvent', ({ id }) => {
      if (id)
        this.popupIds.delete(id)
    }).then((handle) => {
      if (this.destroyed)
        void handle.remove()
      else
        this.closeListener = handle
    }).catch(error => logger.error('Could not observe Mini App popup closes', error))
  }

  get mainId(): string | undefined {
    return this.bridgeGate.mainId
  }

  isMainWebview(id: string): boolean {
    this.bridgeGate.mainId ??= id
    return id === this.bridgeGate.mainId
  }

  private showErrorToast(message: string): void {
    const displayMessage = message.length > 100
      ? `${message.slice(0, 97)}...`
      : message

    Toast.show({
      text: displayMessage,
      duration: 'long',
      position: 'top', // Note: Android 12+ always shows at bottom
    })
  }

  private errorCode(error: MiniAppError): number {
    if (error instanceof PermissionDeniedError)
      return USER_REJECTED_REQUEST_CODE
    if (error instanceof UnknownRequestError)
      return 4200
    if (error instanceof InvalidRequestError || error instanceof WidgetRequestError)
      return -32602
    if (error instanceof InvalidTransactionError || error instanceof DuplicateLightningPaymentError)
      return -32602
    if (error instanceof TransactionOutcomeUnknownError)
      return TRANSACTION_OUTCOME_UNKNOWN_CODE
    if (error instanceof NetworkError)
      return -32000
    return -32603
  }

  // Plain object — Error objects don't serialize correctly over birpc
  private createRpcError(code: number, message: string, type?: string, data?: unknown): { code: number, message: string, type?: string, data?: unknown } {
    return { code, message, ...(type ? { type } : {}), ...(data !== undefined ? { data } : {}) }
  }

  private getEthPermissions(): EthAccountsPermission[] {
    return this.ethAccountsPermission ? [this.ethAccountsPermission] : []
  }

  private ensureEthAccountsPermission(address: string): EthAccountsPermission {
    if (this.ethAccountsPermission) {
      return this.ethAccountsPermission
    }

    const permission: EthAccountsPermission = {
      caveats: [
        {
          type: 'restrictReturnedAccounts',
          value: [address],
        },
      ],
      date: Date.now(),
      id: generateUUID(),
      invoker: this.config.url,
      parentCapability: 'eth_accounts',
    }

    this.ethAccountsPermission = permission
    return permission
  }

  private validateWalletRequestPermissions(params: unknown): void {
    if (!Array.isArray(params) || params.length !== 1) {
      throw new InvalidTransactionError('Invalid wallet_requestPermissions parameters')
    }

    const [request] = params
    if (typeof request !== 'object' || request === null || Array.isArray(request)) {
      throw new InvalidTransactionError('Invalid wallet_requestPermissions parameters')
    }

    const entries = Object.entries(request as Record<string, unknown>)
    if (entries.length !== 1) {
      throw new InvalidTransactionError('Invalid wallet_requestPermissions parameters')
    }

    const [capability, capabilityParams] = entries[0]
    if (capability !== 'eth_accounts') {
      throw new UnknownRequestError(`Unsupported permission capability: ${capability}`)
    }

    if (
      typeof capabilityParams !== 'object'
      || capabilityParams === null
      || Array.isArray(capabilityParams)
    ) {
      throw new InvalidTransactionError('Invalid wallet_requestPermissions parameters')
    }
  }

  private async requestWalletPermissions(params: unknown): Promise<EthAccountsPermission[]> {
    this.validateWalletRequestPermissions(params)

    if (this.ethAccountsPermission) {
      return this.getEthPermissions()
    }

    await this.listEthAccounts()
    return this.getEthPermissions()
  }

  private async _handleEthereumMessage(message: RequestParams) {
    logger.log('[MiniAppHost] Handling Ethereum message:', message)
    const params = message.params ?? message.object

    switch (message.name) {
      case 'requestAccounts':
        return this.listEthAccounts()
      case 'wallet_requestPermissions':
        return this.requestWalletPermissions(params)
      case 'wallet_getPermissions':
        return this.getEthPermissions()
      case 'signMessage':
      case 'signPersonalMessage':
        return this.signPersonalMessage(params)
      case 'signTypedMessage':
        return this.signTypedMessage(params)
      case 'signTransaction':
        return this.signEthTransaction(params)
      default:
        throw new UnknownRequestError(`Unknown Ethereum method: ${message.name}`)
    }
  }

  private isAllowedChain(chainId: number): boolean {
    return ALLOWED_EVM_CHAIN_IDS.has(chainId)
  }

  private decodeKnownPolygonUsdtTransfer({
    to,
    data,
    chainId,
  }: {
    to: string
    data?: string
    chainId?: number
  }): DecodedAssetTransfer | null {
    if (!data || data === '0x')
      return null

    const transferSelector = erc20Interface.getFunction('transfer')?.selector
    if (!transferSelector || !data.startsWith(transferSelector))
      return null

    if (chainId !== polygonUsdtConfig.networkId || !addressesEqual(to, polygonUsdtConfig.tokenContract))
      return null

    let parsed: ReturnType<Interface['parseTransaction']>
    try {
      parsed = erc20Interface.parseTransaction({ data })
    }
    catch {
      throw new InvalidTransactionError('Invalid Polygon USDT transfer calldata')
    }

    if (!parsed || parsed.name !== 'transfer')
      throw new InvalidTransactionError('Invalid Polygon USDT transfer calldata')

    return {
      assetSymbol: 'USDT',
      network: 'Polygon',
      recipient: getAddress(String(parsed.args[0])),
      amount: formatUsdtAmount(Number(parsed.args[1]), 'en-US'),
      tokenAddress: polygonUsdtConfig.tokenContract,
    }
  }

  private static readonly RPC_TIMEOUT_MS = 30000

  private async rpcCall(params: unknown): Promise<unknown> {
    if (typeof params !== 'object' || params === null) {
      throw new InternalError('Invalid parameters for rpcCall')
    }

    const { rpcUrl, payload } = params as { rpcUrl?: string, payload?: unknown }

    if (!rpcUrl || typeof rpcUrl !== 'string') {
      throw new InternalError('Missing or invalid rpcUrl parameter')
    }

    if (!payload || typeof payload !== 'object') {
      throw new InternalError('Missing or invalid payload parameter')
    }

    logger.log('[MiniAppHost] rpcCall fetching:', rpcUrl, 'with payload:', payload)

    let response: Response
    try {
      response = await fetch(rpcUrl, {
        method: 'POST',
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(MiniAppHost.RPC_TIMEOUT_MS),
      })
    }
    catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new NetworkError(`RPC request timed out after ${MiniAppHost.RPC_TIMEOUT_MS}ms`, { cause: error })
      }
      throw new NetworkError(`RPC request failed: ${(error as Error).message}`)
    }

    if (!response.ok) {
      throw new NetworkError(`RPC request failed with status ${response.status}: ${response.statusText}`)
    }

    const data = await response.json()
    logger.log('[MiniAppHost] rpcCall response:', JSON.stringify(data))
    return data
  }

  private async listEthAccounts(): Promise<string[]> {
    if (this.ethAccountsPermission) {
      const cachedAddress = this.ethAccountsPermission.caveats
        .find(c => c.type === 'restrictReturnedAccounts')
        ?.value[0]
      if (cachedAddress) {
        trackWeb3Request({ requestType: 'request_accounts', blockchain: 'ethereum', ...this.analytics, approved: true, success: true })
        return [cachedAddress]
      }
    }

    if (!this.config.requestUserConfirmation) {
      throw new InternalError('Confirmation handler not provided')
    }
    const confirmed = await this.config.requestUserConfirmation({
      url: this.config.url,
      name: this.config.title,
      type: 'accounts',
      network: 'ethereum',
    })
    if (!confirmed) {
      trackWeb3Request({ requestType: 'request_accounts', blockchain: 'ethereum', ...this.analytics, approved: false, success: false })
      throw new PermissionDeniedError(USER_REJECTED_REQUEST_MESSAGE)
    }

    const { data: ethAddress, error } = useLocalWallet().getEthAddress()
    if (error) {
      throw new InternalError(`Failed to get Ethereum address: ${error}`)
    }
    if (!ethAddress) {
      throw new InternalError('Failed to get Ethereum address: wallet address not available')
    }

    this.ensureEthAccountsPermission(ethAddress)
    trackWeb3Request({ requestType: 'request_accounts', blockchain: 'ethereum', ...this.analytics, approved: true, success: true })
    return [ethAddress]
  }

  private async signPersonalMessage(params: unknown): Promise<string> {
    if (typeof params !== 'object' || params === null) {
      logger.error('[MiniAppHost] Invalid parameters for signPersonalMessage:', params)
      throw new InternalError('Invalid parameters for signPersonalMessage')
    }

    const { data, address } = params as { data?: string, address?: string }

    if (!data) {
      logger.error('[MiniAppHost] Missing data parameter for signPersonalMessage')
      throw new InternalError('Missing data parameter for signPersonalMessage')
    }
    if (!address) {
      logger.error('[MiniAppHost] Missing address parameter for signPersonalMessage')
      throw new InternalError('Missing address parameter for signPersonalMessage')
    }
    if (!isValidEthAddress(address)) {
      logger.error('[MiniAppHost] Invalid Ethereum address for signPersonalMessage:', address)
      throw new InternalError('Invalid Ethereum address format')
    }

    const isHex = data.startsWith('0x')
    const messageToDisplay = isHex
      ? new TextDecoder().decode(hexToBytes(data))
      : data

    if (!this.config.requestUserConfirmation) {
      throw new InternalError('Confirmation handler not provided')
    }

    logger.log('[MiniAppHost] Requesting user confirmation for message signing:', messageToDisplay)
    const confirmed = await this.config.requestUserConfirmation({
      url: this.config.url,
      name: this.config.title,
      type: 'message',
      data: { message: messageToDisplay, isHex: false },
      network: 'ethereum',
    })
    if (!confirmed) {
      trackWeb3Request({ requestType: 'sign_message', blockchain: 'ethereum', ...this.analytics, approved: false, success: false })
      throw new PermissionDeniedError(USER_REJECTED_REQUEST_MESSAGE)
    }

    const { data: ethWallet, error } = useLocalWallet().getEthWallet()
    if (error || !ethWallet) {
      throw new InternalError(`Failed to get Ethereum wallet: ${error || 'wallet not available'}`)
    }
    if (!addressesEqual(ethWallet.address, address)) {
      logger.warn('[MiniAppHost] Address mismatch', { requested: address, wallet: ethWallet.address })
      throw new InvalidRequestError(ETH_ADDRESS_MISMATCH_MESSAGE)
    }

    // Sign the message - for hex data, pass raw bytes; ethers.js handles personal_sign prefix
    const messageToSign = isHex ? hexToBytes(data) : data
    const signature = await ethWallet.signMessage(messageToSign)
    trackWeb3Request({ requestType: 'sign_message', blockchain: 'ethereum', ...this.analytics, approved: true, success: true })
    return signature
  }

  private async signTypedMessage(params: unknown): Promise<string> {
    if (typeof params !== 'object' || params === null) {
      throw new InternalError('Invalid parameters for signTypedMessage')
    }

    const { raw, address } = params as { raw?: string, address?: string }

    if (!raw) {
      throw new InternalError('Missing raw parameter for signTypedMessage')
    }
    if (!address) {
      throw new InternalError('Missing address parameter for signTypedMessage')
    }
    if (!isValidEthAddress(address)) {
      throw new InternalError('Invalid Ethereum address format')
    }

    let typedData: TypedData
    try {
      typedData = JSON.parse(raw)
    }
    catch {
      throw new InternalError('Failed to parse typed data JSON')
    }

    if (!typedData.types || !typedData.domain || !typedData.primaryType || !typedData.message) {
      throw new InternalError('Invalid typed data: missing required EIP-712 fields (types, domain, primaryType, message)')
    }

    // ethers signs the root struct of `types` and ignores the request's primaryType
    const { EIP712Domain, ...types } = typedData.types
    let signedPrimaryType: string | undefined
    try {
      signedPrimaryType = TypedDataEncoder.getPrimaryType(types)
    }
    catch {}
    if (signedPrimaryType !== typedData.primaryType) {
      throw new InvalidRequestError(`Invalid typed data: primaryType ${typedData.primaryType} is not the root type of types`)
    }

    const typedChainId = parseChainId((typedData.domain as { chainId?: unknown })?.chainId)
    const currentChainNumber = parseChainId(this.currentChainId)
    if (typedChainId) {
      if (!this.isAllowedChain(typedChainId)) {
        throw new InvalidTransactionError(`Unsupported chainId in typed data: ${typedChainId}`)
      }
      if (currentChainNumber && typedChainId !== currentChainNumber) {
        throw new InvalidTransactionError(
          `Typed data chainId (${typedChainId}) doesn't match current chain (${currentChainNumber})`,
        )
      }
    }

    const { name, chainId, verifyingContract } = typedData.domain
    const displayMessage = [
      `Domain: ${name || 'Unknown'}`,
      `Chain: ${chainId ?? 'Unknown'}`,
      ...(verifyingContract ? [`Contract: ${verifyingContract}`] : []),
      `Type: ${typedData.primaryType}`,
      '',
      `Message:\n${JSON.stringify(typedData.message, null, 2)}`,
    ].join('\n')
    const fundsAccess = decodeTypedDataFundsAccess(typedData)

    if (!this.config.requestUserConfirmation) {
      throw new InternalError('Confirmation handler not provided')
    }
    const confirmed = await this.config.requestUserConfirmation(fundsAccess
      ? { url: this.config.url, name: this.config.title, type: 'typed-data-funds', data: fundsAccess, network: 'ethereum' }
      : { url: this.config.url, name: this.config.title, type: 'message', data: { message: displayMessage, isHex: false }, network: 'ethereum' })
    if (!confirmed) {
      trackWeb3Request({ requestType: 'sign_typed_data', blockchain: 'ethereum', ...this.analytics, approved: false, success: false, typedDataFundsAccess: fundsAccess?.kind })
      throw new PermissionDeniedError(USER_REJECTED_REQUEST_MESSAGE)
    }

    const { data: ethWallet, error } = useLocalWallet().getEthWallet()
    if (error || !ethWallet) {
      throw new InternalError(`Failed to get Ethereum wallet: ${error || 'wallet not available'}`)
    }
    if (!addressesEqual(ethWallet.address, address)) {
      logger.warn('[MiniAppHost] Address mismatch', { requested: address, wallet: ethWallet.address })
      throw new InvalidRequestError(ETH_ADDRESS_MISMATCH_MESSAGE)
    }

    const signature = await ethWallet.signTypedData(typedData.domain, types, typedData.message)
    trackWeb3Request({ requestType: 'sign_typed_data', blockchain: 'ethereum', ...this.analytics, approved: true, success: true, typedDataFundsAccess: fundsAccess?.kind })
    return signature
  }

  private async signEthTransaction(params: unknown): Promise<string> {
    const requestStart = Date.now()
    const deadline = requestStart + MINI_APP_REQUEST_TIMEOUT_MS
    logger.log('[ETH_TX] Step 1 - Raw params received:', JSON.stringify(params))

    let txParams: {
      to: string
      from: string
      value?: string
      data?: string
      gas?: string
      gasLimit?: string
      maxFeePerGas?: string
      maxPriorityFeePerGas?: string
      gasPrice?: string
      nonce?: string | number
      chainId?: string
    }

    if (Array.isArray(params) && params.length > 0) {
      txParams = params[0] as typeof txParams
    }
    else if (params && typeof params === 'object' && 'from' in params) {
      txParams = params as typeof txParams
    }
    else {
      throw new InternalError('Invalid parameters for signTransaction')
    }

    logger.log('[ETH_TX] Step 2 - Parsed txParams:', {
      to: txParams.to,
      from: txParams.from,
      value: txParams.value,
      data: txParams.data ? `${txParams.data.slice(0, 10)}...` : undefined,
      gas: txParams.gas,
      gasLimit: txParams.gasLimit,
      maxFeePerGas: txParams.maxFeePerGas,
      maxPriorityFeePerGas: txParams.maxPriorityFeePerGas,
      gasPrice: txParams.gasPrice,
      nonce: txParams.nonce,
      nonceType: typeof txParams.nonce,
      chainId: txParams.chainId,
    })

    if (!txParams.to || !txParams.from) {
      throw new InternalError('Transaction must include "to" and "from" addresses')
    }

    if (!isValidEthAddress(txParams.to)) {
      throw new InternalError('Invalid "to" address format')
    }
    if (!isValidEthAddress(txParams.from)) {
      throw new InternalError('Invalid "from" address format')
    }

    const gasLimit = txParams.gas || txParams.gasLimit

    const currentChainNumber = parseChainId(this.currentChainId)
    let validatedChainIdNumber: number | undefined
    if (txParams.chainId) {
      const txChainIdNumber = parseChainId(txParams.chainId)
      if (!txChainIdNumber) {
        throw new InvalidTransactionError('Invalid chainId for Ethereum transaction')
      }
      if (currentChainNumber && txChainIdNumber !== currentChainNumber) {
        throw new InvalidTransactionError(
          `Transaction chainId (${txChainIdNumber}) doesn't match current chain (${currentChainNumber})`,
        )
      }
      validatedChainIdNumber = txChainIdNumber
    }
    else if (currentChainNumber) {
      validatedChainIdNumber = currentChainNumber
    }
    if (validatedChainIdNumber && !this.isAllowedChain(validatedChainIdNumber)) {
      throw new InvalidTransactionError(`Unsupported chainId for Ethereum transaction: ${validatedChainIdNumber}`)
    }

    const decodedAssetTransfer = this.decodeKnownPolygonUsdtTransfer({
      to: txParams.to,
      data: txParams.data,
      chainId: validatedChainIdNumber,
    })
    const nativeValue = BigInt(txParams.value || '0x0')
    if (decodedAssetTransfer && nativeValue > 0n)
      throw new InvalidTransactionError('Polygon USDT transfers must not include a native token value')

    const chainName = validatedChainIdNumber ? EVM_CHAIN_NAMES[validatedChainIdNumber] : undefined

    const rpcUrl = this.getRpcUrlForChain(validatedChainIdNumber ? `0x${validatedChainIdNumber.toString(16)}` : undefined)

    logger.log('[ETH_TX] Step 3 - Nonce analysis:', {
      nonceProvided: txParams.nonce !== undefined,
      nonceRawValue: txParams.nonce,
      nonceParsed: typeof txParams.nonce === 'string'
        ? Number.parseInt(txParams.nonce, 16)
        : txParams.nonce,
    })

    let resolvedNonce: number | undefined
    if (rpcUrl) {
      try {
        const nonceResponse = await this.rpcCall({
          rpcUrl,
          payload: {
            jsonrpc: '2.0',
            id: Date.now(),
            method: 'eth_getTransactionCount',
            params: [txParams.from, 'pending'],
          },
        })
        const onChainNonce = (nonceResponse as { result?: string }).result
        const onChainNonceDec = onChainNonce ? Number.parseInt(onChainNonce, 16) : undefined
        logger.log('[ETH_TX] Step 3b - On-chain nonce (pending):', {
          onChainNonce,
          onChainNonceDec,
          txNonce: txParams.nonce,
          match: txParams.nonce !== undefined && onChainNonceDec !== undefined
            ? onChainNonceDec === (typeof txParams.nonce === 'string'
              ? Number.parseInt(txParams.nonce, 16)
              : txParams.nonce)
            : 'nonce not provided by dApp',
        })

        if (txParams.nonce === undefined && onChainNonceDec !== undefined) {
          resolvedNonce = onChainNonceDec
          logger.log('[ETH_TX] Step 3c - Auto-resolved nonce from RPC:', resolvedNonce)
        }
      }
      catch (e) {
        logger.warn('[ETH_TX] Step 3b - Failed to fetch on-chain nonce:', (e as Error).message)
      }
    }

    let resolvedMaxFeePerGas: bigint | undefined
    let resolvedMaxPriorityFeePerGas: bigint | undefined
    let resolvedGasPrice: bigint | undefined

    if (!txParams.maxFeePerGas && !txParams.maxPriorityFeePerGas && !txParams.gasPrice) {
      if (rpcUrl) {
        logger.log('[ETH_TX] Step 3d - No gas pricing provided, fetching from RPC')
        try {
          const [gasPriceResponse, maxPriorityFeeResponse] = await Promise.all([
            this.rpcCall({ rpcUrl, payload: { jsonrpc: '2.0', id: Date.now(), method: 'eth_gasPrice', params: [] } }),
            this.rpcCall({ rpcUrl, payload: { jsonrpc: '2.0', id: Date.now() + 1, method: 'eth_maxPriorityFeePerGas', params: [] } }).catch(() => null),
          ])

          const gasPriceHex = (gasPriceResponse as { result?: string }).result
          const maxPriorityFeeHex = (maxPriorityFeeResponse as { result?: string } | null)?.result

          if (maxPriorityFeeHex && gasPriceHex) {
            resolvedMaxPriorityFeePerGas = BigInt(maxPriorityFeeHex)
            resolvedMaxFeePerGas = BigInt(gasPriceHex) * 2n
            logger.log('[ETH_TX] Step 3e - Resolved EIP-1559 gas:', {
              maxFeePerGas: resolvedMaxFeePerGas.toString(),
              maxPriorityFeePerGas: resolvedMaxPriorityFeePerGas.toString(),
            })
          }
          else if (gasPriceHex) {
            resolvedGasPrice = BigInt(gasPriceHex)
            logger.log('[ETH_TX] Step 3e - Resolved legacy gasPrice:', resolvedGasPrice.toString())
          }
        }
        catch (e) {
          logger.warn('[ETH_TX] Step 3e - Failed to fetch gas prices:', (e as Error).message)
        }
      }
      else {
        logger.warn('[ETH_TX] No RPC URL available to fetch gas prices')
      }
    }

    let resolvedGasLimit: string | undefined = gasLimit
    if (!resolvedGasLimit && rpcUrl) {
      logger.log('[ETH_TX] Step 3f - No gas limit provided, estimating from RPC')
      try {
        const estimateResponse = await this.rpcCall({
          rpcUrl,
          payload: {
            jsonrpc: '2.0',
            id: Date.now(),
            method: 'eth_estimateGas',
            params: [{
              from: txParams.from,
              to: txParams.to,
              value: txParams.value || '0x0',
              data: txParams.data,
            }],
          },
        })
        const estimatedGas = (estimateResponse as { result?: string }).result
        if (estimatedGas) {
          const estimated = BigInt(estimatedGas)
          const buffered = estimated + (estimated * 20n / 100n)
          resolvedGasLimit = `0x${buffered.toString(16)}`
          logger.log('[ETH_TX] Step 3g - Estimated gas:', { estimated: estimated.toString(), buffered: buffered.toString() })
        }
      }
      catch (e) {
        logger.warn('[ETH_TX] Step 3g - Failed to estimate gas:', (e as Error).message)
      }
    }

    if (!resolvedGasLimit) {
      throw new InternalError('Transaction must include "gas" or "gasLimit", and estimation failed')
    }

    const finalMaxFeePerGas = txParams.maxFeePerGas || (resolvedMaxFeePerGas ? `0x${resolvedMaxFeePerGas.toString(16)}` : undefined)
    const finalMaxPriorityFeePerGas = txParams.maxPriorityFeePerGas || (resolvedMaxPriorityFeePerGas ? `0x${resolvedMaxPriorityFeePerGas.toString(16)}` : undefined)
    const finalGasPrice = txParams.gasPrice || (resolvedGasPrice && !finalMaxFeePerGas ? `0x${resolvedGasPrice.toString(16)}` : undefined)
    const finalNonce = txParams.nonce !== undefined
      ? (typeof txParams.nonce === 'string' ? Number.parseInt(txParams.nonce, 16) : txParams.nonce)
      : resolvedNonce

    if (!this.config.requestUserConfirmation) {
      throw new InternalError('Confirmation handler not provided')
    }

    const sheetWaitMs = Date.now() - requestStart
    const confirmed = await this.config.requestUserConfirmation({
      url: this.config.url,
      name: this.config.title,
      type: 'eth-transaction',
      data: {
        to: txParams.to,
        from: txParams.from,
        value: txParams.value || '0x0',
        data: txParams.data,
        gas: resolvedGasLimit,
        maxFeePerGas: finalMaxFeePerGas,
        maxPriorityFeePerGas: finalMaxPriorityFeePerGas,
        gasPrice: finalGasPrice,
        nonce: finalNonce,
        chainId: txParams.chainId,
        chainName,
        decodedAssetTransfer: decodedAssetTransfer || undefined,
      },
      network: 'ethereum',
    }, deadline)

    if (!confirmed) {
      trackWeb3Request({ requestType: 'sign_transaction', blockchain: 'ethereum', ...this.analytics, approved: false, success: false, chainId: this.currentChainId, timedOut: timedOutBy(deadline), sheetWaitMs })
      throw new PermissionDeniedError(USER_REJECTED_REQUEST_MESSAGE)
    }

    const { data: ethWallet, error } = useLocalWallet().getEthWallet()
    if (error || !ethWallet) {
      throw new InternalError(`Failed to get Ethereum wallet: ${error || 'wallet not available'}`)
    }
    if (!addressesEqual(ethWallet.address, txParams.from)) {
      logger.warn('[ETH_TX] Address mismatch', { requested: txParams.from, wallet: ethWallet.address })
      throw new InvalidRequestError(ETH_ADDRESS_MISMATCH_MESSAGE)
    }

    const tx: {
      to: string
      value?: bigint
      data?: string
      gasLimit: bigint
      maxFeePerGas?: bigint
      maxPriorityFeePerGas?: bigint
      gasPrice?: bigint
      nonce?: number
      chainId?: bigint
    } = {
      to: txParams.to,
      gasLimit: BigInt(resolvedGasLimit),
    }

    if (txParams.value)
      tx.value = nativeValue

    if (txParams.data && txParams.data !== '0x') {
      tx.data = txParams.data
    }

    if (txParams.maxFeePerGas) {
      tx.maxFeePerGas = BigInt(txParams.maxFeePerGas)
    }
    else if (resolvedMaxFeePerGas) {
      tx.maxFeePerGas = resolvedMaxFeePerGas
    }
    if (txParams.maxPriorityFeePerGas) {
      tx.maxPriorityFeePerGas = BigInt(txParams.maxPriorityFeePerGas)
    }
    else if (resolvedMaxPriorityFeePerGas) {
      tx.maxPriorityFeePerGas = resolvedMaxPriorityFeePerGas
    }
    if (txParams.gasPrice) {
      tx.gasPrice = BigInt(txParams.gasPrice)
    }
    else if (resolvedGasPrice && !tx.maxFeePerGas) {
      tx.gasPrice = resolvedGasPrice
    }

    if (txParams.nonce !== undefined) {
      tx.nonce = typeof txParams.nonce === 'string' ? Number.parseInt(txParams.nonce, 16) : txParams.nonce
    }
    else if (resolvedNonce !== undefined) {
      tx.nonce = resolvedNonce
    }

    if (validatedChainIdNumber)
      tx.chainId = BigInt(validatedChainIdNumber)

    logger.log('[ETH_TX] Step 4 - Built tx object:', {
      to: tx.to,
      value: tx.value?.toString(),
      gasLimit: tx.gasLimit?.toString(),
      maxFeePerGas: tx.maxFeePerGas?.toString(),
      maxPriorityFeePerGas: tx.maxPriorityFeePerGas?.toString(),
      gasPrice: tx.gasPrice?.toString(),
      nonce: tx.nonce,
      chainId: tx.chainId?.toString(),
      hasData: !!tx.data,
    })

    const signedTx = await ethWallet.signTransaction(tx)
    const signedTxHash = keccak256(signedTx)

    logger.log('[ETH_TX] Step 5 - Transaction signed:', {
      signedTxHash,
      signedTxLength: signedTx.length,
      signedTxPreview: `${signedTx.slice(0, 22)}...${signedTx.slice(-20)}`,
    })

    if (!rpcUrl) {
      throw new NetworkError('Missing Ethereum RPC URL to broadcast transaction')
    }

    if (Date.now() + MiniAppHost.RPC_TIMEOUT_MS > requestStart + MINI_APP_PROVIDER_TIMEOUT_MS)
      throw new NetworkError('Request timed out before the transaction was sent')

    logger.log('[ETH_TX] Step 6 - Broadcasting via RPC:', { rpcUrl, method: 'eth_sendRawTransaction' })
    const broadcastStart = Date.now()
    let broadcastMs: number | undefined
    let txHash: string
    try {
      const rpcResponse = await this.rpcCall({
        rpcUrl,
        payload: {
          jsonrpc: '2.0',
          id: Date.now(),
          method: 'eth_sendRawTransaction',
          params: [signedTx],
        },
      })
      broadcastMs = Date.now() - broadcastStart

      logger.log('[ETH_TX] Step 7 - RPC response:', JSON.stringify(rpcResponse))

      if (!rpcResponse || typeof rpcResponse !== 'object') {
        throw new NetworkError('Invalid RPC response while broadcasting transaction')
      }

      if ('error' in rpcResponse && (rpcResponse as { error?: { message?: string } }).error) {
        const rpcError = (rpcResponse as { error?: { message?: string, code?: number, data?: unknown } }).error
        logger.error('[ETH_TX] Step 7 - RPC error details:', {
          message: rpcError?.message,
          code: rpcError?.code,
          data: rpcError?.data,
        })
        throw new NetworkError(rpcError?.message || 'RPC error while broadcasting transaction')
      }

      const result = (rpcResponse as { result?: string }).result
      if (!result || typeof result !== 'string') {
        throw new NetworkError('RPC response missing transaction hash')
      }
      txHash = result
    }
    catch (error) {
      const broadcastResult = broadcastMs !== undefined
        ? 'rpc_error'
        : (error as { cause?: { name?: string } }).cause?.name === 'TimeoutError' ? 'timeout' : 'network_error'
      trackWeb3Request({ requestType: 'sign_transaction', blockchain: 'ethereum', ...this.analytics, approved: true, success: false, chainId: this.currentChainId, sheetWaitMs, broadcastMs: broadcastMs ?? Date.now() - broadcastStart, broadcastResult })
      if (broadcastResult !== 'rpc_error')
        this.trackUnknownBroadcastOutcome({ txHash: signedTxHash, rpcUrl, broadcastResult })
      throw error
    }

    logger.log('[ETH_TX] Step 8 - Transaction broadcast success:', { txHash })

    const effectiveChainId = tx.chainId ? Number(tx.chainId) : validatedChainIdNumber
    this.refreshPolygonUsdtStateAfterBroadcast({
      txHash,
      rpcUrl,
      chainId: effectiveChainId,
    })

    trackWeb3Request({ requestType: 'sign_transaction', blockchain: 'ethereum', ...this.analytics, approved: true, success: true, chainId: this.currentChainId, sheetWaitMs, broadcastMs, broadcastResult: 'hash' })
    return txHash
  }

  private trackUnknownBroadcastOutcome({
    txHash,
    rpcUrl,
    broadcastResult,
  }: {
    txHash: string
    rpcUrl: string
    broadcastResult: 'timeout' | 'network_error'
  }): void {
    const chainId = this.currentChainId

    void (async () => {
      let answered = false
      for (let attempt = 0; attempt < 10; attempt++) {
        await sleep(15_000)
        try {
          const response = await this.rpcCall({
            rpcUrl,
            payload: {
              jsonrpc: '2.0',
              id: Date.now() + attempt,
              method: 'eth_getTransactionByHash',
              params: [txHash],
            },
          })
          const result = (response as { result?: unknown } | undefined)?.result
          if (result) {
            trackEvmBroadcastUnknownResolved({ ...this.analytics, chainId, broadcastResult, landed: true })
            return
          }
          // Only `result: null` means the node does not know the tx; an error body answers nothing.
          if (result === null)
            answered = true
        }
        catch (error) {
          logger.warn('[ETH_TX] Lookup of unconfirmed broadcast failed', { txHash, error: (error as Error).message })
        }
      }

      if (answered)
        trackEvmBroadcastUnknownResolved({ ...this.analytics, chainId, broadcastResult, landed: false })
    })()
  }

  private refreshPolygonUsdtStateAfterBroadcast({
    txHash,
    rpcUrl,
    chainId,
  }: {
    txHash: string
    rpcUrl: string
    chainId?: number
  }): void {
    if (chainId !== polygonUsdtConfig.networkId) {
      return
    }

    void (async () => {
      for (let attempt = 0; attempt < 15; attempt++) {
        const receiptResponse = await this.rpcCall({
          rpcUrl,
          payload: {
            jsonrpc: '2.0',
            id: Date.now() + attempt,
            method: 'eth_getTransactionReceipt',
            params: [txHash],
          },
        })
        const receipt = (receiptResponse as { result?: unknown }).result

        if (receipt) {
          const polygonStore = usePolygonUsdt()
          await polygonStore.updateBalance()
          await polygonStore.syncTransactionHistory()
          return
        }

        await sleep(2_000)
      }

      logger.warn('[ETH_TX] Timed out waiting for Polygon receipt, skipping automatic USDT refresh', { txHash })
    })().catch((error) => {
      logger.warn('[ETH_TX] Failed to refresh Polygon USDT state after dApp transaction', {
        txHash,
        error: error instanceof Error ? error.message : String(error),
      })
    })
  }

  private async _handleHostMessage(message: RequestParams) {
    switch (message.name) {
      case 'setFullscreen': {
        const enabled = (message.params as { enabled?: unknown } | null | undefined)?.enabled
        if (typeof enabled !== 'boolean')
          throw new InvalidRequestError('enabled must be a boolean')
        await this.inAppBrowser!.setFullscreen({ enabled })
        return
      }
      case 'getFullscreen':
        return (await this.inAppBrowser!.getFullscreen()).enabled
      case 'requestDeviceIdentifier':
        return this.requestDeviceIdentifier(message.params)
      case 'widgets.add':
        return this.addWidget(message.params)
      case 'widgets.update':
        return this.updateWidget(message.params)
      case 'widgets.setToken':
        return this.setWidgetToken(message.params)
      case 'widgets.remove': {
        const id = widgetIdParam(message.params)
        this.requireWidgetChanges()
        // As the clears: by the site and what is stored, also offline, while blocked or off, and after closing, and false until the list is first read.
        return this.inArrivalOrder(async () => {
          const widgets = useMiniAppWidgets()
          if (!widgets.ready && !widgets.widgetsUnreadable)
            return false
          const refusal = widgets.removeForOrigin(this.origin, id)
          if (refusal)
            throw new WidgetRequestError(...REFUSAL_ERRORS[refusal])
          return widgets.saveWidgets()
        })
      }
      case 'widgets.list': {
        if (!this.canChangeWidgets())
          return []
        this.requireWidgetsOn()
        const found = await useMiniAppWidgets().discover(this.sessionUrl)
        this.requireWidgetsOn()
        return found.ok ? useMiniAppWidgets().listForScope(found.value.scope) : []
      }
      default:
        throw new UnknownRequestError(`Unknown host message name: ${message.name}`)
    }
  }

  /** The bridge drops other pages' requests, but can close while one waits. */
  private canChangeWidgets(): boolean {
    return this.bridgeGate.open && this.popupIds.size === 0
  }

  private requireWidgetChanges() {
    if (!this.canChangeWidgets())
      throw new WidgetRequestError('WIDGETS_UNAVAILABLE_HERE', 'This page cannot change widgets in My Apps')
  }

  /** Called before the block list is read and right before a file search, so that nothing reaches the network while widgets are off, and right after it, as they can be turned off during it. */
  private requireWidgetsOn() {
    if (!useMiniAppWidgets().active)
      throw new WidgetRequestError(...REFUSAL_ERRORS.disabled)
  }

  private addWidget(params: unknown): Promise<boolean> {
    const id = widgetIdParam(params)
    this.requireWidgetChanges()
    this.requireWidgetsOn()
    const pending = this.pendingWidgetAdds.get(id)
    if (pending)
      return pending
    const request = this.requestWidgetAdd(id).finally(() => this.pendingWidgetAdds.delete(id))
    this.pendingWidgetAdds.set(id, request)
    return request
  }

  private async requestWidgetAdd(id: string): Promise<boolean> {
    const deadline = Date.now() + MINI_APP_REQUEST_TIMEOUT_MS
    // PostHog's cache can hold a newer block than the last read, and an add must not wait for the widget store to read it, nor long for this read.
    await promiseWithTimeout(useFeatureFlags().refreshBlockedWidgetOrigins(), 2_000).catch(() => {})
    // Again: this read can bring the switch for everyone.
    this.requireWidgetsOn()
    // Keyed by the folder the widget file sits in, so two Mini Apps of one site stay apart.
    const found = await useMiniAppWidgets().discover(this.sessionUrl)
    this.requireWidgetsOn()
    if (!found.ok)
      throw new WidgetRequestError(NO_FILE_ERRORS[found.kind], found.error)
    const { scope, file } = found.value
    const sheet = this.widgetSheets.then(() => this.askAboutWidget(scope, file, id, deadline))
    this.widgetSheets = sheet.then(() => {}, () => {})
    return sheet
  }

  /** Answers can outlast the session: nothing is asked or applied for a Mini App no longer open. */
  private mayAskAboutWidgets(): boolean {
    return !this.destroyed && this.canChangeWidgets()
  }

  private async askAboutWidget(scope: string, file: WidgetFile, id: string, deadline: number): Promise<boolean> {
    // Again here: widgets can be turned off while this ask waits behind another sheet.
    this.requireWidgetsOn()
    const widgets = useMiniAppWidgets()
    if (!this.mayAskAboutWidgets())
      return false
    const definition = file.widgets.find(d => d.id === id)
    if (widgets.isOnHome(scope, id)) {
      const widgetName = widgets.widgetName(scope, id)
      const name = widgets.pendingName(scope)
      if (name)
        await this.offerWidgetChange('name', 'widget_name', { url: scope, type: 'widgetName', address: name.address, to: name.to }, () => widgets.approveName(scope, name.to), deadline)
      const permissions = widgets.missingPermissions(scope, id)
      if (permissions.length)
        await this.offerWidgetChange(`permissions:${id}`, 'widget_permissions', { url: scope, type: 'widgetPermissions', widgetName }, () => widgets.grantPermissions(scope, id, permissions), deadline)
      return true
    }
    if (this.declinedWidgetOffers.has(`add:${id}`))
      return false
    if (!definition)
      throw new WidgetRequestError('NO_SUCH_WIDGET', `${widgetFileUrl(scope)} declares no widget "${id}"`)
    const refusal = widgets.addRefusal(scope)
    if (refusal)
      throw new WidgetRequestError(...REFUSAL_ERRORS[refusal])
    if (!this.config.requestUserConfirmation)
      throw new InternalError('Confirmation handler not provided')
    const confirmed = await this.config.requestUserConfirmation({ url: scope, type: 'widget', ...widgets.consentFor(scope, definition) }, deadline)
    const applies = confirmed && this.mayAskAboutWidgets()
    // Refused again by the add itself: a block or another add can land while the sheet is open.
    const lateRefusal = applies ? widgets.add(scope, definition, definition.permissions ?? [], 'mini_app', { appUrl: appUrlFor(this.config.url, useMyApps().appTiles.map(tile => tile.appUrl)), isDefault: file.widgets[0]?.id === id }) : undefined
    const added = applies && !lateRefusal
    if (added)
      useMyApps().showWidget({ scope, widgetId: id })
    trackWeb3Request({ requestType: 'widget_add', blockchain: 'host', ...this.analytics, approved: confirmed, success: added, timedOut: !confirmed && timedOutBy(deadline) })
    if (!confirmed)
      this.noteDecline(`add:${id}`, deadline)
    if (lateRefusal)
      throw new WidgetRequestError(...REFUSAL_ERRORS[lateRefusal])
    return added
  }

  /** A change the file made waits for the user. This is where a Mini App can ask, once per session. */
  private async offerWidgetChange(key: string, requestType: Web3RequestType, request: UserConfirmationRequest, apply: () => void, deadline: number) {
    // Widgets can be turned off during the sheet before this one, or during this one.
    const mayOffer = () => this.mayAskAboutWidgets() && useMiniAppWidgets().active
    if (this.declinedWidgetOffers.has(key) || !this.config.requestUserConfirmation || !mayOffer())
      return
    const confirmed = await this.config.requestUserConfirmation(request, deadline)
    trackWeb3Request({ requestType, blockchain: 'host', ...this.analytics, approved: confirmed, success: confirmed, timedOut: !confirmed && timedOutBy(deadline) })
    if (!confirmed)
      this.noteDecline(key, deadline)
    else if (mayOffer())
      apply()
  }

  private noteDecline(key: string, deadline: number) {
    if (!timedOutBy(deadline))
      this.declinedWidgetOffers.add(key)
  }

  private async setWidgetToken(params: unknown): Promise<boolean> {
    const id = widgetIdParam(params)
    const token = (params as { token?: unknown }).token
    if (token !== null && (typeof token !== 'string' || token.length > WIDGET_LIMITS.tokenLength || !/^[\x21-\x7E]+$/.test(token)))
      throw new WidgetRequestError('INVALID_TOKEN', `token must be null or at most ${WIDGET_LIMITS.tokenLength} visible ASCII characters`)
    this.requireWidgetChanges()
    const url = this.sessionUrl
    return this.inArrivalOrder(async () => {
      const widgets = useMiniAppWidgets()
      // A clear goes by the site and what is stored, and lands after closing too: a sign-out must not need the network or be lost.
      if (token === null)
        return widgets.setToken(this.origin, id, null)
      this.requireWidgetsOn()
      const found = await widgets.discover(url)
      this.requireWidgetsOn()
      return found.ok && !this.destroyed && widgets.setToken(found.value.scope, id, token as string)
    })
  }

  /** So that a call made before a sign-out can't land after it. Closed, none waits: only clears still land, and not on a later session's writes. */
  private inArrivalOrder<T>(write: () => Promise<T>): Promise<T> {
    const turn = Promise.race([this.widgetWrites, this.closed]).then(write)
    this.widgetWrites = turn.catch(() => {})
    return turn
  }

  private async updateWidget(params: unknown): Promise<boolean> {
    const id = widgetIdParam(params)
    const raw = (params as { state?: unknown }).state
    // A plain-JS call that forgets the state would otherwise clear the widget on the whole site.
    if (!Object.hasOwn(params as object, 'state') || typeof raw !== 'object')
      throw new WidgetRequestError('INVALID_STATE', 'Invalid widget state: state: expected an object or null')
    this.requireWidgetChanges()
    const url = this.sessionUrl
    return this.inArrivalOrder(async () => {
      const widgets = useMiniAppWidgets()
      // As setToken(id, null): by the site and what is stored, and after closing too.
      if (raw === null)
        return widgets.update(this.origin, id, null)
      this.requireWidgetsOn()
      const found = await widgets.discover(url)
      this.requireWidgetsOn()
      if (!found.ok || this.destroyed)
        return false
      const { scope } = found.value
      const parsed = parseWidgetState(raw, { origin: new URL(scope).origin, base: scope, now: Date.now() })
      if (!parsed.ok)
        throw new WidgetRequestError('INVALID_STATE', `Invalid widget state: ${parsed.error}`)
      return widgets.update(scope, id, parsed.value)
    })
  }

  private async requestDeviceIdentifier(params: unknown): Promise<string> {
    const rawReason = (params as { reason?: unknown } | null | undefined)?.reason
    const reason = typeof rawReason === 'string' ? rawReason.trim() : ''
    if (!reason)
      throw new InternalError('reason is required for requestDeviceIdentifier')

    const trackResult = (approved: boolean, success: boolean) => trackWeb3Request({
      requestType: 'request_device_identifier',
      blockchain: 'host',
      ...this.analytics,
      approved,
      success,
    })

    const miniApps = useMiniApps()
    if (!miniApps.hasDeviceIdConsent(this.origin)) {
      if (!this.config.requestUserConfirmation)
        throw new InternalError('Confirmation handler not provided')

      const confirmed = await this.config.requestUserConfirmation({
        url: this.config.url,
        name: this.config.title,
        type: 'deviceIdentifier',
        reason,
      })
      if (!confirmed) {
        trackResult(false, false)
        throw new PermissionDeniedError(USER_REJECTED_REQUEST_MESSAGE)
      }
      miniApps.grantDeviceIdConsent(this.origin)
    }

    const id = await deriveAppScopedId(this.origin)
    trackResult(true, true)
    return id
  }

  private async _handleNimiqMessage(message: RequestParams) {
    logger.log('[MiniAppHost] Handling Nimiq message:', message)

    switch (message.name) {
      case 'listAccounts': return this.listAccounts()
      case 'sign': return this.sign(message.params)
      case 'isConsensusEstablished': return this.isConsensusEstablished()
      case 'getBlockNumber': return this.getBlockNumber()
      case 'getBalance': return this.getBalance(message.params)
      case 'sendBasicTransaction': return this.sendBasicTransaction(message.params)
      case 'sendBasicTransactionWithData': return this.sendBasicTransactionWithData(message.params)
      case 'payLightningInvoice': return this.payLightningInvoice(message.params)
      case 'sendNewStakerTransaction': return this.sendNewStakerTransaction(message.params)
      case 'sendStakeTransaction': return this.sendAddStakeTransaction(message.params)
      case 'sendSetActiveStakeTransaction': return this.sendSetActiveStakeTransaction(message.params)
      case 'sendUpdateStakerTransaction': return this.sendUpdateStakerTransaction(message.params)
      case 'sendRetireStakeTransaction': return this.sendRetireStakeTransaction(message.params)
      case 'sendRemoveStakeTransaction': return this.sendRemoveStakeTransaction(message.params)
      default:
        logger.log('[MiniAppHost] Unknown message name:', message.name)
        throw new UnknownRequestError(`Unknown message name: ${message.name}`)
    }
  }

  private isConsensusEstablished() {
    return useNimiqNetwork().consensus === 'established'
  }

  private getBlockNumber() {
    return Math.max(useNimiqNetwork().height, useRemoteSigner().remoteHeight)
  }

  private async getBalance(params: unknown): Promise<number> {
    const rawAddress = (params as { address?: unknown } | null | undefined)?.address
    if (typeof rawAddress !== 'string')
      throw new InvalidRequestError('A valid Nimiq address is required')

    let address: Address
    try {
      address = Nimiq.Address.fromString(rawAddress)
    }
    catch {
      throw new InvalidRequestError('A valid Nimiq address is required')
    }

    const network = useNimiqNetwork()
    if (!network.client || network.consensus !== 'established')
      throw new NetworkError('Nimiq network is not ready')

    const { data, error } = await network.getBalance(address)
    if (error)
      throw new NetworkError(error)
    return data
  }

  private pushNimiqAccounts() {
    if (this.sharedNimiqAccounts === undefined || !this.bridgeGate.open || !useRemoteSigner().remoteAddress)
      return
    const accounts = nimiqAddresses()
    const shared = JSON.stringify(accounts)
    if (shared === this.sharedNimiqAccounts)
      return
    this.sharedNimiqAccounts = shared
    this.birpc?.nimiqAccountsChanged(accounts)
  }

  private async listAccounts() {
    if (!this.config.requestUserConfirmation) {
      throw new InternalError('Confirmation handler not provided')
    }
    this.sharedNimiqAccounts = undefined
    const confirmed = await this.config.requestUserConfirmation({
      url: this.config.url,
      name: this.config.title,
      type: 'accounts',
      network: 'nimiq',
    })
    if (!confirmed) {
      trackWeb3Request({ requestType: 'nimiq_list_accounts', blockchain: 'nimiq', ...this.analytics, approved: false, success: false })
      throw new PermissionDeniedError(USER_REJECTED_REQUEST_MESSAGE)
    }

    const accounts = nimiqAddresses()
    this.sharedNimiqAccounts = JSON.stringify(accounts)
    trackWeb3Request({ requestType: 'nimiq_list_accounts', blockchain: 'nimiq', ...this.analytics, approved: true, success: true })
    return accounts
  }

  private async sign(params: unknown): Promise<SignatureResult> {
    let message: string
    let isHex = false
    if (Array.isArray(params) && params.length > 0) {
      message = String(params[0])
      if (params.length >= 2 && params[1] && typeof params[1] === 'object') {
        isHex = Boolean((params[1] as { isHex?: boolean }).isHex)
      }
    }
    else if (typeof params === 'object' && params !== null) {
      const signParams = params as NimiqSignParams
      message = String(signParams.message ?? '')
      isHex = Boolean(signParams.isHex)
    }
    else {
      throw new InternalError('Invalid parameters for sign method')
    }

    if (!this.config.requestUserConfirmation) {
      throw new InternalError('Confirmation handler not provided')
    }
    const confirmed = await this.config.requestUserConfirmation({
      url: this.config.url,
      name: this.config.title,
      type: 'message',
      data: {
        message,
        isHex,
      },
      network: 'nimiq',
    })
    if (!confirmed) {
      trackWeb3Request({ requestType: 'nimiq_sign', blockchain: 'nimiq', ...this.analytics, approved: false, success: false })
      throw new PermissionDeniedError(USER_REJECTED_REQUEST_MESSAGE)
    }

    let messageBuffer: Uint8Array
    if (isHex) {
      const hex = message.startsWith('0x') ? message.slice(2) : message
      messageBuffer = Nimiq.BufferUtils.fromHex(hex)
    }
    else {
      messageBuffer = new TextEncoder().encode(message)
    }

    const localWallet = useLocalWallet().localWallet
    const prefix = `\x16Nimiq Signed Message:\n${messageBuffer.length}`

    const payload = new Nimiq.SerialBuffer(prefix.length + messageBuffer.length)
    payload.write(Nimiq.BufferUtils.fromUtf8(prefix))
    payload.write(messageBuffer)

    const hash = Nimiq.Hash.computeSha256(payload)
    const signature = localWallet.sign(hash)

    trackWeb3Request({ requestType: 'nimiq_sign', blockchain: 'nimiq', ...this.analytics, approved: true, success: true })
    return {
      publicKey: localWallet.publicKey.toHex(),
      signature: signature.toHex(),
    }
  }

  private sendBasicTransaction(params: unknown): Promise<string> {
    let recipient: string
    let value: number
    let _fee = 0

    if (Array.isArray(params) && params.length >= 2) {
      recipient = String(params[0])
      value = Number(params[1])
      if (params.length >= 3) {
        _fee = Number(params[2])
      }
    }
    else if (typeof params === 'object' && params !== null) {
      const txParams = params as NimiqTransactionParams
      recipient = String(txParams.recipient ?? '')
      value = Number(txParams.value ?? 0)
      if (txParams.fee !== undefined) {
        _fee = Number(txParams.fee)
      }
    }
    else {
      throw new InternalError('Invalid parameters for createBasicTransaction method')
    }

    return this.sendPayment({
      recipient,
      value,
      fee: _fee,
      transfer: Transfer.UserPayment,
      analyticsRequestType: 'nimiq_send_transaction',
    })
  }

  private sendBasicTransactionWithData(params: unknown): Promise<string> {
    let recipient: string
    let value: number
    let _fee = 0
    let message = ''

    if (Array.isArray(params) && params.length >= 4) {
      recipient = String(params[0])
      value = Number(params[1])
      if (params.length >= 3) {
        _fee = Number(params[2])
      }
      if (params.length >= 4) {
        message = String(params[3])
      }
    }
    else if (typeof params === 'object' && params !== null) {
      const txParams = params as NimiqTransactionParams
      recipient = String(txParams.recipient ?? '')
      value = Number(txParams.value ?? 0)
      if (txParams.fee !== undefined) {
        _fee = Number(txParams.fee)
      }
      message = String(txParams.data ?? '')
    }
    else {
      throw new InternalError('Invalid parameters for createBasicTransaction method')
    }
    // Protocol limit; reject before the prompt instead of signing a transaction the network refuses
    if (new TextEncoder().encode(message).length > 64)
      throw new InvalidTransactionError('Transaction message exceeds 64 bytes')

    return this.sendPayment({
      recipient,
      value,
      fee: _fee,
      transfer: Transfer.UserPayment,
      message,
      analyticsRequestType: 'nimiq_send_transaction',
    })
  }

  private sendNewStakerTransaction(params: unknown): Promise<string> {
    let delegation: string
    let value: number
    let fee: number

    if (Array.isArray(params) && params.length >= 2) {
      delegation = String(params[0])
      value = Number(params[1])
      fee = Number(params[2] ?? 0)
    }
    else if (typeof params === 'object' && params !== null) {
      delegation = String((params as any).delegation)
      value = Number((params as any).value)
      fee = Number((params as any).fee ?? 0)
    }
    else {
      throw new InternalError('Invalid parameters for createNewStakerTransaction method')
    }
    // Core verification always rejects these (core-rs-albatross IncomingStakingTransactionData::verify).
    // The cosigner answers that with a 500, leaving the tx staged until it expires, so reject before the prompt.
    if (value < MINIMUM_STAKE)
      throw new InvalidTransactionError(`Staker must be created with at least ${MINIMUM_STAKE / 1e5} NIM`)

    return this.sendPayment({
      transfer: Transfer.Staking,
      stakingData: { type: 'create-staker', delegation },
      stakingTitle: 'Create Staker',
      value,
      fee,
      analyticsRequestType: 'nimiq_staking_create_staker',
    })
  }

  private sendAddStakeTransaction(params: unknown): Promise<string> {
    let value: number
    let fee: number

    if (Array.isArray(params) && params.length >= 1) {
      value = Number(params[0])
      fee = Number(params[1] ?? 0)
    }
    else if (typeof params === 'object' && params !== null) {
      value = Number((params as any).value)
      fee = Number((params as any).fee ?? 0)
    }
    else {
      throw new InternalError('Invalid parameters for createStakeTransaction method')
    }
    // Same rule source as create-staker: add-stake with zero value fails with ZeroValue
    if (value === 0)
      throw new InvalidTransactionError('Added stake must be greater than zero')

    return this.sendPayment({
      transfer: Transfer.Staking,
      stakingData: { type: 'add-stake' },
      stakingTitle: 'Add Stake',
      value,
      fee,
      analyticsRequestType: 'nimiq_staking_add_stake',
    })
  }

  private async sendSetActiveStakeTransaction(params: unknown): Promise<string> {
    let newActiveBalance: number
    let fee: number

    if (Array.isArray(params) && params.length >= 1) {
      newActiveBalance = Number(params[0])
      fee = Number(params[1] ?? 0)
    }
    else if (typeof params === 'object' && params !== null) {
      newActiveBalance = Number((params as any).newActiveBalance)
      fee = Number((params as any).fee ?? 0)
    }
    else {
      throw new InternalError('Invalid parameters for sendSetActiveStakeTransaction method')
    }

    return this.sendPayment({
      transfer: Transfer.Staking,
      stakingData: { type: 'set-active-stake', newActiveBalance },
      stakingTitle: 'Set Active Stake',
      value: 0,
      fee,
      analyticsRequestType: 'nimiq_staking_set_active',
    })
  }

  private async sendUpdateStakerTransaction(params: unknown): Promise<string> {
    let newDelegation: string
    let reactivateAllStake: boolean
    let fee: number

    if (Array.isArray(params) && params.length >= 2) {
      newDelegation = String(params[0])
      reactivateAllStake = Boolean(params[1])
      fee = Number(params[2] ?? 0)
    }
    else if (typeof params === 'object' && params !== null) {
      newDelegation = String((params as any).newDelegation)
      reactivateAllStake = Boolean((params as any).reactivateAllStake)
      fee = Number((params as any).fee ?? 0)
    }
    else {
      throw new InternalError('Invalid parameters for sendUpdateStakerTransaction method')
    }

    return this.sendPayment({
      transfer: Transfer.Staking,
      stakingData: { type: 'update-staker', newDelegation, reactivateAllStake },
      stakingTitle: 'Update Staker',
      value: 0,
      fee,
      analyticsRequestType: 'nimiq_staking_update',
    })
  }

  private async sendRetireStakeTransaction(params: unknown): Promise<string> {
    let retireStake: number
    let fee: number

    if (Array.isArray(params) && params.length >= 1) {
      retireStake = Number(params[0])
      fee = Number(params[1] ?? 0)
    }
    else if (typeof params === 'object' && params !== null) {
      retireStake = Number((params as any).retireStake)
      fee = Number((params as any).fee ?? 0)
    }
    else {
      throw new InternalError('Invalid parameters for sendRetireStakeTransaction method')
    }
    // Same rule source as create-staker: retire-stake of zero fails with ZeroValue
    if (retireStake === 0)
      throw new InvalidTransactionError('Retired stake must be greater than zero')

    return this.sendPayment({
      transfer: Transfer.Staking,
      stakingData: { type: 'retire-stake', retireStake },
      stakingTitle: 'Retire Stake',
      value: 0,
      fee,
      analyticsRequestType: 'nimiq_staking_retire',
    })
  }

  private async sendRemoveStakeTransaction(params: unknown): Promise<string> {
    let value: number
    let fee: number

    if (Array.isArray(params) && params.length >= 1) {
      value = Number(params[0])
      fee = Number(params[1] ?? 0)
    }
    else if (typeof params === 'object' && params !== null) {
      value = Number((params as any).value)
      fee = Number((params as any).fee ?? 0)
    }
    else {
      throw new InternalError('Invalid parameters for sendRemoveStakeTransaction method')
    }
    return this.sendPayment({
      transfer: Transfer.Staking,
      stakingData: { type: 'remove-stake' },
      stakingTitle: 'Remove Stake',
      value,
      fee,
      analyticsRequestType: 'nimiq_staking_remove',
    })
  }

  private async payLightningInvoice(params: unknown): Promise<LightningPaymentResult> {
    const deadline = Date.now() + MINI_APP_REQUEST_TIMEOUT_MS
    const invoice = (params as { invoice?: unknown } | null)?.invoice
    if (typeof invoice !== 'string' || !invoice.trim())
      throw new InvalidRequestError('A Bitcoin Lightning invoice is required')
    const requestConfirmation = this.config.requestUserConfirmation
    const selectAsset = this.config.selectLightningAsset
    if (!requestConfirmation || !selectAsset)
      throw new InternalError('Confirmation handler not provided')

    let decoded: Awaited<ReturnType<typeof parseBitcoinLightningInvoice>>
    try {
      decoded = await parseBitcoinLightningInvoice(invoice.trim().replace(/^lightning:/i, ''))
    }
    catch {
      throw new InvalidRequestError('Invalid Bitcoin Lightning invoice')
    }
    const paymentHash = decoded.sections.find(section => section.name === 'payment_hash')?.value
    const timestamp = decoded.sections.find(section => section.name === 'timestamp')?.value
    if (typeof paymentHash !== 'string' || typeof timestamp !== 'number')
      throw new InvalidRequestError('Invalid Bitcoin Lightning invoice')
    const invoiceExpiresAt = timestamp + (decoded.sections.find(section => section.name === 'expiry')?.value ?? 3600)

    const network = isTestnet ? 'testnet' : 'mainnet'
    const owner = useLocalWallet().localAddress.toUserFriendlyAddress()
    const accessScope = `${network}:${owner}`
    if (this.lightningAccessScope !== accessScope) {
      if (this.lightningAccessRequest?.scope !== accessScope) {
        this.lightningAccessRequest = {
          scope: accessScope,
          promise: requestConfirmation({
            url: this.config.url,
            name: this.config.title,
            type: 'lightning-access',
            network: 'nimiq',
            description: decoded.description || undefined,
          }, deadline),
        }
      }
      let allowed: boolean
      try {
        allowed = await this.lightningAccessRequest.promise
      }
      finally {
        if (this.lightningAccessRequest?.scope === accessScope)
          this.lightningAccessRequest = null
      }
      if (!allowed)
        throw new PermissionDeniedError(USER_REJECTED_REQUEST_MESSAGE)
      if (useLocalWallet().localAddress.toUserFriendlyAddress() !== owner)
        throw new NetworkError('Wallet changed before Lightning payment approval')
      this.lightningAccessScope = accessScope
    }

    const invoiceKey = `${network}:${paymentHash}`
    if (this.pendingLightningInvoices.has(invoiceKey))
      throw new DuplicateLightningPaymentError('This Lightning invoice is already being paid')
    this.pendingLightningInvoices.add(invoiceKey)

    try {
      const { query, run } = useConn()
      const duplicatePaymentError = (attempt: MiniAppLightningAttempt) => new DuplicateLightningPaymentError(
        'This Lightning invoice was already submitted or may still be pending',
        attempt.origin === this.origin && attempt.owner === owner ? { hash: attempt.tx_hash || undefined, swapId: attempt.swap_id } : undefined,
      )
      const existing = await query<MiniAppLightningAttempt | undefined>(
        SQLQuery.GetMiniAppLightningPayment,
        [network, paymentHash],
        { single: true },
      )
      if (useLocalWallet().localAddress.toUserFriendlyAddress() !== owner)
        throw new NetworkError('Wallet changed before Lightning payment approval')
      if (existing)
        throw duplicatePaymentError(existing)
      if (invoiceExpiresAt <= Date.now() / 1e3 + 20)
        throw new InvalidTransactionError('Bitcoin Lightning invoice expired')

      const asset = await selectAsset({ url: this.config.url, name: this.config.title, description: decoded.description || undefined }, deadline)
      if (!asset)
        throw new PermissionDeniedError(USER_REJECTED_REQUEST_MESSAGE)
      if (asset !== Asset.NIM && asset !== Asset.USDT)
        throw new InvalidRequestError('Unsupported payment asset')
      if (useLocalWallet().localAddress.toUserFriendlyAddress() !== owner)
        throw new NetworkError('Wallet changed before Lightning payment approval')

      const prepare = async () => {
        const { useStringParser } = await import('./useStringParser')
        const { data: payment, error } = await useStringParser().getPaymentRequestData(decoded.paymentRequest, asset)
        if (error || !payment || payment.transfer !== Transfer.UserPaymentToAtomicSwap || payment.asset !== asset || !payment.paymentRef || payment.invoiced?.currency !== 'BTC')
          throw new InvalidTransactionError(error || `Could not prepare a ${asset} to Bitcoin Lightning swap`)
        const description = decoded.description || payment.message

        const { getSwap } = await useFastspotApiV2()
        const quote = await getSwap(payment.paymentRef)
        if (quote.status !== 'PENDING_CONFIRMATION' || quote.expiry <= Date.now() / 1e3 + 20 || quote.sell.amount !== payment.amount)
          throw new InvalidTransactionError('The Lightning swap quote expired; request a new invoice')

        if (useLocalWallet().localAddress.toUserFriendlyAddress() !== owner)
          throw new NetworkError('Wallet changed before Lightning payment approval')
        const signer = asset === Asset.NIM ? useRemoteSigner() : undefined
        const context = signer?.getWalletContext()
        const polygon = asset === Asset.USDT ? usePolygonUsdt() : undefined
        const ethAddress = asset === Asset.USDT ? useLocalWallet().getEthAddress().data : undefined
        if (polygon)
          await polygon.updateBalance()
        if (asset === Asset.NIM && (!context || !signer?.remoteAddress || !signer.isHtlcActive || !signer.isRemoteOk))
          throw new NetworkError('NIM wallet is not ready')
        if (asset === Asset.NIM && signer!.remoteBalance < payment.amount)
          throw new InvalidTransactionError('Insufficient NIM balance')
        if (asset === Asset.USDT && (!ethAddress || polygon?.consensus !== 'established'))
          throw new NetworkError('USDT wallet is not ready')
        if (asset === Asset.USDT && useFeatureFlags().isUsdtMaintenanceActive)
          throw new NetworkError(useFeatureFlags().usdtMaintenanceNotice)
        let usdtFeeAllowance = 0
        if (polygon) {
          const feeSnapshot = await polygon.primeHtlcFee()
          const quotedFee = payment.swap?.fees.filter(fee => !fee.included && fee.asset === Asset.USDT).reduce((sum, fee) => sum + fee.amount, 0) ?? 0
          usdtFeeAllowance = Math.max(feeSnapshot.fee, quotedFee)
          if (polygon.balance < payment.amount + usdtFeeAllowance)
            throw new InvalidTransactionError('Insufficient USDT balance for payment and fee')
        }

        const { getLimits, SwapAsset } = await useFastspotApiV1()
        const localAddress = useLocalWallet().localAddress
        const limits = asset === Asset.USDT
          ? await getLimits(SwapAsset.USDT_MATIC, ethAddress!, ethAddress!)
          : await getLimits(SwapAsset.NIM, localAddress.toUserFriendlyAddress(), localAddress.toHex())
        if (payment.amount > Math.floor(limits.current * 0.99))
          throw new InvalidTransactionError('Lightning swap exceeds the current limit')
        return {
          // Narrowing of these properties does not survive the return.
          payment: { ...payment, paymentRef: payment.paymentRef, invoiced: payment.invoiced },
          description,
          getSwap,
          signer,
          context,
          polygon,
          ethAddress,
          usdtFeeAllowance,
        }
      }

      const withLoadingSheet = <T>(work: Promise<T>, stage: 'prepare' | 'recheck') => {
        const startedAt = Date.now()
        let outcome: 'timeout' | 'cancelled' | 'failed' | undefined
        let timer: ReturnType<typeof setTimeout> | undefined
        return Promise.race([
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => {
                outcome = 'timeout'
                reject(new NetworkError(i18n.t('The Lightning payment could not be prepared in time. Please try again.')))
              },
              deadline - LIGHTNING_QUOTE_TIMEOUT_MARGIN_MS - Date.now(),
            )
            ExtendedDialog.showLoading({ message: i18n.t('Preparing your Lightning payment'), cancelButtonTitle: i18n.t('Cancel') })
              .then(({ cancelled }) => {
                if (cancelled) {
                  outcome = 'cancelled'
                  reject(new PermissionDeniedError(USER_REJECTED_REQUEST_MESSAGE))
                }
              })
              .catch(error => logger.warn('Could not show the Lightning loading sheet', error))
          }),
          work,
        ]).catch((error) => {
          outcome ??= 'failed'
          throw error
        }).finally(async () => {
          clearTimeout(timer)
          trackLightningPrep(this.config.analyticsUrl, this.config.analyticsName, stage, outcome ?? 'ok', Date.now() - startedAt, asset)
          await ExtendedDialog.dismissLoading().catch(error => logger.warn('Could not close the Lightning loading sheet', error))
        })
      }

      const { payment, description, getSwap, signer, context, polygon, ethAddress, usdtFeeAllowance } = await withLoadingSheet(prepare(), 'prepare')

      const confirmed = await requestConfirmation({
        url: this.config.url,
        name: this.config.title,
        type: 'lightning-payment',
        network: 'nimiq',
        data: {
          description,
          btcAmount: payment.invoiced.amount,
          asset,
          amount: payment.amount,
          usdtFeeAllowance,
          fees: payment.swap?.fees || [],
        },
      }, deadline)
      if (!confirmed)
        throw new PermissionDeniedError(USER_REJECTED_REQUEST_MESSAGE)

      if (asset === Asset.NIM && !signer!.isWalletContextCurrent(context!))
        throw new NetworkError('Wallet or network changed before sending')
      if (asset === Asset.USDT && useLocalWallet().getEthAddress().data !== ethAddress)
        throw new NetworkError('Wallet changed before sending')
      if (invoiceExpiresAt <= Date.now() / 1e3 + 20)
        throw new InvalidTransactionError('Bitcoin Lightning invoice expired')
      const currentQuote = await withLoadingSheet(getSwap(payment.paymentRef), 'recheck')
      if (currentQuote.status !== 'PENDING_CONFIRMATION' || currentQuote.expiry <= Date.now() / 1e3 + 20 || currentQuote.sell.amount !== payment.amount)
        throw new InvalidTransactionError('The Lightning swap quote expired; request a new invoice')
      if (asset === Asset.NIM && signer!.remoteBalance < payment.amount)
        throw new InvalidTransactionError('Insufficient NIM balance')
      if (asset === Asset.USDT && polygon!.balance < payment.amount + usdtFeeAllowance)
        throw new InvalidTransactionError('Insufficient USDT balance for payment and fee')
      if (asset === Asset.NIM && !signer!.isWalletContextCurrent(context!))
        throw new NetworkError('Wallet or network changed before sending')
      if (asset === Asset.USDT && useLocalWallet().getEthAddress().data !== ethAddress)
        throw new NetworkError('Wallet changed before sending')

      try {
        await run(SQLQuery.InsertMiniAppLightningPayment, [network, paymentHash, this.origin, owner, payment.paymentRef])
      }
      catch {
        const duplicate = await query<MiniAppLightningAttempt | undefined>(
          SQLQuery.GetMiniAppLightningPayment,
          [network, paymentHash],
          { single: true },
        )
        if (duplicate)
          throw duplicatePaymentError(duplicate)
        throw new InternalError('Could not save Lightning payment attempt')
      }
      if (asset === Asset.USDT && useLocalWallet().getEthAddress().data !== ethAddress) {
        await run(SQLQuery.DeleteMiniAppLightningPayment, [network, paymentHash])
        await run(SQLQuery.DeleteSwapQuote, [payment.paymentRef]).catch(error => logger.error('Could not clear abandoned Mini App Lightning quote', error))
        throw new NetworkError('Wallet changed before sending')
      }

      const swapId = payment.paymentRef
      return await new Promise<LightningPaymentResult>((resolve, reject) => {
        let settled = false
        const finish = (result: LightningPaymentResult | MiniAppError) => {
          if (settled)
            return
          settled = true
          if (result instanceof MiniAppError)
            reject(result)
          else
            resolve(result)
        }
        const markSubmitted = async (hash: string) => {
          try {
            await run(SQLQuery.SetMiniAppLightningPaymentStatus, [hash, 'submitted', network, paymentHash])
            finish({ hash, swapId })
          }
          catch (error) {
            logger.error('Could not save submitted Mini App Lightning payment', error)
            finish(new TransactionOutcomeUnknownError(`${asset} was submitted, but its payment record could not be updated. Do not retry this invoice.`, { hash, swapId }))
          }
        }
        const markFundingUncertain = async (hash: string) => {
          try {
            await run(SQLQuery.SetMiniAppLightningPaymentStatus, [hash, 'unknown', network, paymentHash])
          }
          catch (error) {
            logger.error('Could not save uncertain Mini App Lightning payment', error)
          }
          finish(new TransactionOutcomeUnknownError('Lightning payment outcome is unknown. Do not retry this invoice.', { hash, swapId }))
        }
        const outgoingPayment = {
          ...payment,
          transfer: Transfer.UserPaymentToAtomicSwap as const,
          message: description,
          merchantName: this.config.title,
          railMerchantId: this.config.url,
        }
        if (asset === Asset.USDT) {
          void polygon!.sendSwapPayment(outgoingPayment, 'Payment', { onSubmitted: markSubmitted, onFundingUncertain: markFundingUncertain, expectedSender: ethAddress, maxFee: usdtFeeAllowance }).then(async ({ data, error, rejected }) => {
            if (settled)
              return
            if (error || !data) {
              if (rejected) {
                try {
                  await run(SQLQuery.DeleteMiniAppLightningPayment, [network, paymentHash])
                  await run(SQLQuery.DeleteSwapQuote, [swapId])
                }
                catch (cleanupError) {
                  logger.error('Could not clear rejected Mini App Lightning payment', cleanupError)
                }
                finish(new InvalidTransactionError(error || 'Polygon Lightning payment rejected'))
              }
              else {
                finish(new TransactionOutcomeUnknownError(error || 'Lightning payment outcome is unknown. Do not retry this invoice.', { swapId }))
              }
              return
            }
            await markSubmitted(data.tx.hash)
          }).catch((error) => {
            logger.error('Mini App USDT Lightning payment send failed unexpectedly', error)
            finish(new TransactionOutcomeUnknownError('Lightning payment outcome is unknown. Do not retry this invoice.', { swapId }))
          })
          return
        }
        void useTransactions().sendTx({ ...outgoingPayment, title: 'Payment' } as PartialSendTxArgs, context, markSubmitted).then(async (result) => {
          if (settled)
            return
          if (result.outcome === 'rejected') {
            try {
              await run(SQLQuery.DeleteSwapQuote, [swapId])
              await run(SQLQuery.DeleteMiniAppLightningPayment, [network, paymentHash])
            }
            catch (error) {
              logger.error('Could not clear rejected Mini App Lightning payment', error)
            }
            finish(new InvalidTransactionError(result.error))
          }
          else if (result.outcome === 'unknown') {
            await run(SQLQuery.SetMiniAppLightningPaymentStatus, [result.stagedHash, 'unknown', network, paymentHash]).catch(error => logger.error('Could not save uncertain Mini App Lightning payment', error))
            finish(new TransactionOutcomeUnknownError(result.error, { hash: result.stagedHash, swapId }))
          }
          else {
            await markSubmitted(result.tx.hash)
          }
        }).catch((error) => {
          logger.error('Mini App Lightning payment send failed unexpectedly', error)
          finish(new TransactionOutcomeUnknownError('Lightning payment outcome is unknown. Do not retry this invoice.', { swapId }))
        })
      })
    }
    finally {
      this.pendingLightningInvoices.delete(invoiceKey)
    }
  }

  private async sendPayment(txData: {
    value: number
    fee: number
    message?: string
    analyticsRequestType: Web3RequestType
  } & ({
    transfer: Transfer.UserPayment
    recipient: string
  } | {
    transfer: Transfer.Staking
    stakingTitle: PartialStakingTxArgs['title']
    stakingData: StakingData
  })): Promise<string> {
    const requestStart = Date.now()
    const deadline = requestStart + MINI_APP_REQUEST_TIMEOUT_MS
    if (!this.config.requestUserConfirmation) {
      throw new InternalError('Confirmation handler not provided')
    }
    // BigInt() throws on fractions and NaN, and the wasm u64 wraps out-of-range values, so the signed fee could differ from the prompt
    if (!Number.isSafeInteger(txData.fee) || txData.fee < 0)
      throw new InvalidTransactionError('Transaction fee must be a non-negative integer')
    const amounts = [txData.transfer === Transfer.UserPayment ? Math.ceil(txData.value) : txData.value]
    if (txData.transfer === Transfer.Staking && txData.stakingData.type === 'set-active-stake')
      amounts.push(txData.stakingData.newActiveBalance)
    if (txData.transfer === Transfer.Staking && txData.stakingData.type === 'retire-stake')
      amounts.push(txData.stakingData.retireStake)
    if (amounts.some(amount => !Number.isSafeInteger(amount) || amount < 0))
      throw new InvalidTransactionError('Transaction amount must be a non-negative integer')
    const spendsFromRemote = !(txData.transfer === Transfer.Staking && isSentByLocalWallet(txData.stakingData, txData.fee, useLocalWallet().localBalance))
    const remoteSigner = useRemoteSigner()
    if (spendsFromRemote && !remoteSigner.remoteAddress) {
      if (remoteSigner.homeBalanceState === 'resolved-empty' && useLocalWallet().localBalance === 0)
        throw new InvalidTransactionError(i18n.t('Insufficient funds'))
      throw new NetworkError(i18n.t('Something went wrong syncing your account'))
    }

    const confirmed = await this.config.requestUserConfirmation({
      url: this.config.url,
      name: this.config.title,
      type: 'transaction',
      data: {
        recipient: txData.transfer === Transfer.Staking
          ? txData.stakingData.type === 'remove-stake'
            ? useLocalWallet().localAddress.toUserFriendlyAddress()
            : STAKING_CONTRACT_ADDRESS
          : txData.recipient,
        recipientType: txData.transfer === Transfer.Staking
          ? txData.stakingData.type === 'remove-stake'
            ? Nimiq.AccountType.Basic
            : Nimiq.AccountType.Staking
          : Nimiq.AccountType.Basic,
        amount: txData.value,
        fee: txData.fee,
        message: txData.message,
        rail: Rail.MiniApp,
        railMerchantId: this.config.url,
        merchantName: this.config.title,
      },
      stakingData: 'stakingData' in txData ? txData.stakingData : undefined,
      network: 'nimiq',
    }, deadline)
    const sheetCloseMs = Date.now() - requestStart
    if (!confirmed) {
      trackWeb3Request({ requestType: txData.analyticsRequestType, blockchain: 'nimiq', ...this.analytics, approved: false, success: false, timedOut: timedOutBy(deadline), sheetCloseMs })
      throw new PermissionDeniedError(USER_REJECTED_REQUEST_MESSAGE)
    }

    let partialTx: PartialSendTxArgs
    if (txData.transfer === Transfer.UserPayment) {
      partialTx = {
        recipient: txData.recipient,
        amount: txData.value,
        title: 'Payment',
        transfer: txData.transfer,
        fee: txData.fee,
        message: txData.message,
        rail: Rail.MiniApp,
        railMerchantId: this.config.url,
        merchantName: this.config.title,
      } satisfies PartialUserTxArgs
    }
    else if (txData.transfer === Transfer.Staking) {
      partialTx = {
        amount: txData.value,
        fee: txData.fee,
        title: txData.stakingTitle,
        transfer: txData.transfer,
        rail: Rail.MiniApp,
        railMerchantId: this.config.url,
        merchantName: this.config.title,
        stakingData: txData.stakingData!,
      } satisfies PartialStakingTxArgs
    }
    else {
      throw new InternalError('Invalid transfer type')
    }

    const sendStart = Date.now()
    let txOutcome: TransactionSendResult['outcome'] | 'failed' = 'failed'
    let result: TransactionSendResult
    try {
      result = await useTransactions().sendTx(partialTx)
      txOutcome = result.outcome
    }
    finally {
      trackWeb3Request({ requestType: txData.analyticsRequestType, blockchain: 'nimiq', ...this.analytics, approved: true, success: txOutcome === 'submitted', sheetCloseMs, sendMs: Date.now() - sendStart, txOutcome, exceededProviderTimeout: Date.now() - requestStart > MINI_APP_PROVIDER_TIMEOUT_MS })
    }
    if (result.outcome === 'rejected')
      throw new InternalError(`Failed to send payment transaction: ${result.error}`)
    if (result.outcome === 'unknown') {
      logger.log('[MiniAppHost] Transaction outcome unknown', { stagedHash: result.stagedHash })
      throw new TransactionOutcomeUnknownError(TRANSACTION_OUTCOME_UNKNOWN_MESSAGE, { hash: result.stagedHash })
    }
    return result.tx.hash
  }
}

abstract class MiniAppError extends Error {
  abstract readonly type: string
  readonly data?: { hash?: string, swapId?: string }
}

class UnknownRequestError extends MiniAppError {
  readonly type = 'UNKNOWN_REQUEST'
}

class InternalError extends MiniAppError {
  readonly type = 'INTERNAL_ERROR'
}

class InvalidRequestError extends MiniAppError {
  readonly type = 'INVALID_REQUEST'
}

class WidgetRequestError extends MiniAppError {
  constructor(readonly type: WidgetErrorType, message: string) {
    super(message)
  }
}

export class PermissionDeniedError extends MiniAppError {
  readonly type = 'PERMISSION_DENIED'
}

class TransactionOutcomeUnknownError extends MiniAppError {
  readonly type = 'TRANSACTION_OUTCOME_UNKNOWN'

  constructor(message: string, readonly data?: { hash?: string, swapId?: string }) {
    super(message)
  }
}

class DuplicateLightningPaymentError extends MiniAppError {
  readonly type = 'DUPLICATE_PAYMENT'

  constructor(message: string, readonly data?: { hash?: string, swapId?: string }) {
    super(message)
  }
}

export class NetworkError extends MiniAppError {
  readonly type = 'NETWORK_ERROR'
}

export class InvalidTransactionError extends MiniAppError {
  readonly type = 'INVALID_TRANSACTION'
}

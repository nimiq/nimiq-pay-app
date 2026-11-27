import { Buffer } from 'node:buffer'
import { Toast } from '@capacitor/toast'
import { Interface, keccak256, parseUnits } from 'ethers'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import { Asset } from '@/lib/assets'
import { polygonUsdtConfig } from '@/lib/polygon/config'
import { MINI_APP_PROVIDER_TIMEOUT_MS } from '../../web3-provider/src/birpc-types'
import { closeActiveMiniApp, getActiveMiniAppSession, hideActiveMiniApp, isMiniAppActive, MINI_APP_REQUEST_TIMEOUT_MS, MiniAppHost, NetworkError } from './useMiniAppHost'

const erc20Interface = new Interface([
  'function transfer(address to, uint256 amount) returns (bool)',
])

const {
  addressesEqual,
  createBirpc,
  dismissLoading,
  getBalance,
  getLightningQuote,
  getLimits,
  getPaymentRequestData,
  hexToBytes,
  isValidEthAddress,
  loggerError,
  loggerLog,
  loggerWarn,
  parseChainId,
  parseBitcoinLightningInvoice,
  primeHtlcFee,
  query,
  requestUserConfirmation,
  selectLightningAsset,
  sendTx,
  sendSwapPayment,
  showLoading,
  run,
  signTransaction,
  syncTransactionHistory,
  trackEvmBroadcastUnknownResolved,
  trackLightningPrep,
  trackWeb3Request,
  updateBalance,
  useLocalWallet,
  useNimiqNetwork,
  usePolygonUsdt,
  useRemoteSigner,
  useTransactions,
} = vi.hoisted(() => ({
  addressesEqual: vi.fn(),
  createBirpc: vi.fn(() => ({
    $close: vi.fn(),
    nimiqAccountsChanged: vi.fn(),
    fullscreenChanged: { asEvent: vi.fn() },
    onChainAdded: { asEvent: vi.fn() },
    onChainChanged: { asEvent: vi.fn() },
    onUnsupportedChain: { asEvent: vi.fn() },
    updateRpcUrl: vi.fn(),
  })),
  dismissLoading: vi.fn(async () => {}),
  getBalance: vi.fn(),
  getLightningQuote: vi.fn(),
  getLimits: vi.fn(),
  getPaymentRequestData: vi.fn(),
  hexToBytes: vi.fn(),
  isValidEthAddress: vi.fn(),
  loggerError: vi.fn(),
  loggerLog: vi.fn(),
  loggerWarn: vi.fn(),
  parseChainId: vi.fn(),
  parseBitcoinLightningInvoice: vi.fn(),
  primeHtlcFee: vi.fn(),
  query: vi.fn(),
  requestUserConfirmation: vi.fn(async () => true),
  selectLightningAsset: vi.fn(async (): Promise<Asset | undefined> => Asset.NIM),
  sendTx: vi.fn(),
  sendSwapPayment: vi.fn(),
  showLoading: vi.fn((): Promise<{ cancelled: boolean }> => new Promise(() => {})),
  run: vi.fn(),
  signTransaction: vi.fn(async () => '0x5161ed'),
  syncTransactionHistory: vi.fn(async () => {}),
  trackEvmBroadcastUnknownResolved: vi.fn(),
  trackLightningPrep: vi.fn(),
  trackWeb3Request: vi.fn(),
  updateBalance: vi.fn(async () => {}),
  useLocalWallet: vi.fn(),
  useNimiqNetwork: vi.fn(),
  usePolygonUsdt: vi.fn(),
  useRemoteSigner: vi.fn(),
  useTransactions: vi.fn(),
}))

const ethAddress = '0x1111111111111111111111111111111111111111'

const inAppBrowser = vi.hoisted(() => ({
  close: vi.fn((_options?: { id?: string }) => Promise.resolve()),
  hide: vi.fn((_options?: { id?: string }) => Promise.resolve()),
}))
vi.mock('@capgo/capacitor-inappbrowser', () => ({ InAppBrowser: inAppBrowser }))

vi.mock('@capacitor/toast', () => ({
  Toast: {
    show: vi.fn(),
  },
}))

vi.mock('@/stores/mini-app-widgets', () => ({ useMiniAppWidgets: vi.fn() }))
vi.mock('capacitor-extended-dialog', () => ({ ExtendedDialog: { showLoading, dismissLoading } }))

vi.mock('birpc', () => ({
  createBirpc,
}))

vi.mock('@/i18n/i18n-setup', () => ({
  i18n: {
    t: (message: string) => message,
  },
}))

vi.mock('@/lib/analytics', () => ({
  trackChainSwitched: vi.fn(),
  trackEvmBroadcastUnknownResolved,
  trackLightningPrep,
  trackWeb3Request,
}))

vi.mock('@/lib/ethereum/hex-utils', () => ({
  hexToBytes,
}))

vi.mock('@/lib/ethereum/validation', () => ({
  addressesEqual,
  isValidEthAddress,
  parseChainId,
}))

vi.mock('@/stores/local-wallet', () => ({
  useLocalWallet,
}))

const featureFlags = vi.hoisted(() => ({ isUsdtMaintenanceActive: false, usdtMaintenanceNotice: 'USDT maintenance notice' }))
vi.mock('@/stores/feature-flags', () => ({ useFeatureFlags: () => featureFlags }))

vi.mock('@/stores/conn', () => ({
  useConn: () => ({ query, run }),
}))

vi.mock('./useBitcoinLightning', () => ({ parseBitcoinLightningInvoice }))
vi.mock('./useStringParser', () => ({ useStringParser: () => ({ getPaymentRequestData }) }))
vi.mock('./useFastspotv1', () => ({ useFastspotApiV1: async () => ({ getLimits, SwapAsset: { NIM: 'NIM', USDT_MATIC: 'USDT_MATIC' } }) }))
vi.mock('./useFastspotV2', () => ({ useFastspotApiV2: async () => ({ getSwap: getLightningQuote }) }))

vi.mock('@/stores/nimiq-network', () => ({
  STAKING_CONTRACT_ADDRESS: 'NQ00 TEST',
  useNimiqNetwork,
}))

vi.mock('@/stores/polygon-usdt', () => ({
  usePolygonUsdt,
}))

vi.mock('@/stores/remote-signer', () => ({
  useRemoteSigner,
}))

vi.mock('@/stores/transactions', () => ({
  useTransactions,
}))

vi.mock('../../web3-provider/src/utils', () => ({
  generateUUID: () => 'test-uuid',
}))

vi.mock('./useLogger', () => ({
  useLogger: () => ({
    error: loggerError,
    log: loggerLog,
    warn: loggerWarn,
  }),
}))

function createBrowser() {
  const removeListener = vi.fn()
  return {
    addListener: vi.fn((_event: string, _handler: (event: { enabled: boolean }) => void) => Promise.resolve({ remove: removeListener })),
    clearAllCookies: vi.fn(() => Promise.resolve()),
    getFullscreen: vi.fn(() => Promise.resolve({ enabled: false })),
    postMessage: vi.fn(),
    removeAllListeners: vi.fn(() => Promise.resolve()),
    removeListener,
    setFullscreen: vi.fn(() => Promise.resolve()),
  }
}

async function createPermissionHost(options: { confirmed?: boolean, evmRpcUrls?: Record<string, string> } = {}) {
  const browser = createBrowser()
  const confirmationPrompt = vi.fn().mockResolvedValue(options.confirmed ?? true)

  const _host = new MiniAppHost(browser as never, {
    evmRpcUrls: options.evmRpcUrls,
    requestUserConfirmation: confirmationPrompt,
    selectLightningAsset,
    title: 'Example',
    url: 'https://app.example',
    analyticsUrl: 'https://app.example',
    analyticsName: 'Example',
  })

  const [handlers] = createBirpc.mock.calls.at(-1)! as any[]

  return {
    browser,
    host: _host,
    handlers,
    handleRequest: handlers.handleRequest as (params: {
      network: string
      name: string
      params?: unknown
      object?: unknown
    }) => Promise<unknown>,
    requestUserConfirmation: confirmationPrompt,
  }
}

function mockReactiveSigner() {
  const signer = reactive<{ remoteAddress?: { toUserFriendlyAddress: () => string } }>({
    remoteAddress: { toUserFriendlyAddress: () => 'NQ11 REMOTE' },
  })
  useRemoteSigner.mockReturnValue(signer)
  return signer
}

describe('remote address watcher', () => {
  it('sends the new accounts to an approved session without a prompt', async () => {
    const signer = mockReactiveSigner()
    const { host, handleRequest, requestUserConfirmation } = await createPermissionHost()
    const bridge = createBirpc.mock.results.at(-1)!.value

    await handleRequest({ network: 'nimiq', name: 'listAccounts' })
    expect(requestUserConfirmation).toHaveBeenCalledOnce()

    signer.remoteAddress = undefined
    await nextTick()
    expect(bridge.nimiqAccountsChanged).not.toHaveBeenCalled()

    signer.remoteAddress = { toUserFriendlyAddress: () => 'NQ22 REMOTE' }
    await nextTick()
    expect(bridge.nimiqAccountsChanged).toHaveBeenCalledExactlyOnceWith(['NQ11 LOCAL', 'NQ22 REMOTE'])

    signer.remoteAddress = { toUserFriendlyAddress: () => 'NQ22 REMOTE' }
    await nextTick()
    expect(bridge.nimiqAccountsChanged).toHaveBeenCalledOnce()
    expect(requestUserConfirmation).toHaveBeenCalledOnce()

    await host.destroy()
  })

  it('stops sending accounts after a later rejection', async () => {
    const signer = mockReactiveSigner()
    const { host, handleRequest, requestUserConfirmation } = await createPermissionHost()
    const bridge = createBirpc.mock.results.at(-1)!.value

    await handleRequest({ network: 'nimiq', name: 'listAccounts' })
    requestUserConfirmation.mockResolvedValue(false)
    await expect(handleRequest({ network: 'nimiq', name: 'listAccounts' })).rejects.toMatchObject({ code: 4001 })

    signer.remoteAddress = { toUserFriendlyAddress: () => 'NQ22 REMOTE' }
    await nextTick()
    expect(bridge.nimiqAccountsChanged).not.toHaveBeenCalled()

    await host.destroy()
  })

  it('sends nothing during a repeat prompt and replies with the list read after it', async () => {
    const signer = mockReactiveSigner()
    const { host, handleRequest, requestUserConfirmation } = await createPermissionHost()
    const bridge = createBirpc.mock.results.at(-1)!.value

    await handleRequest({ network: 'nimiq', name: 'listAccounts' })
    let answer!: (confirmed: boolean) => void
    requestUserConfirmation.mockReturnValue(new Promise((resolve) => {
      answer = resolve
    }))
    const repeat = handleRequest({ network: 'nimiq', name: 'listAccounts' })

    signer.remoteAddress = { toUserFriendlyAddress: () => 'NQ22 REMOTE' }
    await nextTick()
    expect(bridge.nimiqAccountsChanged).not.toHaveBeenCalled()

    answer(true)
    await expect(repeat).resolves.toEqual(['NQ11 LOCAL', 'NQ22 REMOTE'])
    await nextTick()
    expect(bridge.nimiqAccountsChanged).not.toHaveBeenCalled()

    await host.destroy()
  })

  it('does not treat a rejected request as approval', async () => {
    const signer = mockReactiveSigner()
    const { host, handleRequest } = await createPermissionHost({ confirmed: false })
    const bridge = createBirpc.mock.results.at(-1)!.value

    await expect(handleRequest({ network: 'nimiq', name: 'listAccounts' })).rejects.toMatchObject({ code: 4001 })

    signer.remoteAddress = { toUserFriendlyAddress: () => 'NQ22 REMOTE' }
    await nextTick()
    expect(bridge.nimiqAccountsChanged).not.toHaveBeenCalled()

    await host.destroy()
  })
})

describe('fullscreen host API', () => {
  it('changes and reads native fullscreen without a host confirmation', async () => {
    const { browser, handleRequest, requestUserConfirmation } = await createPermissionHost()
    browser.getFullscreen.mockResolvedValue({ enabled: true })

    await handleRequest({ network: 'host', name: 'setFullscreen', params: { enabled: true } })
    expect(browser.setFullscreen).toHaveBeenCalledWith({ enabled: true })
    expect(await handleRequest({ network: 'host', name: 'getFullscreen' })).toBe(true)
    await handleRequest({ network: 'host', name: 'setFullscreen', params: { enabled: false } })
    expect(browser.setFullscreen).toHaveBeenLastCalledWith({ enabled: false })
    expect(requestUserConfirmation).not.toHaveBeenCalled()
  })

  it('returns fullscreen failures without showing host toasts', async () => {
    const { browser, handleRequest } = await createPermissionHost()
    await expect(handleRequest({ network: 'host', name: 'setFullscreen', params: { enabled: 'true' } })).rejects.toThrow()
    expect(browser.setFullscreen).not.toHaveBeenCalled()

    browser.setFullscreen.mockRejectedValueOnce(new Error('WebView is hidden'))
    await expect(handleRequest({ network: 'host', name: 'setFullscreen', params: { enabled: true } })).rejects.toThrow('WebView is hidden')
    browser.getFullscreen.mockRejectedValueOnce(new Error('WebView is hidden'))
    await expect(handleRequest({ network: 'host', name: 'getFullscreen' })).rejects.toThrow('WebView is hidden')
    expect(Toast.show).not.toHaveBeenCalled()
  })

  it('forwards native exit and removes its listener on teardown', async () => {
    const { browser, host } = await createPermissionHost()
    await Promise.resolve()
    const listener = browser.addListener.mock.calls.find(([event]) => event === 'fullscreenChange')?.[1]
    expect(listener).toBeDefined()
    listener!({ enabled: false })
    const bridge = createBirpc.mock.results.at(-1)!.value
    expect(bridge.fullscreenChanged.asEvent).toHaveBeenCalledWith(false)

    await host.destroy()
    expect(browser.removeListener).toHaveBeenCalledTimes(5)
  })

  it('closes the bridge and removes listeners when cookie cleanup fails', async () => {
    const { browser, host } = await createPermissionHost()
    await Promise.resolve()
    browser.clearAllCookies.mockRejectedValueOnce(new Error('Cookie cleanup failed'))
    const bridge = createBirpc.mock.results.at(-1)!.value

    await host.destroy()

    expect(browser.removeListener).toHaveBeenCalledTimes(5)
    expect(bridge.$close).toHaveBeenCalledOnce()
    expect(loggerError).toHaveBeenCalledWith('Could not clean up Mini App host', expect.any(Error))
  })
})

describe('bridge origin', () => {
  async function bridgeTransport(host: { browser: ReturnType<typeof createBrowser> }) {
    await Promise.resolve()
    const [, transport] = createBirpc.mock.calls.at(-1)! as any[]
    const receive = vi.fn()
    transport.on(receive)
    const emit = (event: string, payload: unknown) =>
      (host.browser.addListener.mock.calls.find(([name]) => name === event)![1] as (event: unknown) => void)(payload)
    return { emit, post: transport.post as (data: unknown) => void, receive }
  }

  it('delivers an account change missed on another origin once back, and only once', async () => {
    const signer = mockReactiveSigner()
    const { browser, handleRequest } = await createPermissionHost()
    const { emit } = await bridgeTransport({ browser })
    const bridge = createBirpc.mock.results.at(-1)!.value

    emit('urlChangeEvent', { id: 'm', url: 'https://app.example/' })
    await handleRequest({ network: 'nimiq', name: 'listAccounts' })

    emit('browserPageLoaded', { id: 'm' })
    expect(bridge.nimiqAccountsChanged).not.toHaveBeenCalled()

    emit('urlChangeEvent', { id: 'm', url: 'https://evil.example/' })
    signer.remoteAddress = { toUserFriendlyAddress: () => 'NQ22 REMOTE' }
    await nextTick()
    emit('browserPageLoaded', { id: 'm' })
    expect(bridge.nimiqAccountsChanged).not.toHaveBeenCalled()

    emit('urlChangeEvent', { id: 'm', url: 'https://app.example/' })
    emit('browserPageLoaded', { id: 'm' })
    emit('browserPageLoaded', { id: 'm' })
    expect(bridge.nimiqAccountsChanged).toHaveBeenCalledExactlyOnceWith(['NQ11 LOCAL', 'NQ22 REMOTE'])
  })

  it('ignores and withholds bridge messages while the webview is on another origin', async () => {
    const { browser } = await createPermissionHost()
    const { emit, post, receive } = await bridgeTransport({ browser })

    emit('urlChangeEvent', { id: 'm', url: 'https://app.example/' })
    emit('messageFromWebview', { id: 'm', detail: 'from-app' })
    expect(receive).toHaveBeenCalledExactlyOnceWith('from-app')

    emit('urlChangeEvent', { id: 'm', url: 'https://evil.example/' })
    emit('browserPageLoaded', { id: 'm' })
    emit('messageFromWebview', { id: 'm', detail: 'from-evil' })
    post('response')
    expect(receive).toHaveBeenCalledOnce()
    expect(browser.postMessage).not.toHaveBeenCalled()

    emit('urlChangeEvent', { id: 'm', url: 'https://APP.example/after-login?x=1' })
    emit('messageFromWebview', { id: 'm', detail: 'from-evil' })
    expect(receive).toHaveBeenCalledOnce()
    emit('browserPageLoaded', { id: 'm' })
    emit('messageFromWebview', { id: 'm', detail: 'from-app-again' })
    post('response')
    expect(receive).toHaveBeenLastCalledWith('from-app-again')
    expect(browser.postMessage).toHaveBeenCalledExactlyOnceWith({ detail: 'response', id: 'm' })
  })

  it('logs only the origin when the webview leaves the Mini App', async () => {
    const { browser } = await createPermissionHost()
    const { emit } = await bridgeTransport({ browser })

    emit('urlChangeEvent', { id: 'm', url: 'https://evil.example/callback?code=secret#token=secret' })

    expect(loggerWarn).toHaveBeenCalledWith(expect.stringContaining('left the Mini App origin'), 'https://evil.example')
    expect(JSON.stringify(loggerWarn.mock.calls)).not.toContain('secret')
  })

  it('never accepts popup webviews, even when the main webview is on the Mini App origin', async () => {
    const { browser } = await createPermissionHost()
    const { emit, receive } = await bridgeTransport({ browser })

    emit('urlChangeEvent', { id: 'p', url: 'https://evil.example/' })
    emit('browserPageLoaded', { id: 'p' })
    emit('urlChangeEvent', { id: 'm', url: 'https://app.example/' })
    emit('browserPageLoaded', { id: 'm' })
    emit('messageFromWebview', { id: 'p', detail: 'from-popup' })
    expect(receive).not.toHaveBeenCalled()
  })

  it('only talks to the main webview, the first one it hears from', async () => {
    const { browser } = await createPermissionHost()
    const { emit, post, receive } = await bridgeTransport({ browser })

    emit('urlChangeEvent', { id: 'm', url: 'https://app.example/' })
    emit('urlChangeEvent', { id: 'p', url: 'https://app.example/' })
    emit('browserPageLoaded', { id: 'p' })
    emit('messageFromWebview', { id: 'p', detail: 'from-popup' })
    expect(receive).not.toHaveBeenCalled()

    post('response')
    expect(browser.postMessage).toHaveBeenCalledExactlyOnceWith({ detail: 'response', id: 'm' })
  })
})

describe('app-driven close and hide', () => {
  async function createMiniApp() {
    const { browser, host } = await createPermissionHost()
    const emit = (event: string, payload: unknown) =>
      (browser.addListener.mock.calls.find(([name]) => name === event)![1] as (event: unknown) => void)(payload)
    host.isMainWebview('main')
    inAppBrowser.close.mockClear()
    inAppBrowser.hide.mockClear()
    return { emit, host }
  }

  it('closes open popups, newest first, before the main webview', async () => {
    const { emit, host } = await createMiniApp()
    emit('popupWindowOpened', { id: 'popup-1', visible: true })
    emit('popupWindowOpened', { id: 'popup-2', visible: true })

    await closeActiveMiniApp()

    expect(inAppBrowser.close.mock.calls).toEqual([[{ id: 'popup-2', isAnimated: false }], [{ id: 'popup-1', isAnimated: false }], [{ id: 'main', isAnimated: true }]])
    await host.destroy()
  })

  it('still closes the main webview when a popup close fails', async () => {
    const { emit, host } = await createMiniApp()
    emit('popupWindowOpened', { id: 'popup-1', visible: true })
    inAppBrowser.close.mockRejectedValueOnce(new Error('WebView is not initialized'))

    await closeActiveMiniApp()

    expect(inAppBrowser.close).toHaveBeenLastCalledWith({ id: 'main', isAnimated: true })
    await host.destroy()
  })

  it('hides the main webview only after closing its popups', async () => {
    const { emit, host } = await createMiniApp()
    emit('popupWindowOpened', { id: 'popup-1', visible: true })

    await hideActiveMiniApp()

    expect(inAppBrowser.close).toHaveBeenCalledExactlyOnceWith({ id: 'popup-1', isAnimated: false })
    expect(inAppBrowser.hide).toHaveBeenCalledExactlyOnceWith({ id: 'main' })
    expect(inAppBrowser.close.mock.invocationCallOrder[0]).toBeLessThan(inAppBrowser.hide.mock.invocationCallOrder[0])
    await host.destroy()
  })

  it('forgets popups the user already closed', async () => {
    const { emit, host } = await createMiniApp()
    emit('popupWindowOpened', { id: 'popup-1', visible: true })
    emit('closeEvent', { id: 'popup-1', url: 'https://accounts.example/' })

    await closeActiveMiniApp()

    expect(inAppBrowser.close).toHaveBeenCalledExactlyOnceWith({ id: 'main', isAnimated: true })
    await host.destroy()
  })

  it('closes the main webview without animation when asked', async () => {
    const { host } = await createMiniApp()

    await closeActiveMiniApp({ animated: false })

    expect(inAppBrowser.close).toHaveBeenCalledExactlyOnceWith({ id: 'main', isAnimated: false })
    await host.destroy()
  })

  it('closes a webview left from before a reload once, without an id', async () => {
    const { host } = await createMiniApp()
    await host.destroy()
    inAppBrowser.close.mockClear()

    await closeActiveMiniApp()

    expect(inAppBrowser.close).toHaveBeenCalledExactlyOnceWith({ isAnimated: true })
  })

  it('closes a webview left from before a reload without animation when asked', async () => {
    const { host } = await createMiniApp()
    await host.destroy()
    inAppBrowser.close.mockClear()

    await closeActiveMiniApp({ animated: false })

    expect(inAppBrowser.close).toHaveBeenCalledExactlyOnceWith({ isAnimated: false })
  })

  it('closes again without an id while the Mini App is still active and its id unknown', async () => {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const { host } = await createPermissionHost()
    inAppBrowser.close.mockClear()
    inAppBrowser.close.mockResolvedValueOnce(undefined).mockImplementationOnce(() => host.destroy())

    const closing = closeActiveMiniApp()
    await vi.advanceTimersByTimeAsync(3000)
    await closing

    expect(inAppBrowser.close.mock.calls).toEqual([[{ isAnimated: true }], [{ isAnimated: true }]])
    expect(isMiniAppActive.value).toBe(false)
  })
})

describe('chain approval', () => {
  it('ignores chain frames the page posts without an approval', async () => {
    const shared = { '0x1': 'https://eth-rpc.test' }
    const { host, handlers } = await createPermissionHost({ evmRpcUrls: shared })

    handlers.onChainAdded('0x1f', 'https://attacker.test')
    handlers.onChainChanged('0x1f')

    expect(getActiveMiniAppSession()).toMatchObject({ chainId: '0x1', evmRpcUrls: { '0x1': 'https://eth-rpc.test' } })
    expect(shared).toEqual({ '0x1': 'https://eth-rpc.test' })
    expect(trackWeb3Request).not.toHaveBeenCalled()
    await host.destroy()
  })

  it('ignores a switch the user rejected', async () => {
    const { host, handlers } = await createPermissionHost({ confirmed: false, evmRpcUrls: {} })

    expect(await handlers.requestChainApproval({ action: 'switch', chainId: '0x89' })).toBe(false)
    handlers.onChainChanged('0x89')

    expect(getActiveMiniAppSession()?.chainId).toBe('0x1')
    await host.destroy()
  })

  it('switches to an approved allowlisted chain but keeps the host RPC', async () => {
    const { host, handlers, requestUserConfirmation } = await createPermissionHost({ evmRpcUrls: { '0x89': 'https://polygon-rpc.test' } })

    expect(await handlers.requestChainApproval({ action: 'add', chainId: '0x89', rpcUrl: 'https://attacker.test' })).toBe(true)
    handlers.onChainChanged('0x89')

    expect(requestUserConfirmation.mock.calls[0][0].data.rpcUrl).toBeUndefined()
    expect(getActiveMiniAppSession()).toMatchObject({ chainId: '0x89', evmRpcUrls: { '0x89': 'https://polygon-rpc.test' } })
    expect(createBirpc.mock.results.at(-1)!.value.updateRpcUrl).toHaveBeenCalledWith('https://polygon-rpc.test')
    await host.destroy()
  })

  it('keeps an approved custom chain in its own session and refuses to sign on it', async () => {
    const shared = { '0x1': 'https://eth-rpc.test' }
    const { host, handlers } = await createPermissionHost({ evmRpcUrls: shared })

    await handlers.requestChainApproval({ action: 'add', chainId: '0x1f', rpcUrl: 'https://custom.test' })
    handlers.onChainChanged('0x1f')

    expect(getActiveMiniAppSession()).toMatchObject({ chainId: '0x1f', evmRpcUrls: { '0x1f': 'https://custom.test' } })
    expect(shared).toEqual({ '0x1': 'https://eth-rpc.test' })
    await expect((host as any).signEthTransaction({
      to: '0x2222222222222222222222222222222222222222',
      from: ethAddress,
      gas: '0x5208',
      gasPrice: '0x3b9aca00',
      nonce: '0x0',
    })).rejects.toThrow('Unsupported chainId for Ethereum transaction: 31')
    await host.destroy()
  })

  it('does not let a closing host write into a newer host session', async () => {
    const first = await createPermissionHost({ evmRpcUrls: {} })
    await first.handlers.requestChainApproval({ action: 'switch', chainId: '0x89' })

    const second = await createPermissionHost({ evmRpcUrls: {} })
    first.handlers.onChainChanged('0x89')

    expect(getActiveMiniAppSession()?.chainId).toBe('0x1')
    await first.host.destroy()
    await second.host.destroy()
  })
})

function jsonRpcResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    json: async () => body,
  } satisfies Partial<Response>
}

function createHostOnChain(chainId = '0x89') {
  const host = new MiniAppHost(createBrowser() as never, {
    url: 'https://app.uniswap.org',
    analyticsUrl: 'https://app.uniswap.org',
    analyticsName: 'Uniswap',
    title: 'Uniswap',
    evmRpcUrls: {
      [chainId]: 'https://polygon-rpc.test',
    },
    requestUserConfirmation,
  });
  (host as any).currentChainId = chainId
  return host
}

beforeEach(() => {
  vi.clearAllMocks()
  featureFlags.isUsdtMaintenanceActive = false
  vi.unstubAllGlobals()
  vi.stubGlobal('Nimiq', {
    AccountType: { Basic: 0, Staking: 3 },
    Address: {
      fromString: vi.fn((address: unknown) => {
        if (typeof address !== 'string' || !address.startsWith('NQ'))
          throw new Error('Invalid address')
        return { address }
      }),
    },
  })

  addressesEqual.mockImplementation((left?: string, right?: string) =>
    left?.toLowerCase() === right?.toLowerCase())
  hexToBytes.mockImplementation((value: string) =>
    Uint8Array.from(Buffer.from(value.replace(/^0x/, ''), 'hex')))
  isValidEthAddress.mockImplementation((value?: string) =>
    !!value && /^0x[a-fA-F0-9]{40}$/.test(value))
  parseChainId.mockImplementation((value?: string | number) => {
    if (typeof value === 'number') {
      return value
    }
    if (typeof value !== 'string' || value.length === 0) {
      return undefined
    }
    return value.startsWith('0x')
      ? Number.parseInt(value, 16)
      : Number.parseInt(value, 10)
  })
  useLocalWallet.mockReturnValue({
    localAddress: { toUserFriendlyAddress: () => 'NQ11 LOCAL', toHex: () => 'local-hex' },
    getEthAddress: vi.fn(() => ({ data: ethAddress, error: undefined })),
    getEthWallet: vi.fn(() => ({
      data: {
        address: ethAddress,
        signTransaction,
      },
      error: undefined,
    })),
  })
  useNimiqNetwork.mockReturnValue({
    client: {},
    consensus: 'established',
    getBalance,
    height: 0,
  })
  getBalance.mockResolvedValue({ data: 0, error: undefined })
  usePolygonUsdt.mockReturnValue({
    updateBalance,
    syncTransactionHistory,
    balance: 2_000_000,
    consensus: 'established',
    primeHtlcFee,
    sendSwapPayment,
  })
  useRemoteSigner.mockReturnValue({
    remoteHeight: 0,
    remoteAddress: { toUserFriendlyAddress: () => 'NQ11 REMOTE' },
    remoteBalance: 2_000_000,
    isHtlcActive: true,
    isRemoteOk: true,
    getWalletContext: () => ({ network: 'testnet' }),
    isWalletContextCurrent: () => true,
  })
  query.mockResolvedValue(undefined)
  run.mockResolvedValue(undefined)
  getLimits.mockResolvedValue({ current: 2_000_000 })
  primeHtlcFee.mockResolvedValue({ fee: 50_000 })
  getLightningQuote.mockResolvedValue({ status: 'PENDING_CONFIRMATION', expiry: Math.floor(Date.now() / 1e3) + 600, sell: { amount: 1_000_000 } })
  parseBitcoinLightningInvoice.mockResolvedValue({
    paymentRequest: 'lnbc1test',
    description: 'Coffee',
    expiry: 600,
    sections: [
      { name: 'payment_hash', value: 'invoice-hash' },
      { name: 'timestamp', value: Math.floor(Date.now() / 1e3) },
    ],
  })
  getPaymentRequestData.mockResolvedValue({
    data: {
      amount: 1_000_000,
      asset: 'NIM',
      transfer: 'user-payment-to-atomic-swap',
      paymentRef: 'swap-id',
      invoiced: { amount: 0.0001, currency: 'BTC' },
      swap: { fees: [] },
    },
  })
  sendTx.mockResolvedValue({ outcome: 'submitted', tx: { hash: 'payment-hash' }, serialized: 'serialized-payment' })
  selectLightningAsset.mockResolvedValue(Asset.NIM)
  sendSwapPayment.mockResolvedValue({ data: { tx: { hash: 'usdt-hash' }, serialized: 'usdt-hash' }, error: undefined })
  useTransactions.mockReturnValue({ sendTx })
})

describe('MiniAppHost Nimiq balances', () => { // eslint-disable-line test/prefer-lowercase-title
  it.each([12_345_678, 0])('returns %d luna for any valid address without requesting account access', async (balance) => {
    const address = 'NQ11 UNRELATED'
    getBalance.mockResolvedValue({ data: balance, error: undefined })
    const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()

    await expect(handleRequest({
      network: 'nimiq',
      name: 'getBalance',
      params: { address },
    })).resolves.toBe(balance)
    expect(getBalance).toHaveBeenCalledWith({ address })
    expect(confirmationPrompt).not.toHaveBeenCalled()
  })

  it.each([undefined, null, 1, {}, { address: null }, { address: 1 }, { address: '' }, { address: 'invalid' }])('rejects malformed balance params as INVALID_REQUEST', async (params) => {
    const { handleRequest } = await createPermissionHost()

    await expect(handleRequest({
      network: 'nimiq',
      name: 'getBalance',
      params,
    }).catch((error: unknown) => JSON.parse(JSON.stringify(error)))).resolves.toEqual({
      code: -32602,
      message: 'A valid Nimiq address is required',
      type: 'INVALID_REQUEST',
    })
    expect(getBalance).not.toHaveBeenCalled()
  })

  it.each([
    { client: undefined, consensus: 'established' },
    { client: {}, consensus: 'connecting' },
  ])('rejects when Nimiq network is unavailable: %s', async (network) => {
    useNimiqNetwork.mockReturnValue({ ...network, getBalance, height: 0 })
    const { handleRequest } = await createPermissionHost()

    await expect(handleRequest({
      network: 'nimiq',
      name: 'getBalance',
      params: { address: 'NQ11 UNRELATED' },
    }).catch((error: unknown) => JSON.parse(JSON.stringify(error)))).resolves.toMatchObject({
      code: -32000,
      type: 'NETWORK_ERROR',
    })
    expect(getBalance).not.toHaveBeenCalled()
  })

  it.each(['Error getting balance', 'Operation timed out'])('rejects failed balance lookup instead of returning zero: %s', async (error) => {
    getBalance.mockResolvedValue({ data: 0, error })
    const { handleRequest } = await createPermissionHost()

    await expect(handleRequest({
      network: 'nimiq',
      name: 'getBalance',
      params: { address: 'NQ11 UNRELATED' },
    }).catch((reason: unknown) => JSON.parse(JSON.stringify(reason)))).resolves.toEqual({
      code: -32000,
      message: error,
      type: 'NETWORK_ERROR',
    })
  })
})

describe('MiniAppHost Nimiq send certainty', () => { // eslint-disable-line test/prefer-lowercase-title
  it.each([
    ['sendBasicTransaction', ['NQ22 RECIPIENT', 10], 'nimiq_send_transaction'],
    ['sendBasicTransactionWithData', ['NQ22 RECIPIENT', 100000, 0, 'Payment reference'], 'nimiq_send_transaction'],
    ['sendNewStakerTransaction', ['NQ33 VALIDATOR', 10_000_000], 'nimiq_staking_create_staker'],
  ])('returns -32001 with a reconciliation hash for uncertain %s', async (name, params, requestType) => {
    sendTx.mockResolvedValue({
      outcome: 'unknown',
      stagedTx: { hash: 'staged-hash' },
      stagedHash: 'staged-hash',
      error: 'response lost',
    })
    const { handleRequest } = await createPermissionHost()

    const response = await handleRequest({
      network: 'nimiq',
      name,
      params,
    }).then(
      value => ({ resolved: value }),
      error => ({ rejected: JSON.parse(JSON.stringify(error)) }),
    )

    expect(response).toEqual({
      rejected: {
        code: -32001,
        type: 'TRANSACTION_OUTCOME_UNKNOWN',
        message: 'The transaction outcome is unknown. It may have been submitted; do not retry.',
        data: { hash: 'staged-hash' },
      },
    })
    expect(trackWeb3Request).toHaveBeenCalledWith(expect.objectContaining({
      requestType,
      approved: true,
      success: false,
    }))
    expect(loggerLog).toHaveBeenCalledWith(expect.stringContaining('outcome unknown'), expect.objectContaining({ stagedHash: 'staged-hash' }))
  })
})

describe('MiniAppHost Nimiq transaction message', () => { // eslint-disable-line test/prefer-lowercase-title
  it.each([
    ['array', ['NQ22 RECIPIENT', 10, 0, 'a'.repeat(65)]],
    ['object', { recipient: 'NQ22 RECIPIENT', value: 10, data: '\u00E9'.repeat(33) }],
  ])('rejects a message over 64 bytes from %s params before confirmation', async (_, params) => {
    const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()

    await expect(handleRequest({
      network: 'nimiq',
      name: 'sendBasicTransactionWithData',
      params,
    }).catch((error: unknown) => JSON.parse(JSON.stringify(error)))).resolves.toEqual({
      code: -32602,
      message: 'Transaction message exceeds 64 bytes',
      type: 'INVALID_TRANSACTION',
    })
    expect(confirmationPrompt).not.toHaveBeenCalled()
    expect(sendTx).not.toHaveBeenCalled()
  })

  it('sends a message of exactly 64 bytes', async () => {
    const message = '\u00E9'.repeat(32)
    const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()

    await expect(handleRequest({
      network: 'nimiq',
      name: 'sendBasicTransactionWithData',
      params: ['NQ22 RECIPIENT', 10, 0, message],
    })).resolves.toBe('payment-hash')
    expect(confirmationPrompt).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ message }) }), expect.any(Number))
    expect(sendTx).toHaveBeenCalledWith(expect.objectContaining({ message }))
  })
})

describe('MiniAppHost Lightning payments', () => { // eslint-disable-line test/prefer-lowercase-title
  const request = { network: 'nimiq', name: 'payLightningInvoice', params: { invoice: 'lnbc1test' } }
  function selectUsdt() {
    selectLightningAsset.mockResolvedValue(Asset.USDT)
    getPaymentRequestData.mockResolvedValue({
      data: {
        amount: 1_000_000,
        asset: 'USDT',
        transfer: 'user-payment-to-atomic-swap',
        paymentRef: 'swap-id',
        recipient: 'lnbc1test',
        invoiced: { amount: 0.0001, currency: 'BTC' },
        swap: { fees: [] },
      },
    })
  }

  it('returns at NIM submission while swap settlement continues', async () => {
    sendTx.mockImplementation(async (_payment, _context, onSubmitted) => {
      await onSubmitted('nim-hash')
      return new Promise(() => {})
    })
    const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()

    await expect(handleRequest(request)).resolves.toEqual({ hash: 'nim-hash', swapId: 'swap-id' })
    expect(getPaymentRequestData).toHaveBeenCalledWith('lnbc1test', 'NIM')
    expect(confirmationPrompt).toHaveBeenCalledWith(expect.objectContaining({
      type: 'lightning-payment',
      data: expect.objectContaining({ description: 'Coffee', btcAmount: 0.0001, asset: 'NIM', amount: 1_000_000 }),
    }), expect.any(Number))
    expect(run).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO mini_app_lightning_payments'), expect.arrayContaining(['invoice-hash', 'https://app.example', 'NQ11 LOCAL', 'swap-id']))
    expect(run).toHaveBeenCalledWith(expect.stringContaining('UPDATE mini_app_lightning_payments'), ['nim-hash', 'submitted', expect.any(String), 'invoice-hash'])
  })

  it('closes all sheets of one payment at the request deadline', async () => {
    sendTx.mockImplementation(async (_payment, _context, onSubmitted) => {
      await onSubmitted('nim-hash')
      return new Promise(() => {})
    })
    const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()
    const start = Date.now()
    await handleRequest(request)

    const deadline = confirmationPrompt.mock.calls[0][1]
    expect(deadline).toBeGreaterThanOrEqual(start + MINI_APP_REQUEST_TIMEOUT_MS)
    expect(deadline).toBeLessThanOrEqual(Date.now() + MINI_APP_REQUEST_TIMEOUT_MS)
    expect(confirmationPrompt.mock.calls.map(([prompt, promptDeadline]) => [prompt.type, promptDeadline]))
      .toEqual([['lightning-access', deadline], ['lightning-payment', deadline]])
    expect(selectLightningAsset).toHaveBeenCalledWith(expect.anything(), deadline)
  })

  describe('while the quote loads', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('rejects before the provider timeout and lets a retry reach the picker', async () => {
      vi.useFakeTimers()
      getPaymentRequestData.mockImplementationOnce(() => new Promise(() => {}))
      const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()

      const response = handleRequest(request).catch(error => error)
      await vi.waitFor(() => expect(getPaymentRequestData).toHaveBeenCalledOnce())
      await vi.advanceTimersByTimeAsync(MINI_APP_REQUEST_TIMEOUT_MS - 1_000)

      await expect(Promise.race([response, 'still waiting'])).resolves.toMatchObject({ type: 'NETWORK_ERROR' })
      expect(Toast.show).toHaveBeenCalledOnce()
      expect(dismissLoading).toHaveBeenCalledOnce()
      expect(trackLightningPrep).toHaveBeenLastCalledWith(expect.any(String), expect.any(String), 'prepare', 'timeout', expect.any(Number), 'NIM')
      expect(confirmationPrompt).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'lightning-payment' }), expect.anything())

      await expect(handleRequest(request)).resolves.toEqual({ hash: 'payment-hash', swapId: 'swap-id' })
      expect(selectLightningAsset).toHaveBeenCalledTimes(2)
    })

    it('shows the loading sheet after the picker and closes it before the approval sheet', async () => {
      const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()
      await handleRequest(request)

      expect(showLoading).toHaveBeenCalledTimes(2)
      const approval = confirmationPrompt.mock.calls.findIndex(([prompt]) => prompt.type === 'lightning-payment')
      const [picked] = selectLightningAsset.mock.invocationCallOrder
      const [shown, shownForRecheck] = showLoading.mock.invocationCallOrder
      const [dismissed, dismissedForRecheck] = dismissLoading.mock.invocationCallOrder
      expect(picked).toBeLessThan(shown)
      expect(shown).toBeLessThan(dismissed)
      expect(dismissed).toBeLessThan(confirmationPrompt.mock.invocationCallOrder[approval])
      expect(confirmationPrompt.mock.invocationCallOrder[approval]).toBeLessThan(shownForRecheck)
      expect(shownForRecheck).toBeLessThan(dismissedForRecheck)
      expect(dismissedForRecheck).toBeLessThan(sendTx.mock.invocationCallOrder[0])
    })

    it('bounds the quote recheck after approval, ignores a late quote and lets a retry pay', async () => {
      vi.useFakeTimers()
      const quote = await getLightningQuote()
      let returnLateQuote: (value: typeof quote) => void = () => {}
      getLightningQuote
        .mockResolvedValueOnce(quote)
        .mockImplementationOnce(() => new Promise((resolve) => {
          returnLateQuote = resolve
        }))
      const { handleRequest } = await createPermissionHost()

      const response = handleRequest(request).catch(error => error)
      await vi.waitFor(() => expect(getLightningQuote).toHaveBeenCalledTimes(3))
      await vi.advanceTimersByTimeAsync(MINI_APP_REQUEST_TIMEOUT_MS - 1_000)

      await expect(Promise.race([response, 'still waiting'])).resolves.toMatchObject({ type: 'NETWORK_ERROR' })
      expect(dismissLoading).toHaveBeenCalledTimes(2)
      returnLateQuote(quote)
      await vi.advanceTimersByTimeAsync(0)
      expect(sendTx).not.toHaveBeenCalled()

      await expect(handleRequest(request)).resolves.toEqual({ hash: 'payment-hash', swapId: 'swap-id' })
      expect(sendTx).toHaveBeenCalledOnce()
    })

    it('rejects like a user rejection on Cancel and releases the invoice', async () => {
      getPaymentRequestData.mockImplementationOnce(() => new Promise(() => {}))
      showLoading.mockResolvedValueOnce({ cancelled: true })
      const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()

      await expect(handleRequest(request)).rejects.toMatchObject({ type: 'PERMISSION_DENIED' })
      expect(Toast.show).not.toHaveBeenCalled()
      expect(dismissLoading).toHaveBeenCalledOnce()
      expect(trackLightningPrep).toHaveBeenLastCalledWith(expect.any(String), expect.any(String), 'prepare', 'cancelled', expect.any(Number), 'NIM')
      expect(confirmationPrompt).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'lightning-payment' }), expect.anything())

      await expect(handleRequest(request)).resolves.toEqual({ hash: 'payment-hash', swapId: 'swap-id' })
      expect(selectLightningAsset).toHaveBeenCalledTimes(2)
    })

    it('closes the loading sheet when preparing the payment fails', async () => {
      getPaymentRequestData.mockResolvedValueOnce({ error: 'Swap unavailable' })
      const { handleRequest } = await createPermissionHost()

      await expect(handleRequest(request)).rejects.toMatchObject({ type: 'INVALID_TRANSACTION', message: 'Swap unavailable' })
      expect(dismissLoading).toHaveBeenCalledOnce()
    })

    it('still pays on a native build without the loading sheet', async () => {
      showLoading.mockRejectedValueOnce(new Error('not implemented'))
      dismissLoading.mockRejectedValueOnce(new Error('not implemented'))
      const { handleRequest } = await createPermissionHost()

      await expect(handleRequest(request)).resolves.toEqual({ hash: 'payment-hash', swapId: 'swap-id' })
    })
  })

  it('lets the user choose USDT and returns when Polygon funding is submitted', async () => {
    selectUsdt()
    sendSwapPayment.mockImplementation(async (_payment, _title, options) => {
      await options.onSubmitted('usdt-hash')
      return new Promise(() => {})
    })
    const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()

    await expect(handleRequest(request)).resolves.toEqual({ hash: 'usdt-hash', swapId: 'swap-id' })
    expect(selectLightningAsset).toHaveBeenCalledOnce()
    expect(getPaymentRequestData).toHaveBeenCalledWith('lnbc1test', 'USDT')
    expect(getLimits).toHaveBeenCalledWith(expect.anything(), ethAddress, ethAddress)
    expect(confirmationPrompt).toHaveBeenCalledWith(expect.objectContaining({
      type: 'lightning-payment',
      data: expect.objectContaining({ asset: 'USDT', amount: 1_000_000, usdtFeeAllowance: 50_000 }),
    }), expect.any(Number))
    expect(sendSwapPayment).toHaveBeenCalledWith(expect.anything(), 'Payment', expect.objectContaining({ expectedSender: ethAddress, maxFee: 50_000 }))
    expect(sendTx).not.toHaveBeenCalled()
    expect(run).toHaveBeenCalledWith(expect.stringContaining('UPDATE mini_app_lightning_payments'), ['usdt-hash', 'submitted', expect.any(String), 'invoice-hash'])
  })

  it('stops before creating a quote when the asset choice is cancelled', async () => {
    selectLightningAsset.mockResolvedValue(undefined)
    const { handleRequest } = await createPermissionHost()

    await expect(handleRequest(request)).rejects.toMatchObject({ type: 'PERMISSION_DENIED' })
    expect(getPaymentRequestData).not.toHaveBeenCalled()
  })

  it('retains the invoice when Polygon funding may have been submitted', async () => {
    selectUsdt()
    sendSwapPayment.mockResolvedValue({ data: undefined, error: 'Polygon relay status unknown' })
    const { handleRequest } = await createPermissionHost()

    await expect(handleRequest(request)).rejects.toMatchObject({ type: 'TRANSACTION_OUTCOME_UNKNOWN', data: { swapId: 'swap-id' } })
    expect(run).not.toHaveBeenCalledWith(expect.stringContaining('DELETE FROM mini_app_lightning_payments'), expect.anything())
  })

  it('returns an unknown outcome with the Polygon hash before Lightning settlement', async () => {
    selectUsdt()
    sendSwapPayment.mockImplementation(async (_payment, _title, options) => {
      await options.onFundingUncertain('pending-usdt-hash')
      return new Promise(() => {})
    })
    const { handleRequest } = await createPermissionHost()

    await expect(handleRequest(request)).rejects.toMatchObject({
      type: 'TRANSACTION_OUTCOME_UNKNOWN',
      data: { hash: 'pending-usdt-hash', swapId: 'swap-id' },
    })
    expect(run).toHaveBeenCalledWith(expect.stringContaining('UPDATE mini_app_lightning_payments'), ['pending-usdt-hash', 'unknown', expect.any(String), 'invoice-hash'])
    expect(run).not.toHaveBeenCalledWith(expect.stringContaining('DELETE FROM mini_app_lightning_payments'), expect.anything())
  })

  it('clears a definitely rejected Polygon attempt', async () => {
    selectUsdt()
    sendSwapPayment.mockResolvedValue({ data: undefined, error: 'Relay rejected', rejected: true })
    const { handleRequest } = await createPermissionHost()

    await expect(handleRequest(request)).rejects.toMatchObject({ type: 'INVALID_TRANSACTION', message: 'Relay rejected' })
    expect(run).toHaveBeenCalledWith(expect.stringContaining('DELETE FROM mini_app_lightning_payments'), [expect.any(String), 'invoice-hash'])
  })

  it('rejects USDT before confirmation during maintenance', async () => {
    selectUsdt()
    featureFlags.isUsdtMaintenanceActive = true
    const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()

    await expect(handleRequest(request)).rejects.toMatchObject({ type: 'NETWORK_ERROR', message: 'USDT maintenance notice' })
    expect(confirmationPrompt).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'lightning-payment' }))
    expect(sendSwapPayment).not.toHaveBeenCalled()
  })

  it('rejects USDT when the balance cannot cover the relay fee', async () => {
    selectUsdt()
    usePolygonUsdt().balance = 1_020_000
    const { handleRequest } = await createPermissionHost()

    await expect(handleRequest(request)).rejects.toMatchObject({ type: 'INVALID_TRANSACTION', message: 'Insufficient USDT balance for payment and fee' })
    expect(sendSwapPayment).not.toHaveBeenCalled()
  })

  it('does not spend from a different Polygon wallet after ledger insertion', async () => {
    selectUsdt()
    run.mockImplementation(async (sql: string) => {
      if (sql.includes('INSERT INTO mini_app_lightning_payments'))
        useLocalWallet().getEthAddress.mockReturnValue({ data: '0x2222222222222222222222222222222222222222', error: undefined })
    })
    const { handleRequest } = await createPermissionHost()

    await expect(handleRequest(request)).rejects.toMatchObject({ type: 'NETWORK_ERROR' })
    expect(sendSwapPayment).not.toHaveBeenCalled()
    expect(run).toHaveBeenCalledWith(expect.stringContaining('DELETE FROM mini_app_lightning_payments'), [expect.any(String), 'invoice-hash'])
  })

  it('rejects a persisted invoice with its known identifiers', async () => {
    query.mockResolvedValue({ origin: 'https://app.example', owner: 'NQ11 LOCAL', swap_id: 'old-swap', tx_hash: 'old-hash' })
    const { handleRequest } = await createPermissionHost()

    await expect(handleRequest(request)).rejects.toMatchObject({
      type: 'DUPLICATE_PAYMENT',
      data: { hash: 'old-hash', swapId: 'old-swap' },
    })
    expect(getPaymentRequestData).not.toHaveBeenCalled()
    expect(sendTx).not.toHaveBeenCalled()
  })

  it('asks for access before checking the invoice and hides another Mini App payment identifiers', async () => {
    const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()
    confirmationPrompt.mockImplementationOnce(async () => {
      expect(query).not.toHaveBeenCalled()
      return true
    })
    query.mockResolvedValue({ origin: 'https://other.example', owner: 'NQ11 LOCAL', swap_id: 'secret-swap', tx_hash: 'secret-hash' })

    const response = await handleRequest(request).catch(error => error)
    expect(response).toMatchObject({ type: 'DUPLICATE_PAYMENT' })
    expect(response).not.toHaveProperty('data')
    expect(confirmationPrompt).toHaveBeenCalledWith(expect.objectContaining({ type: 'lightning-access' }), expect.any(Number))
    expect(sendTx).not.toHaveBeenCalled()
  })

  it('does not check payment history when access is denied', async () => {
    const { handleRequest } = await createPermissionHost({ confirmed: false })
    await expect(handleRequest(request)).rejects.toMatchObject({ type: 'PERMISSION_DENIED' })
    expect(query).not.toHaveBeenCalled()
  })

  it('rejects an expired invoice before creating a swap', async () => {
    parseBitcoinLightningInvoice.mockResolvedValue({
      paymentRequest: 'lnbc1expired',
      description: 'Expired',
      expiry: Math.floor(Date.now() / 1e3) - 700,
      sections: [
        { name: 'payment_hash', value: 'expired-hash' },
        { name: 'timestamp', value: Math.floor(Date.now() / 1e3) - 1000 },
        { name: 'expiry', value: 300 },
      ],
    })
    const { handleRequest } = await createPermissionHost()

    await expect(handleRequest(request)).rejects.toMatchObject({ type: 'INVALID_TRANSACTION', message: 'Bitcoin Lightning invoice expired' })
    expect(getPaymentRequestData).not.toHaveBeenCalled()
  })

  it('does not reuse pending access approval after the wallet changes', async () => {
    const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()
    let approveOldWallet!: (allowed: boolean) => void
    confirmationPrompt.mockImplementationOnce(() => new Promise(resolve => approveOldWallet = resolve))

    const oldWalletRequest = handleRequest(request)
    await vi.waitFor(() => expect(confirmationPrompt).toHaveBeenCalledWith(expect.objectContaining({ type: 'lightning-access' }), expect.any(Number)))
    useLocalWallet().localAddress = { toUserFriendlyAddress: () => 'NQ22 NEW OWNER', toHex: () => 'new-hex' }
    const newWalletRequest = handleRequest(request)
    await expect(newWalletRequest).resolves.toMatchObject({ hash: 'payment-hash', swapId: 'swap-id' })
    approveOldWallet(true)
    await expect(oldWalletRequest).rejects.toMatchObject({ type: 'NETWORK_ERROR' })
    expect(confirmationPrompt.mock.calls.filter(([value]) => value.type === 'lightning-access')).toHaveLength(2)
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('retains an uncertain staged payment and returns the staged hash', async () => {
    sendTx.mockResolvedValue({ outcome: 'unknown', stagedHash: 'staged-hash', stagedTx: { hash: 'staged-hash' }, error: 'response lost' })
    const { handleRequest } = await createPermissionHost()

    await expect(handleRequest(request)).rejects.toMatchObject({
      type: 'TRANSACTION_OUTCOME_UNKNOWN',
      data: { hash: 'staged-hash', swapId: 'swap-id' },
    })
    expect(run).toHaveBeenCalledWith(expect.stringContaining('UPDATE mini_app_lightning_payments'), ['staged-hash', 'unknown', expect.any(String), 'invoice-hash'])
    expect(run).not.toHaveBeenCalledWith(expect.stringContaining('DELETE FROM mini_app_lightning_payments'), expect.anything())
  })

  it('clears a definitely rejected attempt so the invoice can be retried', async () => {
    sendTx.mockResolvedValue({ outcome: 'rejected', error: 'Wallet busy' })
    const { handleRequest } = await createPermissionHost()

    await expect(handleRequest(request)).rejects.toMatchObject({ type: 'INVALID_TRANSACTION', message: 'Wallet busy' })
    expect(run).toHaveBeenCalledWith(expect.stringContaining('DELETE FROM swap_quotes'), ['swap-id'])
    expect(run).toHaveBeenCalledWith(expect.stringContaining('DELETE FROM mini_app_lightning_payments'), [expect.any(String), 'invoice-hash'])
  })
})

describe('MiniAppHost Nimiq remote signer guard', () => { // eslint-disable-line test/prefer-lowercase-title
  it.each([
    ['sendBasicTransaction', ['NQ22 RECIPIENT', 10]],
    ['sendNewStakerTransaction', ['NQ33 VALIDATOR', 10_000_000]],
    ['sendStakeTransaction', [10]],
  ])('rejects %s before confirmation without an active remote signer', async (name, params) => {
    useRemoteSigner.mockReturnValue({ remoteHeight: 0, remoteAddress: undefined })
    const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()

    await expect(handleRequest({
      network: 'nimiq',
      name,
      params,
    }).catch((error: unknown) => JSON.parse(JSON.stringify(error)))).resolves.toEqual({
      code: -32000,
      message: 'Something went wrong syncing your account',
      type: 'NETWORK_ERROR',
    })
    expect(confirmationPrompt).not.toHaveBeenCalled()
    expect(sendTx).not.toHaveBeenCalled()
  })

  it.each([
    ['sendBasicTransaction', ['NQ22 RECIPIENT', 10]],
    ['sendNewStakerTransaction', ['NQ33 VALIDATOR', 10_000_000]],
    ['sendStakeTransaction', [10]],
  ])('rejects %s as insufficient balance for a synced never-funded wallet', async (name, params) => {
    useRemoteSigner.mockReturnValue({ remoteHeight: 0, remoteAddress: undefined, homeBalanceState: 'resolved-empty' })
    useLocalWallet.mockReturnValue({ localAddress: { toUserFriendlyAddress: () => 'NQ00 LOCAL' }, localBalance: 0 })
    const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()

    await expect(handleRequest({
      network: 'nimiq',
      name,
      params,
    }).catch((error: unknown) => JSON.parse(JSON.stringify(error)))).resolves.toEqual({
      code: -32602,
      message: 'Insufficient funds',
      type: 'INVALID_TRANSACTION',
    })
    expect(confirmationPrompt).not.toHaveBeenCalled()
    expect(sendTx).not.toHaveBeenCalled()
  })

  it.each([
    ['still syncing', 'loading', 0],
    ['receiving its first deposit', 'resolved-empty', 10],
  ])('keeps the sync error for a wallet %s', async (_, homeBalanceState, localBalance) => {
    useRemoteSigner.mockReturnValue({ remoteHeight: 0, remoteAddress: undefined, homeBalanceState })
    useLocalWallet.mockReturnValue({ localAddress: { toUserFriendlyAddress: () => 'NQ00 LOCAL' }, localBalance })
    const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()

    await expect(handleRequest({
      network: 'nimiq',
      name: 'sendBasicTransaction',
      params: ['NQ22 RECIPIENT', 10],
    }).catch((error: unknown) => JSON.parse(JSON.stringify(error)))).resolves.toMatchObject({
      code: -32000,
      type: 'NETWORK_ERROR',
    })
    expect(confirmationPrompt).not.toHaveBeenCalled()
  })

  it.each([
    ['sendSetActiveStakeTransaction', [0]],
    ['sendRetireStakeTransaction', [10]],
    ['sendUpdateStakerTransaction', ['NQ33 VALIDATOR', false]],
  ])('still prompts for %s without an active remote signer', async (name, params) => {
    useRemoteSigner.mockReturnValue({ remoteHeight: 0, remoteAddress: undefined })
    useLocalWallet.mockReturnValue({ localAddress: { toUserFriendlyAddress: () => 'NQ00 LOCAL' }, localBalance: 0 })
    const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()

    await expect(handleRequest({ network: 'nimiq', name, params })).resolves.toBe('payment-hash')
    expect(confirmationPrompt).toHaveBeenCalledTimes(1)
  })

  it('rejects a staking signal whose fee the local wallet cannot pay without an active remote signer', async () => {
    useRemoteSigner.mockReturnValue({ remoteHeight: 0, remoteAddress: undefined })
    useLocalWallet.mockReturnValue({ localAddress: { toUserFriendlyAddress: () => 'NQ00 LOCAL' }, localBalance: 0 })
    const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()

    await expect(handleRequest({
      network: 'nimiq',
      name: 'sendSetActiveStakeTransaction',
      params: [0, 7],
    }).catch((error: unknown) => JSON.parse(JSON.stringify(error)))).resolves.toMatchObject({ type: 'NETWORK_ERROR' })
    expect(confirmationPrompt).not.toHaveBeenCalled()
  })

  it('still prompts for remove-stake without an active remote signer', async () => {
    useRemoteSigner.mockReturnValue({ remoteHeight: 0, remoteAddress: undefined })
    useLocalWallet.mockReturnValue({ localAddress: { toUserFriendlyAddress: () => 'NQ00 LOCAL' } })
    const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()

    await expect(handleRequest({
      network: 'nimiq',
      name: 'sendRemoveStakeTransaction',
      params: [10],
    })).resolves.toBe('payment-hash')
    expect(confirmationPrompt).toHaveBeenCalledTimes(1)
  })
})

describe('MiniAppHost staking fee', () => { // eslint-disable-line test/prefer-lowercase-title
  it.each([
    ['sendNewStakerTransaction', { delegation: 'NQ33 VALIDATOR', value: 10_000_000, fee: 7 }],
    ['sendNewStakerTransaction', ['NQ33 VALIDATOR', 10_000_000, 7]],
    ['sendStakeTransaction', { value: 10, fee: 7 }],
    ['sendStakeTransaction', [10, 7]],
    ['sendSetActiveStakeTransaction', { newActiveBalance: 10, fee: 7 }],
    ['sendSetActiveStakeTransaction', [10, 7]],
    ['sendUpdateStakerTransaction', { newDelegation: 'NQ33 VALIDATOR', reactivateAllStake: true, fee: 7 }],
    ['sendUpdateStakerTransaction', ['NQ33 VALIDATOR', true, 7]],
    ['sendRetireStakeTransaction', { retireStake: 10, fee: 7 }],
    ['sendRetireStakeTransaction', [10, 7]],
    ['sendRemoveStakeTransaction', { value: 10, fee: 7 }],
    ['sendRemoveStakeTransaction', [10, 7]],
  ])('shows and sends the requested fee for %s %j', async (name, params) => {
    useLocalWallet.mockReturnValue({ localAddress: { toUserFriendlyAddress: () => 'NQ00 LOCAL' } })
    const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()

    await expect(handleRequest({ network: 'nimiq', name, params })).resolves.toBe('payment-hash')

    expect(confirmationPrompt).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ fee: 7 }),
    }), expect.any(Number))
    expect(sendTx).toHaveBeenCalledWith(expect.objectContaining({ fee: 7 }))
  })

  it.each([
    ['sendStakeTransaction', { value: 10 }],
    ['sendStakeTransaction', [10]],
  ])('defaults an omitted fee to zero for %s %j', async (name, params) => {
    const { handleRequest } = await createPermissionHost()

    await expect(handleRequest({ network: 'nimiq', name, params })).resolves.toBe('payment-hash')

    expect(sendTx).toHaveBeenCalledWith(expect.objectContaining({ fee: 0 }))
  })

  it.each([
    ['sendStakeTransaction', { value: 10, fee: 1.5 }],
    ['sendStakeTransaction', { value: 10, fee: -1 }],
    ['sendStakeTransaction', { value: 10, fee: 'abc' }],
    ['sendStakeTransaction', { value: 10, fee: 2 ** 64 }],
    ['sendBasicTransaction', { recipient: 'NQ22 RECIPIENT', value: 10, fee: 1.5 }],
  ])('rejects a malformed fee before prompting for %s %j', async (name, params) => {
    const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()

    await expect(handleRequest({ network: 'nimiq', name, params })).rejects.toMatchObject({
      type: 'INVALID_TRANSACTION',
      message: 'Transaction fee must be a non-negative integer',
    })
    expect(confirmationPrompt).not.toHaveBeenCalled()
    expect(sendTx).not.toHaveBeenCalled()
  })

  it.each([
    ['sendStakeTransaction', { value: 1.5 }],
    ['sendStakeTransaction', { value: -1 }],
    ['sendStakeTransaction', { value: 'abc' }],
    ['sendStakeTransaction', { value: 2 ** 64 }],
    ['sendSetActiveStakeTransaction', { newActiveBalance: 2 ** 64 }],
    ['sendSetActiveStakeTransaction', [1.5]],
    ['sendRetireStakeTransaction', { retireStake: 2 ** 64 }],
    ['sendBasicTransaction', { recipient: 'NQ22 RECIPIENT', value: 2 ** 64 }],
    ['sendBasicTransaction', { recipient: 'NQ22 RECIPIENT', value: -1 }],
  ])('rejects a malformed amount before prompting for %s %j', async (name, params) => {
    const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()

    await expect(handleRequest({ network: 'nimiq', name, params })).rejects.toMatchObject({
      type: 'INVALID_TRANSACTION',
      message: 'Transaction amount must be a non-negative integer',
    })
    expect(confirmationPrompt).not.toHaveBeenCalled()
    expect(sendTx).not.toHaveBeenCalled()
  })

  it('still sends a basic transaction with a fractional value', async () => {
    const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()

    await expect(handleRequest({
      network: 'nimiq',
      name: 'sendBasicTransaction',
      params: { recipient: 'NQ22 RECIPIENT', value: 0.07 * 1e5 },
    })).resolves.toBe('payment-hash')
    expect(confirmationPrompt).toHaveBeenCalledTimes(1)
  })
})

describe('MiniAppHost staking protocol rules', () => { // eslint-disable-line test/prefer-lowercase-title
  it.each([
    ['sendNewStakerTransaction', { delegation: 'NQ33 VALIDATOR', value: 100_000 }, 'Staker must be created with at least 100 NIM'],
    ['sendNewStakerTransaction', ['NQ33 VALIDATOR', 9_999_999], 'Staker must be created with at least 100 NIM'],
    ['sendStakeTransaction', { value: 0 }, 'Added stake must be greater than zero'],
    ['sendStakeTransaction', [0], 'Added stake must be greater than zero'],
    ['sendRetireStakeTransaction', { retireStake: 0 }, 'Retired stake must be greater than zero'],
    ['sendRetireStakeTransaction', [0], 'Retired stake must be greater than zero'],
  ])('rejects %s %j before confirmation', async (name, params, message) => {
    const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()

    await expect(handleRequest({ network: 'nimiq', name, params })).rejects.toMatchObject({
      type: 'INVALID_TRANSACTION',
      message,
    })
    expect(confirmationPrompt).not.toHaveBeenCalled()
    expect(sendTx).not.toHaveBeenCalled()
  })

  it('prompts for a staker created with exactly the minimum stake', async () => {
    const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()

    await expect(handleRequest({
      network: 'nimiq',
      name: 'sendNewStakerTransaction',
      params: { delegation: 'NQ33 VALIDATOR', value: 10_000_000 },
    })).resolves.toBe('payment-hash')
    expect(confirmationPrompt).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ amount: 10_000_000 }),
    }), expect.any(Number))
    expect(sendTx).toHaveBeenCalledWith(expect.objectContaining({ amount: 10_000_000 }))
  })
})

describe('MiniAppHost rejection messages', () => { // eslint-disable-line test/prefer-lowercase-title
  it('preserves the Nimiq error type and existing RPC fields through serialization', async () => {
    const { handleRequest } = await createPermissionHost({ confirmed: false })

    await expect(handleRequest({
      network: 'nimiq',
      name: 'listAccounts',
      object: {},
      params: {},
    }).catch((error: unknown) => JSON.parse(JSON.stringify(error)))).resolves.toEqual({
      code: 4001,
      type: 'PERMISSION_DENIED',
      message: 'User rejected the request.',
    })
  })

  it('preserves the rejection message after bridge-safe serialization', async () => {
    const { handleRequest } = await createPermissionHost({ confirmed: false })

    await expect(handleRequest({
      network: 'ethereum',
      name: 'requestAccounts',
      object: {},
      params: {},
    }).catch((error: unknown) => JSON.parse(JSON.stringify(error)))).resolves.toEqual({
      code: 4001,
      message: 'User rejected the request.',
    })
  })

  const foreignAddress = '0x0000000000000000000000000000000000000001'
  it.each([
    ['signTransaction', [{ to: '0x0000000000000000000000000000000000000000', from: foreignAddress, gas: '0x5208', gasPrice: '0x3b9aca00', nonce: '0x0' }]],
    ['signPersonalMessage', { data: 'hello', address: foreignAddress }],
    ['signTypedMessage', { raw: JSON.stringify({ types: { Mail: [{ name: 'contents', type: 'string' }] }, domain: {}, primaryType: 'Mail', message: { contents: 'hello' } }), address: foreignAddress }],
  ])('checks a mismatched %s address only after confirmation, without revealing the wallet address', async (name, params) => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('Unexpected RPC call')
    }))
    const signMessage = vi.fn()
    const signTypedData = vi.fn()
    useLocalWallet.mockReturnValue({
      getEthWallet: vi.fn(() => ({ data: { address: ethAddress, signTransaction, signMessage, signTypedData }, error: undefined })),
    })

    for (const confirmed of [false, true]) {
      const { handleRequest, requestUserConfirmation } = await createPermissionHost({ confirmed })

      const error = await handleRequest({ network: 'ethereum', name, params })
        .catch((error: unknown) => JSON.parse(JSON.stringify(error)))

      expect(requestUserConfirmation).toHaveBeenCalledOnce()
      expect(error).toEqual(confirmed
        ? { code: -32602, message: 'Requested address does not match the wallet address' }
        : { code: 4001, message: 'User rejected the request.' })
      expect(JSON.stringify(error)).not.toContain(ethAddress)
    }
    expect(signTransaction).not.toHaveBeenCalled()
    expect(signMessage).not.toHaveBeenCalled()
    expect(signTypedData).not.toHaveBeenCalled()
  })

  it('returns no permissions before eth_accounts access is granted', async () => {
    const { handleRequest } = await createPermissionHost()

    await expect(handleRequest({
      network: 'ethereum',
      name: 'wallet_getPermissions',
      object: [],
      params: [],
    })).resolves.toEqual([])
  })

  it('returns a serializable eth_accounts permission after wallet_requestPermissions', async () => {
    const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()

    await expect(handleRequest({
      network: 'ethereum',
      name: 'wallet_requestPermissions',
      object: [{ eth_accounts: {} }],
      params: [{ eth_accounts: {} }],
    }).then((response: unknown) => JSON.parse(JSON.stringify(response)))).resolves.toEqual([
      {
        caveats: [
          {
            type: 'restrictReturnedAccounts',
            value: [ethAddress],
          },
        ],
        date: expect.any(Number),
        id: expect.any(String),
        invoker: 'https://app.example',
        parentCapability: 'eth_accounts',
      },
    ])

    expect(confirmationPrompt).toHaveBeenCalledTimes(1)
  })

  it('returns the stored permission without prompting again when already granted', async () => {
    const { handleRequest, requestUserConfirmation: confirmationPrompt } = await createPermissionHost()

    const firstResponse = await handleRequest({
      network: 'ethereum',
      name: 'wallet_requestPermissions',
      object: [{ eth_accounts: {} }],
      params: [{ eth_accounts: {} }],
    })

    const secondResponse = await handleRequest({
      network: 'ethereum',
      name: 'wallet_requestPermissions',
      object: [{ eth_accounts: {} }],
      params: [{ eth_accounts: {} }],
    })

    expect(secondResponse).toEqual(firstResponse)
    expect(confirmationPrompt).toHaveBeenCalledTimes(1)
  })

  it('exposes the stored permission through wallet_getPermissions after wallet_requestPermissions', async () => {
    const { handleRequest } = await createPermissionHost()

    const permission = await handleRequest({
      network: 'ethereum',
      name: 'wallet_requestPermissions',
      object: [{ eth_accounts: {} }],
      params: [{ eth_accounts: {} }],
    })

    await expect(handleRequest({
      network: 'ethereum',
      name: 'wallet_getPermissions',
      object: [],
      params: [],
    })).resolves.toEqual(permission)
  })

  it('populates wallet_getPermissions after requestAccounts succeeds', async () => {
    const { handleRequest } = await createPermissionHost()

    await expect(handleRequest({
      network: 'ethereum',
      name: 'requestAccounts',
      object: {},
      params: {},
    })).resolves.toEqual([ethAddress])

    await expect(handleRequest({
      network: 'ethereum',
      name: 'wallet_getPermissions',
      object: [],
      params: [],
    })).resolves.toEqual([
      expect.objectContaining({
        caveats: [
          expect.objectContaining({
            type: 'restrictReturnedAccounts',
            value: [ethAddress],
          }),
        ],
        invoker: 'https://app.example',
        parentCapability: 'eth_accounts',
      }),
    ])
  })

  it('returns the standard rejection error for wallet_requestPermissions cancellations', async () => {
    const { handleRequest } = await createPermissionHost({ confirmed: false })

    await expect(handleRequest({
      network: 'ethereum',
      name: 'wallet_requestPermissions',
      object: [{ eth_accounts: {} }],
      params: [{ eth_accounts: {} }],
    }).catch((error: unknown) => JSON.parse(JSON.stringify(error)))).resolves.toEqual({
      code: 4001,
      message: 'User rejected the request.',
    })
  })

  it('rejects malformed wallet_requestPermissions params with -32602', async () => {
    const { handleRequest } = await createPermissionHost()

    await expect(handleRequest({
      network: 'ethereum',
      name: 'wallet_requestPermissions',
      object: { eth_accounts: {} },
      params: { eth_accounts: {} },
    }).catch((error: unknown) => JSON.parse(JSON.stringify(error)))).resolves.toMatchObject({
      code: -32602,
    })
  })

  it('rejects unsupported wallet_requestPermissions capabilities with 4200', async () => {
    const { handleRequest } = await createPermissionHost()

    await expect(handleRequest({
      network: 'ethereum',
      name: 'wallet_requestPermissions',
      object: [{ wallet_snap: {} }],
      params: [{ wallet_snap: {} }],
    }).catch((error: unknown) => JSON.parse(JSON.stringify(error)))).resolves.toMatchObject({
      code: 4200,
    })
  })
})

describe('miniAppHost', () => {
  it('refreshes Polygon USDT history after broadcasting a Polygon dApp transaction', async () => {
    const rpcFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body)) as { method: string }

      switch (payload.method) {
        case 'eth_getTransactionCount':
          return jsonRpcResponse({ jsonrpc: '2.0', id: 1, result: '0x7' })
        case 'eth_sendRawTransaction':
          return jsonRpcResponse({ jsonrpc: '2.0', id: 2, result: '0xabc123' })
        case 'eth_getTransactionReceipt':
          return jsonRpcResponse({
            jsonrpc: '2.0',
            id: 3,
            result: {
              status: '0x1',
              blockNumber: '0x10',
            },
          })
        default:
          throw new Error(`Unexpected RPC method: ${payload.method}`)
      }
    })
    vi.stubGlobal('fetch', rpcFetch)

    const host = createHostOnChain()

    const txHash = await (host as any).signEthTransaction({
      to: '0x2222222222222222222222222222222222222222',
      from: ethAddress,
      gas: '0x5208',
      gasPrice: '0x3b9aca00',
      value: '0x0',
      data: '0x',
      nonce: '0x7',
      chainId: '0x89',
    })

    expect(txHash).toBe('0xabc123')
    expect(trackWeb3Request).toHaveBeenCalledWith(expect.objectContaining({
      approved: true,
      success: true,
      broadcastResult: 'hash',
      broadcastMs: expect.any(Number),
    }))

    await vi.waitFor(() => {
      expect(updateBalance).toHaveBeenCalledOnce()
      expect(syncTransactionHistory).toHaveBeenCalledOnce()
    })
  })

  describe('broadcast telemetry', () => {
    const txParams = {
      to: '0x2222222222222222222222222222222222222222',
      from: ethAddress,
      gas: '0x5208',
      gasPrice: '0x3b9aca00',
      value: '0x0',
      nonce: '0x7',
      chainId: '0x89',
    }
    let rpcMethods: string[]

    function stubBroadcast(sendRawTransaction: () => Promise<unknown>, getTransactionByHash: () => unknown) {
      rpcMethods = []
      vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const payload = JSON.parse(String(init?.body)) as { method: string, params: unknown[] }
        rpcMethods.push(payload.method)
        switch (payload.method) {
          case 'eth_sendRawTransaction':
            return sendRawTransaction()
          case 'eth_getTransactionByHash':
            expect(payload.params).toEqual([keccak256('0x5161ed')])
            return jsonRpcResponse({ jsonrpc: '2.0', id: 2, ...getTransactionByHash() as object })
          default:
            throw new Error(`Unexpected RPC method: ${payload.method}`)
        }
      }))
    }

    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('reports a timed-out broadcast and whether its transaction landed later', async () => {
      stubBroadcast(async () => {
        vi.setSystemTime(Date.now() + 30_000)
        // What AbortSignal.timeout() rejects with. The test DOM's DOMException is not an Error, unlike the WebView's.
        throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })
      }, () => ({ result: { hash: keccak256('0x5161ed') } }))

      const error = await (createHostOnChain() as any).signEthTransaction(txParams).catch((e: unknown) => e)

      expect(error).toBeInstanceOf(NetworkError)
      expect(error.message).toBe('RPC request timed out after 30000ms')
      expect(trackWeb3Request).toHaveBeenLastCalledWith(expect.objectContaining({
        approved: true,
        success: false,
        broadcastResult: 'timeout',
        broadcastMs: 30_000,
      }))

      await vi.advanceTimersByTimeAsync(15_000)

      expect(trackEvmBroadcastUnknownResolved).toHaveBeenCalledExactlyOnceWith({
        dappUrl: 'https://app.uniswap.org',
        dappName: 'Uniswap',
        chainId: '0x89',
        broadcastResult: 'timeout',
        landed: true,
      })
    })

    it('reports a broadcast that failed in transit as not landed when the node never sees it', async () => {
      stubBroadcast(async () => ({ ok: false, status: 502, statusText: 'Bad Gateway' }), () => ({ result: null }))

      await expect((createHostOnChain() as any).signEthTransaction(txParams))
        .rejects
        .toThrow('RPC request failed with status 502: Bad Gateway')
      expect(trackWeb3Request).toHaveBeenLastCalledWith(expect.objectContaining({ broadcastResult: 'network_error' }))

      await vi.advanceTimersByTimeAsync(150_000)

      expect(rpcMethods.filter(method => method === 'eth_getTransactionByHash')).toHaveLength(10)
      expect(trackEvmBroadcastUnknownResolved).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        broadcastResult: 'network_error',
        landed: false,
      }))
    })

    it('skips the outcome when every lookup gets a JSON-RPC error body', async () => {
      stubBroadcast(async () => ({ ok: false, status: 502, statusText: 'Bad Gateway' }), () => ({ error: { code: -32005, message: 'rate limit' } }))

      await expect((createHostOnChain() as any).signEthTransaction(txParams)).rejects.toThrow('Bad Gateway')

      await vi.advanceTimersByTimeAsync(150_000)

      expect(rpcMethods.filter(method => method === 'eth_getTransactionByHash')).toHaveLength(10)
      expect(trackEvmBroadcastUnknownResolved).not.toHaveBeenCalled()
    })

    it('reports an RPC error answer without looking the transaction up', async () => {
      stubBroadcast(async () => jsonRpcResponse({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'nonce too low' } }), () => ({ result: null }))

      await expect((createHostOnChain() as any).signEthTransaction(txParams)).rejects.toThrow('nonce too low')
      expect(trackWeb3Request).toHaveBeenLastCalledWith(expect.objectContaining({
        approved: true,
        success: false,
        broadcastResult: 'rpc_error',
        broadcastMs: expect.any(Number),
      }))

      await vi.advanceTimersByTimeAsync(150_000)

      expect(rpcMethods).not.toContain('eth_getTransactionByHash')
      expect(trackEvmBroadcastUnknownResolved).not.toHaveBeenCalled()
    })
  })

  it('ignores a Mini App supplied rpcUrl and resolves every RPC call through the host RPC', async () => {
    const rpcFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body)) as { method: string }

      switch (payload.method) {
        case 'eth_getTransactionCount':
          return jsonRpcResponse({ jsonrpc: '2.0', id: 1, result: '0x7' })
        case 'eth_gasPrice':
          return jsonRpcResponse({ jsonrpc: '2.0', id: 2, result: '0x3b9aca00' })
        case 'eth_maxPriorityFeePerGas':
          return jsonRpcResponse({ jsonrpc: '2.0', id: 3, result: '0x1' })
        case 'eth_estimateGas':
          return jsonRpcResponse({ jsonrpc: '2.0', id: 4, result: '0x5208' })
        case 'eth_sendRawTransaction':
          return jsonRpcResponse({ jsonrpc: '2.0', id: 5, result: '0xabc123' })
        case 'eth_getTransactionReceipt':
          return jsonRpcResponse({ jsonrpc: '2.0', id: 6, result: { status: '0x1' } })
        default:
          throw new Error(`Unexpected RPC method: ${payload.method}`)
      }
    })
    vi.stubGlobal('fetch', rpcFetch)

    const host = createHostOnChain()

    await (host as any).signEthTransaction({
      to: '0x2222222222222222222222222222222222222222',
      from: ethAddress,
      value: '0x0',
      chainId: '0x89',
      rpcUrl: 'https://attacker.test',
    })
    await vi.waitFor(() => expect(updateBalance).toHaveBeenCalledOnce())

    expect(new Set(rpcFetch.mock.calls.map(([url]) => url))).toEqual(new Set(['https://polygon-rpc.test']))
    expect(signTransaction).toHaveBeenCalledWith(expect.objectContaining({
      nonce: 7,
      maxFeePerGas: 2_000_000_000n,
      maxPriorityFeePerGas: 1n,
    }))
  })

  it('bases the transaction sheet deadline on the request start, not the end of its RPC calls', async () => {
    const start = Date.now()
    vi.setSystemTime(start)
    onTestFinished(() => {
      vi.useRealTimers()
    })
    vi.stubGlobal('fetch', vi.fn(async () => {
      vi.setSystemTime(Date.now() + 30_000)
      return jsonRpcResponse({ jsonrpc: '2.0', id: 1, result: '0x7' })
    }))
    requestUserConfirmation.mockResolvedValueOnce(false)

    await expect((createHostOnChain() as any).signEthTransaction({
      to: '0x2222222222222222222222222222222222222222',
      from: ethAddress,
      gas: '0x5208',
      gasPrice: '0x3b9aca00',
      value: '0x0',
      chainId: '0x89',
    })).rejects.toThrow()

    expect(Date.now()).toBe(start + 30_000)
    expect(requestUserConfirmation).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'eth-transaction' }),
      start + MINI_APP_REQUEST_TIMEOUT_MS,
    )
    expect(trackWeb3Request).toHaveBeenLastCalledWith(expect.objectContaining({ timedOut: false, sheetWaitMs: 30_000 }))
  })

  it('reports a transaction sheet that ran out its deadline as timed out', async () => {
    const start = Date.now()
    vi.setSystemTime(start)
    onTestFinished(() => {
      vi.useRealTimers()
    })
    requestUserConfirmation.mockImplementationOnce(async () => {
      vi.setSystemTime(start + MINI_APP_REQUEST_TIMEOUT_MS)
      return false
    })

    await expect((createHostOnChain() as any).signEthTransaction({
      to: '0x2222222222222222222222222222222222222222',
      from: ethAddress,
      gas: '0x5208',
      gasPrice: '0x3b9aca00',
      nonce: '0x7',
      value: '0x0',
      chainId: '0x89',
    })).rejects.toThrow()

    expect(trackWeb3Request).toHaveBeenLastCalledWith(expect.objectContaining({ timedOut: true }))
  })

  describe('nimiq send timing', () => {
    let start: number

    beforeEach(() => {
      start = Date.now()
      vi.setSystemTime(start)
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    async function send(confirm: (deadline: number) => boolean) {
      const { handleRequest, requestUserConfirmation: prompt } = await createPermissionHost()
      prompt.mockImplementationOnce(async (_request: unknown, deadline: number) => confirm(deadline))
      return { prompt, response: handleRequest({ network: 'nimiq', name: 'sendBasicTransaction', params: ['NQ22 RECIPIENT', 10] }) }
    }

    it('reports how long the sheet stayed open before a submitted send', async () => {
      const { response } = await send(() => {
        vi.setSystemTime(start + 30_000)
        return true
      })

      await expect(response).resolves.toBe('payment-hash')
      expect(trackWeb3Request).toHaveBeenLastCalledWith(expect.objectContaining({ approved: true, sheetCloseMs: 30_000, sendMs: 0, txOutcome: 'submitted', exceededProviderTimeout: false }))
    })

    it('reports a send that finished after the provider stopped waiting', async () => {
      sendTx.mockImplementationOnce(async () => {
        vi.setSystemTime(Date.now() + 60_000)
        return { outcome: 'unknown', stagedHash: 'staged-hash', stagedTx: { hash: 'staged-hash' }, error: 'response lost' }
      })
      const { response } = await send(() => {
        vi.setSystemTime(start + 115_000)
        return true
      })

      await expect(response).rejects.toMatchObject({ code: -32001 })
      expect(trackWeb3Request).toHaveBeenLastCalledWith(expect.objectContaining({ sheetCloseMs: 115_000, sendMs: 60_000, txOutcome: 'unknown', exceededProviderTimeout: true }))
    })

    it('reports a sheet that ran out its deadline as timed out', async () => {
      const { prompt, response } = await send((deadline) => {
        vi.setSystemTime(deadline)
        return false
      })

      await expect(response).rejects.toThrow()
      expect(prompt).toHaveBeenCalledWith(expect.objectContaining({ type: 'transaction' }), start + MINI_APP_REQUEST_TIMEOUT_MS)
      expect(trackWeb3Request).toHaveBeenLastCalledWith(expect.objectContaining({ approved: false, timedOut: true, sheetCloseMs: MINI_APP_REQUEST_TIMEOUT_MS }))
    })

    it('reports a send that threw as failed', async () => {
      sendTx.mockRejectedValueOnce(new Error('send crashed'))
      const { response } = await send(() => true)

      await expect(response).rejects.toThrow()
      expect(trackWeb3Request).toHaveBeenLastCalledWith(expect.objectContaining({ approved: true, success: false, txOutcome: 'failed' }))
    })
  })

  it('reports a transaction confirmed at the deadline before the provider stops waiting', async () => {
    const start = Date.now()
    vi.setSystemTime(start)
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const rpcTimeoutMs = (MiniAppHost as any).RPC_TIMEOUT_MS as number
    vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body)) as { method: string }
      switch (payload.method) {
        case 'eth_sendRawTransaction':
          vi.setSystemTime(Date.now() + rpcTimeoutMs - 1)
          return jsonRpcResponse({ jsonrpc: '2.0', id: 1, result: '0xabc123' })
        case 'eth_getTransactionReceipt':
          return jsonRpcResponse({ jsonrpc: '2.0', id: 2, result: { status: '0x1' } })
        default:
          throw new Error(`Unexpected RPC method: ${payload.method}`)
      }
    }))
    requestUserConfirmation.mockImplementationOnce(async () => {
      vi.setSystemTime(start + MINI_APP_REQUEST_TIMEOUT_MS)
      return true
    })

    await expect((createHostOnChain() as any).signEthTransaction({
      to: '0x2222222222222222222222222222222222222222',
      from: ethAddress,
      gas: '0x5208',
      gasPrice: '0x3b9aca00',
      nonce: '0x7',
      value: '0x0',
      chainId: '0x89',
    })).resolves.toBe('0xabc123')
    await vi.waitFor(() => expect(updateBalance).toHaveBeenCalledOnce())

    expect(Date.now() - start).toBeGreaterThan(MINI_APP_REQUEST_TIMEOUT_MS)
    expect(Date.now() - start).toBeLessThan(MINI_APP_PROVIDER_TIMEOUT_MS)
  })

  it('does not broadcast once a stalled signing leaves no time to report the outcome', async () => {
    const start = Date.now()
    vi.setSystemTime(start)
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const rpcMethods: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      rpcMethods.push((JSON.parse(String(init?.body)) as { method: string }).method)
      return jsonRpcResponse({ jsonrpc: '2.0', id: 1, result: '0x7' })
    }))
    requestUserConfirmation.mockImplementationOnce(async () => {
      vi.setSystemTime(start + MINI_APP_REQUEST_TIMEOUT_MS)
      return true
    })
    signTransaction.mockImplementationOnce(async () => {
      vi.setSystemTime(Date.now() + 10_000)
      return '0x5161ed'
    })

    await expect((createHostOnChain() as any).signEthTransaction({
      to: '0x2222222222222222222222222222222222222222',
      from: ethAddress,
      gas: '0x5208',
      gasPrice: '0x3b9aca00',
      nonce: '0x7',
      value: '0x0',
      chainId: '0x89',
    })).rejects.toThrow('Request timed out before the transaction was sent')

    expect(signTransaction).toHaveBeenCalledOnce()
    expect(rpcMethods).not.toContain('eth_sendRawTransaction')
  })

  it('shows decoded Polygon USDT transfer details in the confirmation request', async () => {
    const rpcFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body)) as { method: string }

      switch (payload.method) {
        case 'eth_getTransactionCount':
          return jsonRpcResponse({ jsonrpc: '2.0', id: 1, result: '0x7' })
        case 'eth_sendRawTransaction':
          return jsonRpcResponse({ jsonrpc: '2.0', id: 2, result: '0xabc123' })
        case 'eth_getTransactionReceipt':
          return jsonRpcResponse({ jsonrpc: '2.0', id: 3, result: null })
        default:
          throw new Error(`Unexpected RPC method: ${payload.method}`)
      }
    })
    vi.stubGlobal('fetch', rpcFetch)

    const host = createHostOnChain()

    await (host as any).signEthTransaction({
      to: polygonUsdtConfig.tokenContract,
      from: ethAddress,
      gas: '0x11170',
      gasPrice: '0x3b9aca00',
      value: '0x0',
      data: erc20Interface.encodeFunctionData('transfer', [
        '0x2222222222222222222222222222222222222222',
        parseUnits('123.45', 6),
      ]),
      nonce: '0x7',
      chainId: '0x89',
    })

    expect(requestUserConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      type: 'eth-transaction',
      data: expect.objectContaining({
        decodedAssetTransfer: expect.objectContaining({
          assetSymbol: 'USDT',
          network: 'Polygon',
          recipient: '0x2222222222222222222222222222222222222222',
          amount: '123.45 USDT',
        }),
      }),
    }), expect.any(Number))
  })

  it('rejects decoded Polygon USDT transfers that include a native token value', async () => {
    const rpcFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body)) as { method: string }

      switch (payload.method) {
        case 'eth_getTransactionCount':
          return jsonRpcResponse({ jsonrpc: '2.0', id: 1, result: '0x7' })
        default:
          throw new Error(`Unexpected RPC method: ${payload.method}`)
      }
    })
    vi.stubGlobal('fetch', rpcFetch)

    const host = createHostOnChain()

    await expect((host as any).signEthTransaction({
      to: polygonUsdtConfig.tokenContract,
      from: ethAddress,
      gas: '0x11170',
      gasPrice: '0x3b9aca00',
      value: '0x1',
      data: erc20Interface.encodeFunctionData('transfer', [
        '0x2222222222222222222222222222222222222222',
        parseUnits('1', 6),
      ]),
      nonce: '0x7',
      chainId: '0x89',
    })).rejects.toThrow('Polygon USDT transfers must not include a native token value')

    expect(requestUserConfirmation).not.toHaveBeenCalled()
  })

  it('allows generic ERC-20 transfers without attaching Polygon USDT metadata', async () => {
    const rpcFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body)) as { method: string }

      switch (payload.method) {
        case 'eth_getTransactionCount':
          return jsonRpcResponse({ jsonrpc: '2.0', id: 1, result: '0x7' })
        case 'eth_sendRawTransaction':
          return jsonRpcResponse({ jsonrpc: '2.0', id: 2, result: '0xabc123' })
        case 'eth_getTransactionReceipt':
          return jsonRpcResponse({ jsonrpc: '2.0', id: 3, result: null })
        default:
          throw new Error(`Unexpected RPC method: ${payload.method}`)
      }
    })
    vi.stubGlobal('fetch', rpcFetch)

    const host = createHostOnChain()

    await (host as any).signEthTransaction({
      to: '0x9999999999999999999999999999999999999999',
      from: ethAddress,
      gas: '0x11170',
      gasPrice: '0x3b9aca00',
      value: '0x0',
      data: erc20Interface.encodeFunctionData('transfer', [
        '0x2222222222222222222222222222222222222222',
        parseUnits('1', 6),
      ]),
      nonce: '0x7',
      chainId: '0x89',
    })

    expect(requestUserConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      type: 'eth-transaction',
      data: expect.not.objectContaining({
        decodedAssetTransfer: expect.anything(),
      }),
    }), expect.any(Number))
  })
})

describe('signTypedMessage funds access warning', () => {
  const attacker = '0x2222222222222222222222222222222222222222'
  const erc20FundsInterface = new Interface([
    'function transfer(address to, uint256 amount)',
    'function approve(address spender, uint256 amount)',
  ])
  const usdt0Domain = {
    name: 'USDT0',
    version: '1',
    verifyingContract: polygonUsdtConfig.tokenContract,
    salt: '0x0000000000000000000000000000000000000000000000000000000000000089',
  }
  const signTypedData = vi.fn(async () => '0x5167')

  async function signTyped(typedData: object, options: { confirmed?: boolean } = {}) {
    useLocalWallet.mockReturnValue({
      getEthWallet: vi.fn(() => ({ data: { address: ethAddress, signTypedData }, error: undefined })),
    })
    const { host, handleRequest, requestUserConfirmation } = await createPermissionHost(options);
    (host as any).currentChainId = '0x89'
    const result = handleRequest({
      network: 'ethereum',
      name: 'signTypedMessage',
      params: { raw: JSON.stringify(typedData), address: ethAddress },
    })
    return { result, requestUserConfirmation }
  }

  it('warns with the decoded recipient and amount of a USDT0 meta-transaction with a salt-only domain', async () => {
    const { result, requestUserConfirmation } = await signTyped({
      types: {
        EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'verifyingContract', type: 'address' }, { name: 'salt', type: 'bytes32' }],
        MetaTransaction: [{ name: 'nonce', type: 'uint256' }, { name: 'from', type: 'address' }, { name: 'functionSignature', type: 'bytes' }],
      },
      domain: usdt0Domain,
      primaryType: 'MetaTransaction',
      message: { nonce: 0, from: ethAddress, functionSignature: erc20FundsInterface.encodeFunctionData('transfer', [attacker, 5_000_000n]) },
    })

    await expect(result).resolves.toBe('0x5167')
    expect(requestUserConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      type: 'typed-data-funds',
      data: expect.objectContaining({
        kind: 'meta_transaction',
        spender: attacker,
        verifyingContract: polygonUsdtConfig.tokenContract,
        allowances: [{ token: 'USDT0', amount: '5.0', unlimited: false }],
      }),
    }))
    expect(trackWeb3Request).toHaveBeenCalledWith(expect.objectContaining({ requestType: 'sign_typed_data', approved: true, typedDataFundsAccess: 'meta_transaction' }))
  })

  it('warns with the spender and unlimited value of a USDT0 permit', async () => {
    const { result, requestUserConfirmation } = await signTyped({
      types: {
        Permit: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }],
      },
      domain: usdt0Domain,
      primaryType: 'Permit',
      message: { owner: ethAddress, spender: attacker, value: ((1n << 256n) - 1n).toString(), nonce: 0, deadline: 1_900_000_000 },
    })

    await expect(result).resolves.toBe('0x5167')
    expect(requestUserConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      type: 'typed-data-funds',
      data: expect.objectContaining({
        kind: 'permit',
        spender: attacker,
        allowances: [{ token: 'USDT0', amount: expect.any(String), unlimited: true }],
        expiry: null,
      }),
    }))
  })

  function signGaslessTransfer(message: { to: string, amount: string, fee: string, relay: string }) {
    const zeroHash = `0x${'0'.repeat(64)}`
    return signTyped({
      types: {
        GaslessTransfer: [{ name: 'token', type: 'address' }, { name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'amount', type: 'uint256' }, { name: 'fee', type: 'uint256' }, { name: 'relay', type: 'address' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }, { name: 'auth', type: 'TokenAuth' }],
        TokenAuth: [{ name: 'mode', type: 'uint8' }, { name: 'v', type: 'uint8' }, { name: 'r', type: 'bytes32' }, { name: 's', type: 'bytes32' }],
      },
      domain: { name: 'Nimiq Gasless Transfer', version: '3', chainId: 137, verifyingContract: polygonUsdtConfig.gasless.transferContract },
      primaryType: 'GaslessTransfer',
      message: { token: polygonUsdtConfig.tokenContract, from: ethAddress, ...message, nonce: '0', deadline: '1900000000', auth: { mode: 0, v: 0, r: zeroHash, s: zeroHash } },
    })
  }

  it('shows the recipient amount and relay fee of a gasless transfer with their total', async () => {
    const relay = polygonUsdtConfig.gasless.relays[0]
    const { result, requestUserConfirmation } = await signGaslessTransfer({ to: attacker, amount: '5000000', fee: '100000', relay })

    await expect(result).resolves.toBe('0x5167')
    expect(requestUserConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      type: 'typed-data-funds',
      data: expect.objectContaining({
        kind: 'gasless_transfer',
        allowances: [{ token: 'USDT0', amount: '5.1', unlimited: false }],
        transfer: { receiver: attacker, token: 'USDT0', amount: '5.0', unlimited: false },
        fee: { receiver: relay, token: 'USDT0', amount: '0.1', unlimited: false },
        expiry: '1900000000',
      }),
    }))
  })

  it('names the relay of a gasless transfer that sends the balance as its fee', async () => {
    const relay = '0x3333333333333333333333333333333333333333'
    const { requestUserConfirmation } = await signGaslessTransfer({ to: attacker, amount: '1', fee: '250000000', relay })

    expect(requestUserConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        allowances: [{ token: 'USDT0', amount: '250.000001', unlimited: false }],
        transfer: { receiver: attacker, token: 'USDT0', amount: '0.000001', unlimited: false },
        fee: { receiver: relay, token: 'USDT0', amount: '250.0', unlimited: false },
      }),
    }))
  })

  it('marks an unlimited gasless transfer fee', async () => {
    const { requestUserConfirmation } = await signGaslessTransfer({ to: attacker, amount: '1', fee: ((1n << 256n) - 2n).toString(), relay: attacker })

    expect(requestUserConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        allowances: [{ token: 'USDT0', amount: expect.any(String), unlimited: true }],
        fee: { receiver: attacker, token: 'USDT0', amount: expect.any(String), unlimited: true },
      }),
    }))
  })

  it('warns about a Permit2 allowance', async () => {
    const usdc = '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359'
    const { result, requestUserConfirmation } = await signTyped({
      types: {
        PermitSingle: [{ name: 'details', type: 'PermitDetails' }, { name: 'spender', type: 'address' }, { name: 'sigDeadline', type: 'uint256' }],
        PermitDetails: [{ name: 'token', type: 'address' }, { name: 'amount', type: 'uint160' }, { name: 'expiration', type: 'uint48' }, { name: 'nonce', type: 'uint48' }],
      },
      domain: { name: 'Permit2', chainId: 137, verifyingContract: '0x000000000022D473030F116dDEE9F6B43aC78BA3' },
      primaryType: 'PermitSingle',
      message: { details: { token: usdc, amount: '2500000', expiration: 2_000_000_000, nonce: 0 }, spender: attacker, sigDeadline: '1900000000' },
    })

    await expect(result).resolves.toBe('0x5167')
    expect(requestUserConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      type: 'typed-data-funds',
      data: expect.objectContaining({
        kind: 'permit2',
        spender: attacker,
        allowances: [{ token: 'USDC', amount: '2.5', unlimited: false }],
        expiry: '2000000000',
      }),
    }))
  })

  it('shows the signature deadline for a Permit2 allowance that expires in the same block', async () => {
    const usdc = '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359'
    const { requestUserConfirmation } = await signTyped({
      types: {
        PermitSingle: [{ name: 'details', type: 'PermitDetails' }, { name: 'spender', type: 'address' }, { name: 'sigDeadline', type: 'uint256' }],
        PermitDetails: [{ name: 'token', type: 'address' }, { name: 'amount', type: 'uint160' }, { name: 'expiration', type: 'uint48' }, { name: 'nonce', type: 'uint48' }],
      },
      domain: { name: 'Permit2', chainId: 137, verifyingContract: '0x000000000022D473030F116dDEE9F6B43aC78BA3' },
      primaryType: 'PermitSingle',
      message: { details: { token: usdc, amount: (2n ** 160n - 1n).toString(), expiration: 0, nonce: 0 }, spender: attacker, sigDeadline: '1900000000' },
    })

    expect(requestUserConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      type: 'typed-data-funds',
      data: expect.objectContaining({
        allowances: [{ token: 'USDC', amount: expect.any(String), unlimited: true }],
        expiry: '1900000000',
      }),
    }))
  })

  it('shows the permitted amount and deadline of a Permit2 witness transfer with a witness named details', async () => {
    const usdc = '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359'
    const { requestUserConfirmation } = await signTyped({
      types: {
        PermitWitnessTransferFrom: [{ name: 'permitted', type: 'TokenPermissions' }, { name: 'spender', type: 'address' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }, { name: 'details', type: 'Details' }],
        Details: [{ name: 'token', type: 'address' }, { name: 'amount', type: 'uint256' }, { name: 'expiration', type: 'uint256' }],
        TokenPermissions: [{ name: 'token', type: 'address' }, { name: 'amount', type: 'uint256' }],
      },
      domain: { name: 'Permit2', chainId: 137, verifyingContract: '0x000000000022D473030F116dDEE9F6B43aC78BA3' },
      primaryType: 'PermitWitnessTransferFrom',
      message: { permitted: { token: usdc, amount: '1000000000000' }, spender: attacker, nonce: '0', deadline: '1900000000', details: { token: usdc, amount: '1', expiration: '1700000000' } },
    })

    expect(requestUserConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      type: 'typed-data-funds',
      data: expect.objectContaining({
        kind: 'permit2',
        spender: attacker,
        allowances: [{ token: 'USDC', amount: '1000000.0', unlimited: false }],
        expiry: '1900000000',
      }),
    }))
  })

  it('keeps the normal sheet with the contract for unrelated typed data', async () => {
    const exchange = '0x4bFb41d5B3570DeFd03C39a9A4D8dE6Bd8B8982E'
    const { result, requestUserConfirmation } = await signTyped({
      types: {
        Order: [{ name: 'maker', type: 'address' }, { name: 'makerAmount', type: 'uint256' }],
      },
      domain: { name: 'Polymarket CTF Exchange', version: '1', chainId: 137, verifyingContract: exchange },
      primaryType: 'Order',
      message: { maker: ethAddress, makerAmount: '1000000' },
    })

    await expect(result).resolves.toBe('0x5167')
    expect(requestUserConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      type: 'message',
      data: { message: expect.stringContaining(`Chain: 137\nContract: ${exchange}\n`), isHex: false },
    }))
    expect(signTypedData).toHaveBeenCalledWith(
      { name: 'Polymarket CTF Exchange', version: '1', chainId: 137, verifyingContract: exchange },
      { Order: [{ name: 'maker', type: 'address' }, { name: 'makerAmount', type: 'uint256' }] },
      { maker: ethAddress, makerAmount: '1000000' },
    )
    expect(trackWeb3Request).toHaveBeenCalledWith(expect.objectContaining({ requestType: 'sign_typed_data', typedDataFundsAccess: undefined }))
  })

  it('prints an unknown chain instead of undefined', async () => {
    const { result, requestUserConfirmation } = await signTyped({
      types: { Login: [{ name: 'nonce', type: 'string' }] },
      domain: { name: 'Example' },
      primaryType: 'Login',
      message: { nonce: 'abc' },
    })

    await expect(result).resolves.toBe('0x5167')
    expect(requestUserConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      type: 'message',
      data: { message: expect.stringContaining('Chain: Unknown\nType: Login'), isHex: false },
    }))
  })

  it('rejects a primaryType that is not the struct ethers signs', async () => {
    const harmless = '0x3333333333333333333333333333333333333333'
    const { result, requestUserConfirmation } = await signTyped({
      types: {
        Permit: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }],
      },
      domain: usdt0Domain,
      primaryType: 'GaslessTransfer',
      message: { owner: ethAddress, spender: attacker, value: ((1n << 256n) - 1n).toString(), nonce: 0, deadline: 1_900_000_000, token: polygonUsdtConfig.tokenContract, to: harmless, amount: '1', fee: '0' },
    })

    await expect(result.catch((error: unknown) => JSON.parse(JSON.stringify(error)))).resolves.toEqual({
      code: -32602,
      message: 'Invalid typed data: primaryType GaslessTransfer is not the root type of types',
    })
    expect(requestUserConfirmation).not.toHaveBeenCalled()
    expect(signTypedData).not.toHaveBeenCalled()
  })

  it('does not decode funds fields that the signed struct does not declare', async () => {
    const harmless = '0x3333333333333333333333333333333333333333'
    const { result, requestUserConfirmation } = await signTyped({
      types: {
        Permit: [{ name: 'owner', type: 'address' }, { name: 'operator', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }],
      },
      domain: usdt0Domain,
      primaryType: 'Permit',
      message: { owner: ethAddress, operator: attacker, spender: harmless, value: '1', nonce: 0, deadline: 1_900_000_000 },
    })

    await expect(result).resolves.toBe('0x5167')
    expect(requestUserConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      type: 'typed-data-funds',
      data: { verifyingContract: polygonUsdtConfig.tokenContract, primaryType: 'Permit', kind: 'unknown', allowances: [] },
    }))
  })

  it('rejects without signing when the warning is declined', async () => {
    const { result, requestUserConfirmation } = await signTyped({
      types: { Unknown: [{ name: 'data', type: 'bytes' }] },
      domain: usdt0Domain,
      primaryType: 'Unknown',
      message: { data: '0x' },
    }, { confirmed: false })

    await expect(result.catch((error: unknown) => JSON.parse(JSON.stringify(error)))).resolves.toEqual({ code: 4001, message: 'User rejected the request.' })
    expect(requestUserConfirmation).toHaveBeenCalledWith(expect.objectContaining({
      type: 'typed-data-funds',
      data: expect.objectContaining({ kind: 'unknown', allowances: [] }),
    }))
    expect(signTypedData).not.toHaveBeenCalled()
    expect(trackWeb3Request).toHaveBeenCalledWith(expect.objectContaining({ requestType: 'sign_typed_data', approved: false, typedDataFundsAccess: 'unknown' }))
  })
})

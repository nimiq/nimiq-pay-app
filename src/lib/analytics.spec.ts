import type { UserReceiptTransaction } from '@/types/transactions'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildPaymentAnalyticsProps,
  finishPaymentAnalytics,
  getAmountRange,
  identifyUser,
  reportCriticalError,
  startPaymentAnalytics,
  trackAppOpened,
  trackCurrencyChanged,
  trackDAppLaunchFailed,
  trackDeepLinkReplayedAfterUnlock,
  trackFeatureOpened,
  trackFundsBlocked,
  trackMiniAppCatalogLoadFailed,
  trackMyAppsMetric,
  trackPaymentFailed,
  trackPaymentLinkRejected,
  trackPaymentUnknown,
  trackSwapFailed,
  trackSwapStep,
  trackTopUpReceived,
  trackUpdatingConnection,
  trackWalletCreated,
  trackWalletEntrySelected,
  trackWalletImported,
  trackWeb3Request,
} from './analytics'

const state = vi.hoisted(() => ({
  capture: vi.fn(),
  identify: vi.fn(),
  register: vi.fn(),
  captureException: vi.fn(),
  isDev: false,
}))

vi.mock('@capawesome/capacitor-posthog', () => ({
  Posthog: {
    capture: state.capture,
    identify: state.identify,
    register: state.register,
    captureException: state.captureException,
  },
}))

vi.mock('@capgo/capacitor-updater', () => ({
  CapacitorUpdater: { current: vi.fn(async () => ({ bundle: { version: '2.22.1' } })) },
}))

vi.mock('@capacitor/device', () => ({
  Device: { getId: vi.fn(async () => ({ identifier: 'device-id' })) },
}))

vi.mock('@/lib', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib')>()
  return {
    ...actual,
    get isDev() {
      return state.isDev
    },
  }
})

vi.mock('@/composables/useDecrypt', () => ({
  useDecrypt: () => ({
    hasPin: () => true,
    decrypted: { value: false },
  }),
}))

vi.mock('@/composables/useDevice', () => ({
  useDevice: () => ({
    isWeb: false,
  }),
}))

vi.mock('@/stores/app', () => ({
  useApp: () => ({
    activeAsset: 'NIM',
  }),
}))

vi.mock('@/stores/conn', () => ({
  useConn: () => ({
    dbExists: true,
  }),
}))

vi.mock('@/i18n/i18n-setup', () => ({
  i18n: { t: (value: string) => value },
}))

beforeEach(() => {
  state.capture.mockReset()
  state.identify.mockReset()
  state.captureException.mockReset()
  state.isDev = false
})

describe('getAmountRange', () => {
  it('returns <1 for amounts below 1', () => {
    expect(getAmountRange(0)).toBe('<1')
    expect(getAmountRange(0.5)).toBe('<1')
    expect(getAmountRange(0.99)).toBe('<1')
  })

  it('returns 1-10 for amounts between 1 and 10', () => {
    expect(getAmountRange(1)).toBe('1-10')
    expect(getAmountRange(5)).toBe('1-10')
    expect(getAmountRange(10)).toBe('1-10')
  })

  it('returns 10-100 for amounts between 10 and 100', () => {
    expect(getAmountRange(10.01)).toBe('10-100')
    expect(getAmountRange(50)).toBe('10-100')
    expect(getAmountRange(100)).toBe('10-100')
  })

  it('returns 100-1000 for amounts between 100 and 1000', () => {
    expect(getAmountRange(100.01)).toBe('100-1000')
    expect(getAmountRange(500)).toBe('100-1000')
    expect(getAmountRange(1000)).toBe('100-1000')
  })

  it('returns 1000-10000 for amounts between 1000 and 10000', () => {
    expect(getAmountRange(1000.01)).toBe('1000-10000')
    expect(getAmountRange(5000)).toBe('1000-10000')
    expect(getAmountRange(10000)).toBe('1000-10000')
  })

  it('returns 10000-50000 for amounts between 10000 and 50000', () => {
    expect(getAmountRange(10000.01)).toBe('10000-50000')
    expect(getAmountRange(25000)).toBe('10000-50000')
    expect(getAmountRange(50000)).toBe('10000-50000')
  })

  it('returns 50000-100000 for amounts between 50000 and 100000', () => {
    expect(getAmountRange(50000.01)).toBe('50000-100000')
    expect(getAmountRange(75000)).toBe('50000-100000')
    expect(getAmountRange(100000)).toBe('50000-100000')
  })

  it('returns 100000+ for amounts above 100000', () => {
    expect(getAmountRange(100000.01)).toBe('100000+')
    expect(getAmountRange(1000000)).toBe('100000+')
  })

  it('handles negative amounts as <1', () => {
    expect(getAmountRange(-1)).toBe('<1')
  })
})

describe('buildPaymentAnalyticsProps', () => {
  it('converts NIM amount from luna to human-readable before bucketing', async () => {
    const { Asset } = await import('@/lib/assets')
    const { PaymentMethod, Rail, Transfer } = await import('@/types/transactions')
    const props = buildPaymentAnalyticsProps({
      asset: Asset.NIM,
      paymentMethod: PaymentMethod.NIM,
      payWithPuntos: false,
      rail: Rail.CryptoPaymentLink,
      amount: 1_000_000,
      transfer: Transfer.UserPaymentToMerchant,
      hasMessage: false,
    })
    expect(props.amount_range).toBe('1-10')
  })

  it('converts USDT amount from smallest units to human-readable before bucketing', async () => {
    const { Asset } = await import('@/lib/assets')
    const { PaymentMethod, Rail, Transfer } = await import('@/types/transactions')
    const props = buildPaymentAnalyticsProps({
      asset: Asset.USDT,
      paymentMethod: PaymentMethod.USDT,
      payWithPuntos: false,
      rail: Rail.CryptoPaymentLink,
      amount: 50_000_000,
      transfer: Transfer.UserPaymentToMerchant,
      hasMessage: false,
    })
    expect(props.amount_range).toBe('10-100')
  })

  it('reports whether a CPLink recipient was checked against its order', async () => {
    const { Asset } = await import('@/lib/assets')
    const { PaymentMethod, Rail, Transfer } = await import('@/types/transactions')
    const props = buildPaymentAnalyticsProps({
      asset: Asset.NIM,
      paymentMethod: PaymentMethod.NIM,
      payWithPuntos: false,
      rail: Rail.CryptoPaymentLink,
      amount: 1_000_000,
      transfer: Transfer.UserPaymentToMerchant,
      cplRecipientCheck: 'unverified',
      hasMessage: false,
    })
    expect(props.cpl_recipient_check).toBe('unverified')
  })

  it('reports whether the payment request carries a message', async () => {
    const { Asset } = await import('@/lib/assets')
    const { PaymentMethod, Rail, Transfer } = await import('@/types/transactions')
    const props = buildPaymentAnalyticsProps({
      asset: Asset.NIM,
      paymentMethod: PaymentMethod.NIM,
      payWithPuntos: false,
      rail: Rail.NimiqWallet,
      amount: 125_000,
      transfer: Transfer.UserPaymentToMerchant,
      hasMessage: true,
    })
    expect(props.has_message).toBe(true)
  })
})

describe('trackTopUpReceived', () => {
  async function makeReceipt(asset: UserReceiptTransaction['asset'], amount: number): Promise<UserReceiptTransaction> {
    const { Transfer } = await import('@/types/transactions')
    return {
      transfer: Transfer.UserReceipt,
      title: 'Top-Up',
      sender: 'sender',
      recipient: 'recipient',
      status: 'confirmed',
      timestamp: 0,
      amount,
      fee: 0,
      hash: 'hash',
      proofSize: 0,
      asset,
    }
  }

  it('resolves an undefined asset to NIM and buckets luna amount and balance', async () => {
    const { Asset } = await import('@/lib/assets')
    const receipt = await makeReceipt(undefined, 500_000)

    trackTopUpReceived(receipt, 5_000_000)

    expect(state.capture).toHaveBeenCalledWith({
      event: 'top_up_received',
      properties: { asset: Asset.NIM, amount_range: '1-10', balance_range: '10-100' },
    })
  })

  it('buckets a USDT deposit and balance from 6-decimal base units', async () => {
    const { Asset } = await import('@/lib/assets')
    const receipt = await makeReceipt(Asset.USDT, 50_000_000)

    trackTopUpReceived(receipt, 1_000_000_000)

    expect(state.capture).toHaveBeenCalledWith({
      event: 'top_up_received',
      properties: { asset: Asset.USDT, amount_range: '10-100', balance_range: '100-1000' },
    })
  })

  it('does not emit capture events in development mode', async () => {
    const { Asset } = await import('@/lib/assets')
    state.isDev = true
    const receipt = await makeReceipt(Asset.USDT, 50_000_000)

    trackTopUpReceived(receipt, 1_000_000_000)

    expect(state.capture).not.toHaveBeenCalled()
  })
})

describe('payment analytics state', () => {
  it('starts a pending payment attempt with the provided timestamp', () => {
    const analyticsState = startPaymentAnalytics(123)

    expect(analyticsState).toEqual({
      startedAt: 123,
      status: 'started',
    })
  })

  it('keeps the original start timestamp when marking a terminal state', () => {
    const started = startPaymentAnalytics(456)
    const completed = finishPaymentAnalytics(started, 'completed')

    expect(completed).toEqual({
      startedAt: 456,
      status: 'completed',
    })
  })

  it('stops treating failed or completed attempts as cancellable', () => {
    const started = startPaymentAnalytics(789)

    expect(finishPaymentAnalytics(started, 'failed').status).toBe('failed')
    expect(finishPaymentAnalytics(started, 'completed').status).toBe('completed')
  })
})

describe('core analytics events', () => {
  it('captures app_opened with snake_case properties', async () => {
    const { Asset } = await import('@/lib/assets')

    trackAppOpened({
      openSource: 'cold_start',
      hasWallet: true,
      isUnlocked: false,
      activeAsset: Asset.USDT,
    })

    expect(state.capture).toHaveBeenCalledWith({
      event: 'app_opened',
      properties: {
        open_source: 'cold_start',
        has_wallet: true,
        is_unlocked: false,
        active_asset: Asset.USDT,
      },
    })
  })

  it('omits optional active_asset for feature events when not provided', () => {
    trackFeatureOpened({
      featureName: 'mini_apps',
      source: 'menu',
      channel: 'modal',
    })

    expect(state.capture).toHaveBeenCalledWith({
      event: 'feature_opened',
      properties: {
        feature_name: 'mini_apps',
        source: 'menu',
        channel: 'modal',
      },
    })
  })

  it('captures My Apps events with snake_case properties', () => {
    trackMyAppsMetric({ event: 'impression', appId: 'nimiq/nimshop', railId: 'play_earn', position: 2 })
    trackMyAppsMetric({ event: 'first_session_end', added: true, firstAddSource: 'hero' })
    trackMyAppsMetric({ event: 'layout_changed', action: 'reorder', appId: 'nimiq/nimshop' })

    expect(state.capture.mock.calls.map(([call]) => call)).toEqual([
      { event: 'my_apps_impression', properties: { app_id: 'nimiq/nimshop', rail_id: 'play_earn', position: 2 } },
      { event: 'my_apps_first_session_end', properties: { added: true, first_add_source: 'hero' } },
      { event: 'my_apps_layout_changed', properties: { action: 'reorder', app_id: 'nimiq/nimshop' } },
    ])
  })

  it('captures My Apps visits, blocked resizes and Mini App failures', () => {
    trackMyAppsMetric({ event: 'viewed', entry: 'swipe', appCount: 8, pageCount: 2, bigCount: 1, catalogSize: 'large' })
    trackMyAppsMetric({ event: 'resize_blocked', appId: 'nimiq/nimshop', limit: 'full', size: 'large' })
    trackDAppLaunchFailed({ name: 'Uniswap', source: 'my_apps', reason: 'timeout', duration_ms: 15_000 })
    trackDAppLaunchFailed({ source: 'search', reason: 'load_error', duration_ms: 900 })
    trackMiniAppCatalogLoadFailed({ status: 503, has_saved_catalog: true })

    expect(state.capture.mock.calls.map(([call]) => call)).toEqual([
      { event: 'my_apps_viewed', properties: { entry: 'swipe', app_count: 8, page_count: 2, big_count: 1, catalog_size: 'large' } },
      { event: 'my_apps_resize_blocked', properties: { app_id: 'nimiq/nimshop', limit: 'full', size: 'large' } },
      { event: 'miniapp_launch_failed', properties: { dapp_name: 'Uniswap', source: 'my_apps', reason: 'timeout', duration_ms: 15_000 } },
      { event: 'miniapp_launch_failed', properties: { source: 'search', reason: 'load_error', duration_ms: 900 } },
      { event: 'miniapp_catalog_load_failed', properties: { status: 503, has_saved_catalog: true } },
    ])
  })

  it('reports only the reason of a rejected payment link', () => {
    trackPaymentLinkRejected('invoice_expired')

    expect(state.capture).toHaveBeenCalledExactlyOnceWith({ event: 'payment_link_rejected', properties: { reason: 'invoice_expired' } })
  })

  it('captures wallet lifecycle events with the expected payloads', () => {
    trackWalletEntrySelected('create_with_promo_code')
    trackWalletCreated({ entryMethod: 'create_with_promo_code', hasReferralCode: true })
    trackWalletImported()

    expect(state.capture).toHaveBeenNthCalledWith(1, {
      event: 'wallet_entry_selected',
      properties: { entry_method: 'create_with_promo_code' },
    })
    expect(state.capture).toHaveBeenNthCalledWith(2, {
      event: 'wallet_created',
      properties: {
        entry_method: 'create_with_promo_code',
        has_referral_code: true,
      },
    })
    expect(state.capture).toHaveBeenNthCalledWith(3, {
      event: 'wallet_imported',
      properties: { entry_method: 'import' },
    })
  })

  it.each([
    ['nimiq_staking_add_stake', 'staking'],
    ['nimiq_send_transaction', 'send'],
    ['nimiq_sign', undefined],
  ] as const)('classifies %s without changing its request type', (requestType, transactionKind) => {
    trackWeb3Request({
      requestType,
      blockchain: 'nimiq',
      dappUrl: 'https://example.test/',
      dappName: 'Test',
      approved: true,
      success: false,
    })

    expect(state.capture).toHaveBeenCalledWith({
      event: 'miniapp_web3_request',
      properties: expect.objectContaining({ request_type: requestType }),
    })
    expect(state.capture.mock.calls[0][0].properties.transaction_kind).toBe(transactionKind)
  })

  it('captures a currency change with only the whole minutes since the app was opened', () => {
    vi.spyOn(Date, 'now').mockReturnValueOnce(performance.timeOrigin + 120.9 * 60_000)

    trackCurrencyChanged()

    expect(state.capture).toHaveBeenCalledExactlyOnceWith({
      event: 'currency_changed',
      properties: { minutes_since_app_opened: 120 },
    })
  })

  it('captures a held deeplink replayed after unlock without its URL', () => {
    trackDeepLinkReplayedAfterUnlock(true)

    expect(state.capture).toHaveBeenCalledWith({
      event: 'deeplink_replayed_after_unlock',
      properties: { page_reloaded: true },
    })
  })

  it('does not emit capture events in development mode', () => {
    state.isDev = true

    trackWalletEntrySelected('create')
    trackFeatureOpened({
      featureName: 'pay',
      source: 'footer_pay_button',
      channel: 'flow',
    })

    expect(state.capture).not.toHaveBeenCalled()
  })
})

describe('reportCriticalError', () => {
  const flushReports = async () => {
    await Promise.resolve()
    await Promise.resolve()
  }

  it('captures an Error with its message, name and stack', async () => {
    const error = new TypeError('boom')

    reportCriticalError(error)
    await flushReports()

    expect(state.captureException).toHaveBeenCalledWith({
      message: 'boom',
      name: 'TypeError',
      properties: { stack: error.stack },
    })
  })

  it('reports the same error once', async () => {
    const error = new Error('Request is a string')

    reportCriticalError(error, { flow: 'payment' })
    reportCriticalError(error, { flow: 'payment' })
    await flushReports()

    expect(state.captureException).toHaveBeenCalledOnce()
  })

  it('redacts addresses from the message', async () => {
    reportCriticalError(new Error('Request: NQ80 E3XT 79B1 D8U8 EFDN FHB0 MSGX 1NR5 MYMQ'))
    await flushReports()

    expect(state.captureException.mock.calls[0][0].message).toBe('Request: NQ…')
  })

  it('normalizes non-Error values into an Error', async () => {
    reportCriticalError('plain failure')
    await flushReports()

    expect(state.captureException).toHaveBeenCalledWith({
      message: 'plain failure',
      name: 'Error',
      properties: { stack: expect.any(String) },
    })
  })

  it('merges context into the reported properties', async () => {
    const error = new Error('invariant')

    reportCriticalError(error, { flow: 'payment' })
    await flushReports()

    expect(state.captureException).toHaveBeenCalledWith({
      message: 'invariant',
      name: 'Error',
      properties: { flow: 'payment', stack: error.stack },
    })
  })

  it('reports even in development mode (filterable via the isDev person-property)', async () => {
    state.isDev = true

    reportCriticalError(new Error('still reported'))
    await flushReports()

    expect(state.captureException).toHaveBeenCalledTimes(1)
  })
})

describe('trackFundsBlocked', () => {
  it('captures the reason with its properties', () => {
    trackFundsBlocked('activation_failed', { tx_hash: 'abc' })

    expect(state.capture).toHaveBeenCalledWith({ event: 'funds_blocked', properties: { reason: 'activation_failed', tx_hash: 'abc' } })
  })
})

describe('trackUpdatingConnection', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([
    ['confirm', 'auto'],
    ['cancel', 'close_button'],
    ['gesture', 'other'],
    [undefined, 'other'],
  ])('reports how long the modal stayed open and that dismiss role %s closed it by %s', async (role, closedBy) => {
    vi.useFakeTimers()
    let dismiss!: (detail: { role?: string }) => void
    const modal = { onDidDismiss: () => new Promise(resolve => dismiss = resolve) } as unknown as HTMLIonModalElement

    trackUpdatingConnection(modal)
    expect(state.capture).toHaveBeenCalledWith({ event: 'updating_connection_opened', properties: {} })

    vi.advanceTimersByTime(45_000)
    dismiss({ role })
    await Promise.resolve()

    expect(state.capture).toHaveBeenCalledTimes(2)
    expect(state.capture).toHaveBeenLastCalledWith({ event: 'updating_connection_closed', properties: { duration_ms: 45_000, closed_by: closedBy } })
  })
})

describe('trackSwapStep', () => {
  it('captures the step with swap pair and provider', async () => {
    const { Asset } = await import('@/lib/assets')
    trackSwapStep({ step: 'cosign', ok: true, asset: Asset.NIM, swap_id: 'swap-1', duration_ms: 1200, tx_sent: true })

    expect(state.capture).toHaveBeenCalledWith({
      event: 'swap_step',
      properties: { step: 'cosign', ok: true, asset: 'NIM', swap_id: 'swap-1', duration_ms: 1200, tx_sent: true, swap_pair: 'NIM_BTC_LN', swap_provider: 'fastspot' },
    })
  })

  it('redacts addresses and hashes from the error reason', async () => {
    const { Asset } = await import('@/lib/assets')
    trackSwapStep({ step: 'broadcast', ok: false, asset: Asset.NIM, error_reason: `Rejected ${'a'.repeat(64)} from NQ07 0000 0000 0000 0000 0000 0000 0000 0000` })

    expect(state.capture.mock.calls[0][0].properties.error_reason).toBe('Rejected … from NQ…')
  })

  it('redacts Lightning invoices, LNURLs and Bitcoin addresses from the error reason', async () => {
    const { Asset } = await import('@/lib/assets')
    const invoice = 'lnbc10u1pjqqqqqpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdqqcqzzsxqyz5vq'
    trackSwapStep({
      step: 'quote',
      ok: false,
      asset: Asset.NIM,
      error_reason: `Bad peer ${invoice}, LNURL1DP68GURN8GHJ7UM9WFMXJCM99E3K7MF0V9CXJ0M385EKVCENXC6R2C35XVUKXEFCV5MKVV34X5EKZD3EV56NYD3HXQURZEPEXEJXXEPNXSCRVWFNV9NXZCN9XQ6XYEFHVGCXXCMYXYMNSERXFQ5FNS, bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq, 1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2`,
    })

    expect(state.capture.mock.calls[0][0].properties.error_reason).toBe('Bad peer ln…, ln…, btc…, btc…')
  })

  it('redacts testnet Bitcoin addresses but keeps long camelCase words', async () => {
    const { Asset } = await import('@/lib/assets')
    trackSwapStep({ step: 'quote', ok: false, asset: Asset.NIM, error_reason: 'maxPriorityFeePerGasTooHigh for mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn' })

    expect(state.capture.mock.calls[0][0].properties.error_reason).toBe('maxPriorityFeePerGasTooHigh for btc…')
  })
})

describe('trackPaymentUnknown', () => {
  it('captures payment_unknown with a redacted error reason', async () => {
    const { Asset } = await import('@/lib/assets')
    const { PaymentMethod } = await import('@/types/transactions')
    trackPaymentUnknown({
      asset: Asset.NIM,
      payment_method: PaymentMethod.NIM,
      transfer_type: undefined,
      amount_range: '1-10',
      is_atomic_swap: true,
      has_message: false,
      duration_ms: 31000,
      error_reason: 'Timeout for NQ07 0000 0000 0000 0000 0000 0000 0000 0000',
    })

    expect(state.capture).toHaveBeenCalledWith({
      event: 'payment_unknown',
      properties: expect.objectContaining({ is_atomic_swap: true, duration_ms: 31000, error_reason: 'Timeout for NQ…' }),
    })
  })
})

describe('failure error reasons', () => {
  it('redacts Lightning invoices from swap_failed', async () => {
    const { Asset } = await import('@/lib/assets')
    trackSwapFailed({ asset: Asset.USDT, error_reason: 'Invalid peer lnbc10u1pjqqqqqpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdqqcqzzsxqyz5vq' })

    expect(state.capture.mock.calls[0][0]).toMatchObject({ event: 'swap_failed', properties: { error_reason: 'Invalid peer ln…', swap_pair: 'USDT_BTC_LN' } })
  })

  it('redacts addresses from payment_failed', async () => {
    const { Asset } = await import('@/lib/assets')
    const { PaymentMethod } = await import('@/types/transactions')
    trackPaymentFailed({
      asset: Asset.NIM,
      payment_method: PaymentMethod.NIM,
      transfer_type: undefined,
      amount_range: '1-10',
      is_atomic_swap: false,
      has_message: false,
      error_reason: 'Rejected for NQ07 0000 0000 0000 0000 0000 0000 0000 0000',
    })

    expect(state.capture.mock.calls[0][0]).toMatchObject({ event: 'payment_failed', properties: { error_reason: 'Rejected for NQ…' } })
  })
})

describe('identifyUser', () => {
  it('registers the OTA bundle version on every event', async () => {
    await identifyUser()

    expect(state.identify).toHaveBeenCalledWith({ distinctId: 'device-id', userProperties: { isDev: false } })
    expect(state.register).toHaveBeenCalledWith({ key: 'bundle_version', value: '2.22.1' })
  })
})

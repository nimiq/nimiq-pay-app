import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'
import { Asset } from '@/lib/assets'
import { Rail, Transfer } from '@/types/transactions'
import { FlowName, StepName } from './steps.types'

const state = vi.hoisted(() => ({
  closeModal: vi.fn(async () => {}),
  create: vi.fn(async () => ({
    style: { setProperty: vi.fn() },
    present: vi.fn(async () => {}),
    dismiss: vi.fn(async () => {}),
  })),
  primeTransferFee: vi.fn(() => new Promise(() => {})),
  polygonSendPayment: vi.fn(),
  polygonSendSwapPayment: vi.fn(),
  isUsdtMaintenanceActive: false,
  isNimiqAsset: false,
  activeAsset: 'NIM',
  trackFeatureOpened: vi.fn(),
  trackWalletCreated: vi.fn(),
  trackWalletImported: vi.fn(),
  routerReplace: vi.fn(async () => {}),
  decrypt: vi.fn(async () => undefined),
  changePin: vi.fn(async (): Promise<string | undefined> => undefined),
  isBiometricEnabled: { value: false },
  allowAnyPhoneUnlock: { value: false },
  setPinToSecureStorage: vi.fn(async (): Promise<{ success: boolean, error?: string }> => ({ success: true })),
  decrypted: { value: true },
  phoneNumberVerified: false,
  showModal: vi.fn(async () => {}),
  clearPinInputTs: vi.fn(),
  updatePinInputTs: vi.fn(),
  setEntropy: vi.fn(async () => {}),
  sendTx: vi.fn(),
  setToast: vi.fn(),
  trackPaymentCompleted: vi.fn(),
  reportCriticalError: vi.fn(),
  payWithPoints: vi.fn(),
  getOrderById: vi.fn(),
}))

vi.mock('@ionic/vue', () => ({
  modalController: {
    create: state.create,
  },
}))

vi.mock('@/components/Flow.vue', () => ({
  default: defineComponent({
    template: '<div />',
  }),
}))

vi.mock('@/composables/useLogger', () => ({
  useLogger: () => ({
    log: vi.fn(),
    error: vi.fn(),
  }),
}))

vi.mock('@/composables/useModal', () => ({
  useModal: () => ({
    closeModal: state.closeModal,
    showModal: state.showModal,
  }),
  Modal: {},
}))

vi.mock('@/composables/useStringParser', () => ({
  QRDataFormat: {
    PaymentRequest: 'payment-request',
  },
}))

vi.mock('@/composables/useDecrypt', () => ({
  useDecrypt: () => ({
    decrypt: state.decrypt,
    changePin: state.changePin,
    decrypted: state.decrypted,
    clearPinInputTs: state.clearPinInputTs,
  }),
}))

vi.mock('@/composables/useBiometric', () => ({
  useBiometric: () => ({
    isBiometricEnabled: state.isBiometricEnabled,
    allowAnyPhoneUnlock: state.allowAnyPhoneUnlock,
    setPinToSecureStorage: state.setPinToSecureStorage,
  }),
}))

vi.mock('@/stores/app', () => ({
  useApp: () => ({
    isNimiqAsset: state.isNimiqAsset,
    activeAsset: state.activeAsset,
    phoneNumberVerified: state.phoneNumberVerified,
    clearPinInputTs: state.clearPinInputTs,
    updatePinInputTs: state.updatePinInputTs,
    setEntropy: state.setEntropy,
    entropy: '',
  }),
}))

vi.mock('@/stores/polygon-usdt', () => ({
  usePolygonUsdt: () => ({
    primeTransferFee: state.primeTransferFee,
    sendPayment: state.polygonSendPayment,
    sendSwapPayment: state.polygonSendSwapPayment,
  }),
}))

vi.mock('@/stores/feature-flags', () => ({
  useFeatureFlags: () => ({
    isUsdtMaintenanceActive: state.isUsdtMaintenanceActive,
    usdtMaintenanceNotice: 'USDT maintenance notice',
  }),
}))

vi.mock('@/stores/transactions', () => ({
  useTransactions: () => ({ sendTx: state.sendTx }),
}))

vi.mock('@/composables/useToast', () => ({
  useToast: () => ({ setToast: state.setToast }),
}))

vi.mock('@/lib/analytics', () => ({
  buildPaymentAnalyticsProps: vi.fn(() => ({})),
  finishPaymentAnalytics: vi.fn(analyticsState => analyticsState),
  trackPaymentCancelled: vi.fn(),
  trackPaymentCompleted: state.trackPaymentCompleted,
  trackPaymentFailed: vi.fn(),
  trackPaymentUnknown: vi.fn(),
  trackFeatureOpened: state.trackFeatureOpened,
  trackWalletCreated: state.trackWalletCreated,
  trackWalletImported: state.trackWalletImported,
  reportCriticalError: state.reportCriticalError,
}))

vi.mock('@/stores/points', () => ({
  usePoints: () => ({ payWithPoints: state.payWithPoints }),
}))

vi.mock('@vueuse/core', async importOriginal => ({
  ...await importOriginal<typeof import('@vueuse/core')>(),
  useWebSocket: () => ({ data: ref(), send: vi.fn() }),
}))

vi.mock('@/composables/useApi', async importOriginal => ({
  ...await importOriginal<typeof import('@/composables/useApi')>(),
  useCplApi: () => ({ getOrderById: state.getOrderById }),
}))

vi.mock('@/router', () => ({
  default: {
    replace: state.routerReplace,
  },
}))

vi.mock('./steps', () => {
  const step = {
    step: StepName.QRCodeScanner,
    main: defineComponent({
      template: '<div />',
    }),
  }

  return {
    recoveryWordsStep: vi.fn(async () => step),
    qrCodeScannerStep: vi.fn(async () => step),
    paymentRequestManualInputStep: vi.fn(async () => step),
    paymentPreviewStep: vi.fn(async () => step),
    pinCodeChange: vi.fn(async () => step),
    pinCodeStep: vi.fn(async () => step),
    pinCodeConfirmStep: vi.fn(async () => step),
    enableBiometricStep: vi.fn(async () => step),
    getNotifiedStep: vi.fn(async () => step),
    promoCodeStep: vi.fn(async () => step),
    phoneNumberStep: vi.fn(async () => step),
    phoneNumberConfirmStep: vi.fn(async () => step),
    bluecodeNotAvailableStep: vi.fn(async () => step),
    paymentAmountInputStep: vi.fn(async () => step),
    nimWithdrawalAmountSelectionStep: vi.fn(async () => step),
    nimWithdrawalConfirmStep: vi.fn(async () => step),
  }
})

interface CapturedFlow {
  onDone: (result: Record<string, unknown>, context: { err: ReturnType<typeof vi.fn>, setToast: ReturnType<typeof vi.fn> }) => Promise<void> | void
}

function getLastCreatedFlow(): CapturedFlow {
  const lastCall = (state.create.mock.calls as unknown[][]).at(-1)
  const config = lastCall?.[0] as { component: () => { props?: { flow?: CapturedFlow } } | undefined } | undefined
  const flow = config?.component()?.props?.flow

  if (!flow) {
    throw new Error('No flow captured')
  }

  return flow
}

describe('initializeFlow analytics and setup hooks', () => {
  beforeEach(() => {
    vi.resetModules()
    state.closeModal.mockClear()
    state.create.mockClear()
    state.primeTransferFee.mockClear()
    state.isNimiqAsset = false
    state.isUsdtMaintenanceActive = false
    state.activeAsset = 'NIM'
    state.trackFeatureOpened.mockClear()
    state.trackWalletCreated.mockClear()
    state.trackWalletImported.mockClear()
    state.routerReplace.mockClear()
    state.decrypt.mockClear()
    state.decrypted.value = true
    state.phoneNumberVerified = false
    state.showModal.mockClear()
    state.sendTx.mockReset()
    state.sendTx.mockResolvedValue({ outcome: 'submitted', tx: { hash: 'payment-hash' }, serialized: 'serialized-payment' })
    state.polygonSendPayment.mockReset()
    state.polygonSendPayment.mockResolvedValue({ outcome: 'submitted', data: { tx: { hash: 'polygon-payment' }, serialized: 'polygon-payment' } })
    state.setToast.mockClear()
    state.trackPaymentCompleted.mockClear()
    state.reportCriticalError.mockClear()
    state.payWithPoints.mockReset()
    state.payWithPoints.mockResolvedValue({ data: {}, error: undefined })
    state.getOrderById.mockReset()
  })

  it('warms the Polygon transfer fee snapshot without blocking payment flow initialization for USDT', async () => {
    const { initializeFlow } = await import('./index')

    await expect(initializeFlow(FlowName.Payment)).resolves.toBeTruthy()

    expect(state.closeModal).toHaveBeenCalledTimes(1)
    expect(state.primeTransferFee).toHaveBeenCalledTimes(1)
    expect(state.create).toHaveBeenCalledTimes(1)
  })

  it('tracks feature_opened for mapped flows when an analytics source is provided', async () => {
    const { initializeFlow } = await import('./index')

    await initializeFlow(FlowName.Payment, { analyticsSource: 'footer_pay_button' })

    expect(state.trackFeatureOpened).toHaveBeenCalledWith({
      featureName: 'pay',
      source: 'footer_pay_button',
      channel: 'flow',
      activeAsset: 'NIM',
    })
  })

  it('does not track feature_opened for unmapped flows', async () => {
    const { initializeFlow } = await import('./index')

    await initializeFlow(FlowName.Login, { analyticsSource: 'setup_entry' })

    expect(state.trackFeatureOpened).not.toHaveBeenCalled()
  })

  it('tracks wallet_created after successful setup completion', async () => {
    const { initializeFlow } = await import('./index')

    await initializeFlow(FlowName.Setup)
    const flow = getLastCreatedFlow()

    await flow.onDone({ [StepName.PinCode]: '1234' }, { err: vi.fn(), setToast: vi.fn() })

    expect(state.routerReplace).toHaveBeenCalledWith('/app')
    expect(state.trackWalletCreated).toHaveBeenCalledWith({
      entryMethod: 'create',
      hasReferralCode: false,
    })
  })

  it('tracks wallet_created for promo-code setup completion', async () => {
    const { initializeFlow } = await import('./index')

    await initializeFlow(FlowName.SetupWithPromoCode)
    const flow = getLastCreatedFlow()

    await flow.onDone({ [StepName.PinCode]: '1234' }, { err: vi.fn(), setToast: vi.fn() })

    expect(state.trackWalletCreated).toHaveBeenCalledWith({
      entryMethod: 'create_with_promo_code',
      hasReferralCode: true,
    })
  })

  it('tracks wallet_imported after successful login completion', async () => {
    const { initializeFlow } = await import('./index')

    await initializeFlow(FlowName.Login)
    const flow = getLastCreatedFlow()

    await flow.onDone({ [StepName.PinCode]: '1234' }, { err: vi.fn(), setToast: vi.fn() })

    expect(state.routerReplace).toHaveBeenCalledWith('/app')
    expect(state.trackWalletImported).toHaveBeenCalled()
    expect(state.routerReplace.mock.invocationCallOrder[0]).toBeLessThan(state.trackWalletImported.mock.invocationCallOrder[0])
  })

  it.each([FlowName.Setup, FlowName.SetupWithPromoCode, FlowName.Login])('completes %s after the biometric step wiped the PIN', async (flowName) => {
    const { initializeFlow } = await import('./index')

    await initializeFlow(flowName)
    const flow = getLastCreatedFlow()
    const err = vi.fn()

    await flow.onDone({ [StepName.PinCode]: '' }, { err, setToast: vi.fn() })

    expect(err).not.toHaveBeenCalled()
    expect(state.decrypt).not.toHaveBeenCalled()
    expect(state.routerReplace).toHaveBeenCalledWith('/app')
  })

  it.each([FlowName.Setup, FlowName.Login])('fails %s completion when the db was never unlocked', async (flowName) => {
    state.decrypted.value = false
    const { initializeFlow } = await import('./index')

    await initializeFlow(flowName)
    const flow = getLastCreatedFlow()
    const err = vi.fn()

    await flow.onDone({ [StepName.PinCode]: '1234' }, { err, setToast: vi.fn() })

    expect(err).toHaveBeenCalledWith('Something went wrong decrypting the database')
    expect(state.routerReplace).not.toHaveBeenCalled()
  })

  describe('change PIN', () => {
    const pins = { [StepName.PinCodeChange]: '1111', [StepName.PinCode]: '2222', [StepName.PinCodeConfirm]: '2222' }

    beforeEach(() => {
      state.changePin.mockClear()
      state.isBiometricEnabled.value = true
      state.allowAnyPhoneUnlock.value = true
      state.setPinToSecureStorage.mockReset()
      state.setPinToSecureStorage.mockResolvedValue({ success: true })
    })

    it('stores the new PIN for biometric unlock without a biometric prompt', async () => {
      const { initializeFlow } = await import('./index')
      await initializeFlow(FlowName.ChangePin)
      const err = vi.fn()

      await getLastCreatedFlow().onDone(pins, { err, setToast: vi.fn() })

      expect(err).not.toHaveBeenCalled()
      expect(state.changePin).toHaveBeenCalledWith('2222', '1111')
      expect(state.setPinToSecureStorage).toHaveBeenCalledWith('2222', true, { skipAuth: true })
      expect(state.isBiometricEnabled.value).toBe(true)
      expect(state.setToast).toHaveBeenCalledWith({ message: 'PIN change successful' })
    })

    it('turns biometric unlock off when the new PIN cannot be stored', async () => {
      state.setPinToSecureStorage.mockResolvedValue({ success: false, error: 'Error using SecureStorage' })
      const { initializeFlow } = await import('./index')
      await initializeFlow(FlowName.ChangePin)
      const err = vi.fn()

      await getLastCreatedFlow().onDone(pins, { err, setToast: vi.fn() })

      expect(err).not.toHaveBeenCalled()
      expect(state.isBiometricEnabled.value).toBe(false)
      expect(state.allowAnyPhoneUnlock.value).toBe(false)
      expect(state.setToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }))
      expect(state.setToast).not.toHaveBeenCalledWith({ message: 'PIN change successful' })
    })
  })

  it('reports the payment state readably when the scanned request has no data', async () => {
    const { initializeFlow } = await import('./index')
    await initializeFlow(FlowName.Payment)
    const flow = getLastCreatedFlow()

    await expect(flow.onDone({
      [StepName.QRCodeScanner]: {},
      [StepName.PaymentPreview]: { payWithPuntos: false },
    }, { err: vi.fn(), setToast: vi.fn() })).rejects.toThrow('Unexpected payment method. Expected one of {"payWithPuntos":false}')
  })

  it('pays a scanned CryptoPaymentLink request with Points', async () => {
    state.isNimiqAsset = true
    state.getOrderById.mockResolvedValue({ data: { status: 'pending' }, error: undefined })
    const { initializeFlow } = await import('./index')
    await initializeFlow(FlowName.Payment)
    const flow = getLastCreatedFlow()
    const err = vi.fn()
    const request = {
      transfer: Transfer.UserPaymentToMerchant,
      recipient: 'NQ22 MERCHANT',
      amount: 10,
      rail: Rail.CryptoPaymentLink,
      paymentRef: 'cpl-ref',
    }

    await flow.onDone({
      [StepName.QRCodeScanner]: request,
      [StepName.PaymentPreview]: { payWithPuntos: true },
    }, { err, setToast: vi.fn() })

    expect(state.reportCriticalError).not.toHaveBeenCalled()
    expect(state.payWithPoints).toHaveBeenCalledWith(request)
    expect(state.sendTx).not.toHaveBeenCalled()
    expect(err).not.toHaveBeenCalled()
    expect(state.trackPaymentCompleted).toHaveBeenCalledTimes(1)
  })

  describe('cryptoPaymentLink order recheck at Pay', () => {
    const cplRequest = {
      transfer: Transfer.UserPaymentToMerchant,
      recipient: 'NQ22 MERCHANT',
      amount: 10,
      rail: Rail.CryptoPaymentLink,
      paymentRef: 'cpl-ref',
    }

    async function payCplOrder(payWithPuntos: boolean) {
      state.isNimiqAsset = true
      const { initializeFlow } = await import('./index')
      await initializeFlow(FlowName.Payment)
      const err = vi.fn()
      await getLastCreatedFlow().onDone({
        [StepName.QRCodeScanner]: cplRequest,
        [StepName.PaymentPreview]: { payWithPuntos },
      }, { err, setToast: vi.fn() })
      return err
    }

    it.each([
      ['NIM', false],
      ['Points', true],
    ])('does not pay with %s when the order was paid after scanning', async (_, payWithPuntos) => {
      state.getOrderById.mockResolvedValue({ data: { status: 'confirmed' }, error: undefined })

      const err = await payCplOrder(payWithPuntos)

      expect(state.getOrderById).toHaveBeenCalledWith({ id: 'cpl-ref' })
      expect(err).toHaveBeenCalledWith('This order is already paid.')
      expect(state.sendTx).not.toHaveBeenCalled()
      expect(state.payWithPoints).not.toHaveBeenCalled()
      expect(state.trackPaymentCompleted).not.toHaveBeenCalled()
    })

    it('does not pay when the order cannot be fetched at Pay', async () => {
      state.getOrderById.mockResolvedValue({ data: undefined, error: { error: { code: 500, message: 'down', status: 'UNAVAILABLE' } } })

      const err = await payCplOrder(false)

      expect(err).toHaveBeenCalledWith('Invalid CPLink. Could not fetch payment details.')
      expect(state.sendTx).not.toHaveBeenCalled()
    })

    it('does not pay when the order lookup never answers', async () => {
      state.getOrderById.mockReturnValue(new Promise(() => {}))
      state.isNimiqAsset = true
      const { initializeFlow } = await import('./index')
      await initializeFlow(FlowName.Payment)
      await Promise.all([import('@/lib/utils'), import('@/composables/useApi')])
      vi.useFakeTimers()
      try {
        const err = vi.fn()
        const done = getLastCreatedFlow().onDone({
          [StepName.QRCodeScanner]: cplRequest,
          [StepName.PaymentPreview]: { payWithPuntos: false },
        }, { err, setToast: vi.fn() })
        await vi.advanceTimersByTimeAsync(15_000)
        await done

        expect(err).toHaveBeenCalledWith('Invalid CPLink. Could not fetch payment details.')
        expect(state.sendTx).not.toHaveBeenCalled()
      }
      finally {
        vi.useRealTimers()
      }
    })

    it('pays a CPL order that is still pending at Pay', async () => {
      state.getOrderById.mockResolvedValue({ data: { status: 'pending' }, error: undefined })

      const err = await payCplOrder(false)

      expect(err).not.toHaveBeenCalled()
      expect(state.sendTx).toHaveBeenCalledTimes(1)
      expect(state.sendTx).toHaveBeenCalledWith(expect.objectContaining({ paymentRef: 'cpl-ref' }))
    })
  })

  it('does not complete or fail an uncertain NIM payment', async () => {
    state.isNimiqAsset = true
    state.sendTx.mockResolvedValue({
      outcome: 'unknown',
      stagedTx: { hash: 'staged-payment' },
      stagedHash: 'staged-payment',
      error: 'response lost',
    })
    const { initializeFlow } = await import('./index')
    await initializeFlow(FlowName.Payment)
    const flow = getLastCreatedFlow()

    await flow.onDone({
      [StepName.QRCodeScanner]: {
        transfer: Transfer.UserPaymentToMerchant,
        recipient: 'NQ22 MERCHANT',
        amount: 10,
      },
      [StepName.PaymentPreview]: {
        payWithPuntos: false,
        paymentAnalytics: { startedAt: 1, status: 'started' },
      },
    }, { err: vi.fn(), setToast: vi.fn() })

    expect(state.trackPaymentCompleted).not.toHaveBeenCalled()
    expect(state.setToast).toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringContaining('Do not retry'),
    }))
    expect(state.sendTx).toHaveBeenCalledTimes(1)
  })

  it('does not report an uncertain withdrawal as failed or successful', async () => {
    state.isNimiqAsset = true
    state.sendTx.mockResolvedValue({
      outcome: 'unknown',
      stagedTx: { hash: 'staged-withdrawal' },
      stagedHash: 'staged-withdrawal',
      error: 'response lost',
    })
    const { initializeFlow } = await import('./index')
    await initializeFlow(FlowName.NimWithdraw)
    const flow = getLastCreatedFlow()
    const err = vi.fn()
    const setToast = vi.fn()

    await flow.onDone({
      [StepName.NimWithdrawalAmountSelectionStep]: {
        amount: 10,
        recipient: 'NQ22 RECIPIENT',
      },
    }, { err, setToast })

    expect(err).not.toHaveBeenCalled()
    expect(setToast).toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringContaining('Do not retry'),
    }))
    expect(setToast).not.toHaveBeenCalledWith(expect.objectContaining({ message: 'Withdrawal successful' }))
  })

  it('does not complete or fail an uncertain Polygon payment', async () => {
    state.activeAsset = Asset.USDT
    state.polygonSendPayment.mockResolvedValue({
      outcome: 'unknown',
      error: 'The transaction may have been sent and is still pending. Do not retry.',
    })
    const { initializeFlow } = await import('./index')
    await initializeFlow(FlowName.Payment)
    const flow = getLastCreatedFlow()
    const err = vi.fn()

    await flow.onDone({
      [StepName.QRCodeScanner]: {
        asset: Asset.USDT,
        transfer: Transfer.UserPaymentToMerchant,
        recipient: '0x00000000000000000000000000000000000000AA',
        amount: 1_000_000,
        merchantName: 'Coffee Shop',
      },
      [StepName.PaymentPreview]: {
        payWithPuntos: false,
        paymentAnalytics: { startedAt: 1, status: 'started' },
      },
    }, { err, setToast: vi.fn() })

    expect(err).not.toHaveBeenCalled()
    expect(state.setToast).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('Do not retry') }))
    expect(state.trackPaymentCompleted).not.toHaveBeenCalled()
  })

  it('limits the signed Polygon fee of a USDT Lightning swap to the approved allowance', async () => {
    state.activeAsset = Asset.USDT
    state.polygonSendSwapPayment.mockResolvedValue({ data: {}, error: undefined })
    const { initializeFlow } = await import('./index')
    await initializeFlow(FlowName.Payment)
    const flow = getLastCreatedFlow()
    const err = vi.fn()

    await flow.onDone({
      [StepName.QRCodeScanner]: {
        asset: Asset.USDT,
        transfer: Transfer.UserPaymentToAtomicSwap,
        recipient: 'lnbc1atomicswapinvoice',
        amount: 1_000_000,
        paymentRef: 'swap-ref',
        merchantName: 'Coffee Shop',
      },
      [StepName.PaymentPreview]: {
        payWithPuntos: false,
        paymentAnalytics: { startedAt: 1, status: 'started' },
        usdtFeeAllowance: 4_000_000,
      },
    }, { err, setToast: vi.fn() })

    expect(err).not.toHaveBeenCalled()
    expect(state.polygonSendSwapPayment).toHaveBeenCalledWith(
      expect.objectContaining({ paymentRef: 'swap-ref' }),
      expect.anything(),
      expect.objectContaining({ maxFee: 4_000_000 }),
    )
  })

  describe('lightning settlement wait', () => {
    const settlementPendingToast = { message: 'Payment sent. Waiting for Lightning confirmation; it will be refunded automatically if it fails.' }
    const successToast = { message: 'Payment successful' }
    const nimSwapState = {
      [StepName.QRCodeScanner]: {
        transfer: Transfer.UserPaymentToAtomicSwap,
        recipient: 'lnbc1atomicswapinvoice',
        amount: 10,
        paymentRef: 'swap-ref',
      },
      [StepName.PaymentPreview]: {
        payWithPuntos: false,
        paymentAnalytics: { startedAt: 1, status: 'started' },
      },
    }
    const usdtSwapState = {
      [StepName.QRCodeScanner]: {
        asset: Asset.USDT,
        transfer: Transfer.UserPaymentToAtomicSwap,
        recipient: 'lnbc1atomicswapinvoice',
        amount: 1_000_000,
        paymentRef: 'swap-ref',
      },
      [StepName.PaymentPreview]: {
        payWithPuntos: false,
        paymentAnalytics: { startedAt: 1, status: 'started' },
        usdtFeeAllowance: 4_000_000,
      },
    }

    async function finishPayment(flowState: Record<string, unknown>) {
      vi.useFakeTimers()
      try {
        const { initializeFlow } = await import('./index')
        await initializeFlow(FlowName.Payment)
        const err = vi.fn()
        const done = getLastCreatedFlow().onDone(flowState, { err, setToast: vi.fn() })
        await vi.advanceTimersByTimeAsync(60_000)
        await done
        await vi.advanceTimersByTimeAsync(1_000)
        return err
      }
      finally {
        vi.useRealTimers()
      }
    }

    it('reports a NIM Lightning payment as successful when it settles in time', async () => {
      state.isNimiqAsset = true
      state.sendTx.mockResolvedValue({ outcome: 'submitted', tx: { hash: 'swap-hash' }, serialized: 'swap', swapSettlement: Promise.resolve(true) })

      const err = await finishPayment(nimSwapState)

      expect(err).not.toHaveBeenCalled()
      expect(state.trackPaymentCompleted).toHaveBeenCalledOnce()
      expect(state.setToast).toHaveBeenCalledWith(successToast)
    })

    it.each([
      ['still pending after the wait', new Promise<boolean>(() => {})],
      ['failed', Promise.resolve(false)],
    ])('closes a NIM Lightning payment as pending when settlement is %s', async (_, swapSettlement) => {
      state.isNimiqAsset = true
      state.sendTx.mockResolvedValue({ outcome: 'submitted', tx: { hash: 'swap-hash' }, serialized: 'swap', swapSettlement })

      const err = await finishPayment(nimSwapState)

      expect(err).not.toHaveBeenCalled()
      expect(state.trackPaymentCompleted).not.toHaveBeenCalled()
      expect(state.setToast).toHaveBeenCalledWith(settlementPendingToast)
      expect(state.setToast).not.toHaveBeenCalledWith(successToast)
    })

    it('closes a funded USDT Lightning payment as pending when settlement outlasts the wait', async () => {
      state.activeAsset = Asset.USDT
      state.polygonSendSwapPayment.mockImplementationOnce(async (_request, _title, options) => {
        await options.onSubmitted('0xfunding')
        return new Promise(() => {})
      })

      const err = await finishPayment(usdtSwapState)

      expect(err).not.toHaveBeenCalled()
      expect(state.trackPaymentCompleted).not.toHaveBeenCalled()
      expect(state.setToast).toHaveBeenCalledWith(settlementPendingToast)
      expect(state.setToast).not.toHaveBeenCalledWith(successToast)
    })

    it('closes a USDT Lightning payment as pending when settlement fails with funds in the HTLC', async () => {
      state.activeAsset = Asset.USDT
      state.polygonSendSwapPayment.mockResolvedValueOnce({ data: undefined, error: 'Swap timed out waiting for Lightning payment confirmation', rejected: false })

      const err = await finishPayment(usdtSwapState)

      expect(err).not.toHaveBeenCalled()
      expect(state.trackPaymentCompleted).not.toHaveBeenCalled()
      expect(state.setToast).toHaveBeenCalledWith(settlementPendingToast)
      expect(state.setToast).not.toHaveBeenCalledWith(successToast)
    })

    it('fails a USDT Lightning payment that was rejected before funding', async () => {
      state.activeAsset = Asset.USDT
      state.polygonSendSwapPayment.mockResolvedValueOnce({ data: undefined, error: 'Invalid swap hash', rejected: true })

      const err = await finishPayment(usdtSwapState)

      expect(err).toHaveBeenCalledWith('Invalid swap hash')
      expect(state.setToast).not.toHaveBeenCalled()
    })
  })

  it('blocks a USDT payment when maintenance begins during the flow', async () => {
    state.activeAsset = Asset.USDT
    const { initializeFlow } = await import('./index')
    await initializeFlow(FlowName.Payment)
    const flow = getLastCreatedFlow()
    state.isUsdtMaintenanceActive = true
    const err = vi.fn()

    await flow.onDone({
      [StepName.QRCodeScanner]: {
        asset: Asset.USDT,
        transfer: Transfer.UserPaymentToMerchant,
        recipient: '0x00000000000000000000000000000000000000AA',
        amount: 1_000_000,
        merchantName: 'Coffee Shop',
      },
      [StepName.PaymentPreview]: { payWithPuntos: false },
    }, { err, setToast: vi.fn() })

    expect(err).toHaveBeenCalledWith('USDT maintenance notice')
    expect(state.polygonSendPayment).not.toHaveBeenCalled()
  })

  it('signs the Polygon withdrawal with the quote confirmed on the confirm step', async () => {
    const { initializeFlow } = await import('./index')
    await initializeFlow(FlowName.NimWithdraw)
    const flow = getLastCreatedFlow()
    const staleQuote = { fee: 10_000 }
    const confirmedQuote = { fee: 50_000 }

    await flow.onDone({
      [StepName.NimWithdrawalAmountSelectionStep]: {
        amount: 10,
        recipient: '0x00000000000000000000000000000000000000AA',
        polygonQuote: staleQuote,
      },
      [StepName.NimWithdrawalConfirmStep]: { polygonQuote: confirmedQuote },
    }, { err: vi.fn(), setToast: vi.fn() })

    expect(state.polygonSendPayment).toHaveBeenCalledWith(expect.anything(), 'Withdrawal', { quote: confirmedQuote })
  })

  it('does not report an uncertain Polygon withdrawal as failed or successful', async () => {
    state.polygonSendPayment.mockResolvedValue({
      outcome: 'unknown',
      error: 'The transaction may have been sent and is still pending. Do not retry.',
    })
    const { initializeFlow } = await import('./index')
    await initializeFlow(FlowName.NimWithdraw)
    const flow = getLastCreatedFlow()
    const err = vi.fn()
    const setToast = vi.fn()

    await flow.onDone({
      [StepName.NimWithdrawalAmountSelectionStep]: {
        amount: 10,
        recipient: '0x00000000000000000000000000000000000000AA',
      },
    }, { err, setToast })

    expect(err).not.toHaveBeenCalled()
    expect(setToast).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('Do not retry') }))
    expect(setToast).not.toHaveBeenCalledWith(expect.objectContaining({ message: 'Withdrawal successful' }))
  })
})

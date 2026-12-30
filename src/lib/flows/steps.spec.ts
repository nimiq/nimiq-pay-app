import type { PaymentRequestData, State, StepCallbacks } from './steps.types'
import { describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import { QRDataFormat } from '@/composables/useStringParser'
import { useApp } from '@/stores/app'
import { paymentPreviewStep, paymentRequestManualInputStep, pinCodeConfirmStep, qrCodeScannerStep } from './steps'
import { FlowName, StepName } from './steps.types'

vi.mock('@/stores/app', () => ({
  useApp: vi.fn(),
}))

const allowAnyPhoneUnlock = ref(false)
const isBiometricEnabled = ref(false)

vi.mock('@/composables/useBiometric', () => ({
  useBiometric: () => ({ allowAnyPhoneUnlock, isBiometricEnabled, isBiometricSupported: computed(() => allowAnyPhoneUnlock.value) }),
}))

const biometricEnabledAtDecrypt: boolean[] = []

vi.mock('@/composables/useDecrypt', () => ({
  useDecrypt: () => ({
    decrypt: async () => {
      biometricEnabledAtDecrypt.push(isBiometricEnabled.value)
    },
    decrypted: ref(true),
  }),
}))

vi.mock('@/composables/useDevice', () => ({
  useDevice: () => ({ isWeb: true, isIOS: false, isAndroid: true }),
}))

const trackPaymentLinkRejected = vi.hoisted(() => vi.fn())

vi.mock('@/lib/analytics', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/analytics')>(),
  trackPaymentLinkRejected,
}))

vi.mock('@/composables/useStringParser', () => ({
  QRDataFormat: {
    NimiqAddress: 'nimiqAddress',
    AssetAddress: 'assetAddress',
    PaymentRequest: 'paymentRequest',
    NimCashlink: 'nimCashlink',
  },
  useStringParser: () => ({
    getPaymentRequestData: async () => ({ data: undefined, error: 'The payment message is too long.', reason: 'message_too_long' }),
  }),
}))

describe('qrCodeScannerStep', () => {
  it('finalizes the top-up flow after scanning a Cashlink', async () => {
    const callbacks = {
      navigateTo: vi.fn(),
      next: vi.fn(),
      prev: vi.fn(),
      err: vi.fn(),
      finalizeFlow: vi.fn(async () => {}),
    } satisfies StepCallbacks
    const step = await qrCodeScannerStep({
      flowName: FlowName.NimTopUp,
      props: { expect: QRDataFormat.NimCashlink },
    })

    await step.beforeNext?.({} as State, callbacks)

    expect(callbacks.finalizeFlow).toHaveBeenCalledOnce()
    expect(callbacks.navigateTo).not.toHaveBeenCalled()
    expect(callbacks.next).not.toHaveBeenCalled()
    expect(callbacks.prev).not.toHaveBeenCalled()
  })

  it('shows the parse error of a payment link it cannot open', async () => {
    const callbacks = {
      navigateTo: vi.fn(),
      next: vi.fn(),
      prev: vi.fn(),
      err: vi.fn(),
      finalizeFlow: vi.fn(async () => {}),
    } satisfies StepCallbacks
    const step = await qrCodeScannerStep({
      flowName: FlowName.Payment,
      props: { expect: QRDataFormat.PaymentRequest },
    })

    await step.beforeRender?.({ qrCodeScanner: 'nimiq:NQ377C3VVMN8FRPNFXS9PLAGJMRE8SC6KUSQ?message=too-long' } as State, callbacks)

    expect(callbacks.err).toHaveBeenCalledWith('The payment message is too long.')
    expect(callbacks.navigateTo).not.toHaveBeenCalled()
  })

  it.each([
    ['reports the reason of a rejected deep link', true, [['message_too_long']]],
    ['does not report a rejected request that is not a deep link', undefined, []],
  ])('%s', async (_, startedFromDeepLink, expectedCalls) => {
    trackPaymentLinkRejected.mockClear()
    const callbacks = {
      navigateTo: vi.fn(),
      next: vi.fn(),
      prev: vi.fn(),
      err: vi.fn(),
      finalizeFlow: vi.fn(async () => {}),
    } satisfies StepCallbacks
    const step = await qrCodeScannerStep({
      flowName: FlowName.Payment,
      props: { expect: QRDataFormat.PaymentRequest },
    })

    await step.beforeRender?.({ qrCodeScanner: 'nimiq:NQ377C3VVMN8FRPNFXS9PLAGJMRE8SC6KUSQ?message=too-long', startedFromDeepLink } as State, callbacks)

    expect(callbacks.err).toHaveBeenCalledOnce()
    expect(trackPaymentLinkRejected.mock.calls).toEqual(expectedCalls)
  })

  it('leaves an address scanned earlier in the address flow alone', async () => {
    const callbacks = {
      navigateTo: vi.fn(),
      next: vi.fn(),
      prev: vi.fn(),
      err: vi.fn(),
      finalizeFlow: vi.fn(async () => {}),
    } satisfies StepCallbacks
    const step = await qrCodeScannerStep({
      flowName: FlowName.AddressSelection,
      props: { expect: QRDataFormat.AssetAddress },
    })

    await step.beforeRender?.({ qrCodeScanner: 'NQ377C3VVMN8FRPNFXS9PLAGJMRE8SC6KUSQ' } as State, callbacks)

    expect(callbacks.err).not.toHaveBeenCalled()
    expect(callbacks.navigateTo).not.toHaveBeenCalled()
  })

  it('leaves a payment picked while the link was loading alone', async () => {
    const callbacks = {
      navigateTo: vi.fn(),
      next: vi.fn(),
      prev: vi.fn(),
      err: vi.fn(),
      finalizeFlow: vi.fn(async () => {}),
    } satisfies StepCallbacks
    const step = await qrCodeScannerStep({
      flowName: FlowName.Payment,
      props: { expect: QRDataFormat.PaymentRequest },
    })
    const state = { qrCodeScanner: 'https://pay.example/slow-link' } as State
    const scannedPayment = { recipient: 'NQ377C3VVMN8FRPNFXS9PLAGJMRE8SC6KUSQ', amount: 5 } as PaymentRequestData

    const linkLoaded = step.beforeRender?.(state, callbacks)
    state[StepName.QRCodeScanner] = scannedPayment
    await linkLoaded

    expect(callbacks.err).not.toHaveBeenCalled()
    expect(callbacks.navigateTo).not.toHaveBeenCalled()
    expect(state[StepName.QRCodeScanner]).toBe(scannedPayment)
  })
})

describe('paymentRequestManualInputStep', () => {
  it('sends a fixed-amount request to the preview, not the amount input', async () => {
    const callbacks = {
      navigateTo: vi.fn(),
      next: vi.fn(),
      prev: vi.fn(),
      err: vi.fn(),
      finalizeFlow: vi.fn(async () => {}),
    } satisfies StepCallbacks
    const step = await paymentRequestManualInputStep({ flowName: FlowName.Payment })
    const state = { paymentRequestManualInput: { amount: 100_000 } } as State

    await step.beforeNext?.(state, callbacks)

    expect(callbacks.navigateTo).toHaveBeenCalledExactlyOnceWith({ step: StepName.PaymentPreview })
    expect(callbacks.next).not.toHaveBeenCalled()
    expect(state.qrCodeScanner).toBe(state.paymentRequestManualInput)
  })
})

describe('paymentPreviewStep', () => {
  async function confirmInsidePinWindow(state: Partial<State>) {
    vi.mocked(useApp).mockReturnValue({ shouldAskPin: () => false } as unknown as ReturnType<typeof useApp>)
    const callbacks = {
      navigateTo: vi.fn(),
      next: vi.fn(),
      prev: vi.fn(),
      err: vi.fn(),
      finalizeFlow: vi.fn(async () => {}),
    } satisfies StepCallbacks
    const step = await paymentPreviewStep({ flowName: FlowName.Payment })
    await step.beforeNext?.(state as State, callbacks)
    return callbacks
  }

  it('asks for the PIN on a deep link payment even right after a PIN entry', async () => {
    const callbacks = await confirmInsidePinWindow({ qrCodeScanner: { amount: 100_000 } as PaymentRequestData, startedFromDeepLink: true })

    expect(callbacks.navigateTo).toHaveBeenCalledExactlyOnceWith({ step: StepName.PinCode })
    expect(callbacks.finalizeFlow).not.toHaveBeenCalled()
  })

  it('sends a scanned payment without PIN inside the PIN window', async () => {
    const callbacks = await confirmInsidePinWindow({ qrCodeScanner: { amount: 100_000 } as PaymentRequestData })

    expect(callbacks.finalizeFlow).toHaveBeenCalledOnce()
    expect(callbacks.navigateTo).not.toHaveBeenCalled()
  })
})

describe('pinCodeConfirmStep', () => {
  it('does not carry any phone unlock over to a new wallet', async () => {
    allowAnyPhoneUnlock.value = true
    const callbacks = {
      navigateTo: vi.fn(),
      next: vi.fn(),
      prev: vi.fn(),
      err: vi.fn(),
      finalizeFlow: vi.fn(async () => {}),
    } satisfies StepCallbacks
    const step = await pinCodeConfirmStep({ flowName: FlowName.Setup })

    await step.beforeNext?.({ pinCode: '1234', pinCodeConfirm: '1234' } as State, callbacks)

    expect(allowAnyPhoneUnlock.value).toBe(false)
    expect(callbacks.next).not.toHaveBeenCalled()
    expect(callbacks.navigateTo).toHaveBeenCalledExactlyOnceWith({ skipAheadBy: 2 })
  })

  it.each([
    [FlowName.Login, false],
    [FlowName.Setup, false],
    [FlowName.ChangePin, true],
  ])('in %s leaves biometric unlock enabled: %s', async (flowName, stillEnabled) => {
    isBiometricEnabled.value = true
    const step = await pinCodeConfirmStep({ flowName })

    await step.beforeNext?.({ pinCode: '1234', pinCodeConfirm: '1234' } as State, {
      navigateTo: vi.fn(),
      next: vi.fn(),
      prev: vi.fn(),
      err: vi.fn(),
      finalizeFlow: vi.fn(async () => {}),
    })

    expect(isBiometricEnabled.value).toBe(stillEnabled)
  })

  it('turns biometric unlock off before the new wallet is stored', async () => {
    isBiometricEnabled.value = true
    biometricEnabledAtDecrypt.length = 0
    const step = await pinCodeConfirmStep({ flowName: FlowName.Login })

    await step.beforeNext?.({ pinCode: '1234', pinCodeConfirm: '1234' } as State, {
      navigateTo: vi.fn(),
      next: vi.fn(),
      prev: vi.fn(),
      err: vi.fn(),
      finalizeFlow: vi.fn(async () => {}),
    })

    expect(biometricEnabledAtDecrypt).toEqual([false])
  })
})

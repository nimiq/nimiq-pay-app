import type { State, StepCallbacks } from '@/lib/flows/steps.types'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Asset } from '@/lib/assets'
import { qrCodeScannerStep } from '@/lib/flows/steps'
import { FlowName, StepName } from '@/lib/flows/steps.types'
import PaymentRequestDetectedNotification from './PaymentRequestDetectedNotification.vue'

enableAutoUnmount(afterEach)

const { app, getPaymentRequestData, initializeFlow, usePrice } = vi.hoisted(() => ({
  app: { activeAsset: 'NIM' },
  getPaymentRequestData: vi.fn(),
  initializeFlow: vi.fn(async (_name: string, _options: { initialState: State }) => {}),
  usePrice: vi.fn((_amount: number, _options: { reactiveToNetwork?: boolean }) => ({ getFiatPrice: vi.fn(), fiat: { formatted: '$0.00' } })),
}))

vi.mock('@/composables/useStringParser', () => ({
  QRDataFormat: { PaymentRequest: 'paymentRequest' },
  useStringParser: () => ({ getPaymentRequestData }),
}))
vi.mock('@/composables/usePrice', () => ({ usePrice }))
vi.mock('@/composables/useDevice', () => ({ useDevice: () => ({ isIOS: false }) }))
vi.mock('@/lib/flows', () => ({ initializeFlow }))
vi.mock('@/stores/app', async importOriginal => ({
  ...await importOriginal<typeof import('@/stores/app')>(),
  useApp: () => app,
}))

describe('paymentRequestDetectedNotification', () => {
  beforeEach(() => {
    app.activeAsset = Asset.NIM
    initializeFlow.mockClear()
  })

  async function tapBanner(payment: { amount: number, asset: Asset }) {
    getPaymentRequestData.mockResolvedValue({ data: { fee: 0, recipient: 'recipient', ...payment } })
    const wrapper = mount(PaymentRequestDetectedNotification, {
      props: { invoice: 'nimiq:recipient' },
      global: { mocks: { $t: (key: string) => key }, stubs: { QuickButton: true, IonRippleEffect: true } },
    })
    await flushPromises()
    await wrapper.get('.ripple-parent').trigger('click')
    await flushPromises()

    const callbacks = {
      navigateTo: vi.fn(),
      next: vi.fn(),
      prev: vi.fn(),
      err: vi.fn(),
      finalizeFlow: vi.fn(async () => {}),
    } satisfies StepCallbacks
    const step = await qrCodeScannerStep({ flowName: FlowName.Payment, props: { expect: 'paymentRequest' as any } })
    await step.beforeRender?.({ ...initializeFlow.mock.calls[0]![1].initialState }, callbacks)
    return callbacks
  }

  it.each([Asset.NIM, Asset.USDT])('opens the amount step for a %s request without an amount', async (asset) => {
    const { navigateTo } = await tapBanner({ amount: 0, asset })

    expect(navigateTo).toHaveBeenCalledExactlyOnceWith({ step: StepName.PaymentAmountInput })
    expect(app.activeAsset).toBe(asset)
  })

  it('opens the preview for a request with an amount', async () => {
    const { navigateTo } = await tapBanner({ amount: 5, asset: Asset.NIM })

    expect(navigateTo).toHaveBeenCalledExactlyOnceWith({ step: StepName.PaymentPreview })
  })

  it('does not keep refreshing the price of a detected request', async () => {
    usePrice.mockClear()
    await tapBanner({ amount: 5, asset: Asset.NIM })

    expect(usePrice.mock.calls.map(([, options]) => options.reactiveToNetwork)).toEqual([false, false])
  })
})

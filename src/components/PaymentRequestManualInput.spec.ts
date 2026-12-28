import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref, toValue } from 'vue'
import PaymentRequestManualInput from './PaymentRequestManualInput.vue'

const { getPriceNow, getClosestPreviousPrice, getPaymentRequestData } = vi.hoisted(() => ({
  getPriceNow: vi.fn(),
  getClosestPreviousPrice: vi.fn(),
  getPaymentRequestData: vi.fn(),
}))

vi.mock('pinia', async importOriginal => ({
  ...await importOriginal<typeof import('pinia')>(),
  storeToRefs: <T extends object>(store: T) => store,
}))

vi.mock('@/stores/app', () => {
  const selectedFiat = ref('USD')
  return {
    Crypto: { NIM: 'NIM', USDT: 'USDT' },
    DECIMALS: { NIM: 5, USDT: 6 },
    Fiat: { USD: 'USD' },
    useApp: () => ({ selectedFiat }),
  }
})

vi.mock('@/stores/nimiq-network', () => {
  const height = ref(1)
  return { useNimiqNetwork: () => ({ height }) }
})

vi.mock('@/lib/assets', () => ({
  Asset: { NIM: 'nim', USDT: 'usdt' },
  assetToCrypto: (asset: string) => asset.toUpperCase(),
}))

vi.mock('@/lib/flows/steps.types', () => ({ stepEmits: ['done'] }))

vi.mock('@/composables/useLogger', () => ({ useLogger: () => ({ error: vi.fn() }) }))

vi.mock('@/composables/useStringParser', () => ({ useStringParser: () => ({ getPaymentRequestData }) }))

vi.mock('@/composables/useCurrencyFormatter', () => ({
  useCurrencyFormatter: () => ({
    formatFiat: (amount: number) => `$${amount.toFixed(2)}`,
    formatCrypto: (amount: number) => `${amount}`,
  }),
}))

vi.mock('@/composables/usePriceDb', () => ({
  usePriceDb: () => ({
    getPriceDb: vi.fn().mockResolvedValue(undefined),
    insertPrice: vi.fn().mockResolvedValue(undefined),
    getClosestPreviousPrice,
  }),
}))

vi.mock('@/composables/useApi', () => ({
  useCurrencyPriceApi: () => ({ getPriceNow, getPriceAt: vi.fn() }),
  useFetch: (request: () => Promise<{ data?: { price: number }, error?: string }>) => {
    const data = ref<{ price: number }>()
    const error = ref<string>()
    const fetch = async () => {
      const result = await request()
      data.value = result.data
      error.value = result.error
    }
    return { data, error, fetch }
  },
}))

const CACHE_READ_MS = 10
const PRICE_REQUEST_MS = 200

function resolveAfter<T>(ms: number, value: T) {
  return () => new Promise<T>(resolve => setTimeout(resolve, ms, value))
}

async function pasteRequest(payment: { amount: number, fee: number, asset: string }) {
  getPaymentRequestData.mockResolvedValue({ data: payment })
  const wrapper = mount(PaymentRequestManualInput, { global: { mocks: { $t: (key: string) => key } } })
  await wrapper.get('textarea').setValue('nimiq:NQ07')
  await vi.advanceTimersByTimeAsync(3_000)
  return wrapper
}

describe('paymentRequestManualInput', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
  })

  afterEach(() => vi.useRealTimers())

  it('looks the price up once when only an older price is cached', async () => {
    getClosestPreviousPrice.mockImplementation(resolveAfter(CACHE_READ_MS, { price: 3 }))
    getPriceNow.mockImplementation(resolveAfter(PRICE_REQUEST_MS, { data: { price: 2 } }))

    const wrapper = await pasteRequest({ amount: 100_000, fee: 0, asset: 'nim' })

    expect(wrapper.text()).toContain('Payment Request - $2.00')
    expect(getPriceNow).toHaveBeenCalledTimes(1)
  })

  it('shows the older cached price when the price server fails', async () => {
    getClosestPreviousPrice.mockImplementation(resolveAfter(CACHE_READ_MS, { price: 3 }))
    getPriceNow.mockImplementation(resolveAfter(PRICE_REQUEST_MS, { error: 'unavailable' }))

    const wrapper = await pasteRequest({ amount: 100_000, fee: 0, asset: 'nim' })

    expect(wrapper.text()).toContain('Payment Request - $3.00')
    expect(getPriceNow).toHaveBeenCalledTimes(1)
  })

  it('leaves the price out while it is unknown', async () => {
    getClosestPreviousPrice.mockResolvedValue(undefined)
    getPriceNow.mockImplementation(resolveAfter(PRICE_REQUEST_MS, { error: 'unavailable' }))

    const wrapper = await pasteRequest({ amount: 100_000, fee: 0, asset: 'nim' })

    expect(wrapper.text()).toContain('Payment Request')
    expect(wrapper.text()).not.toContain('$0.00')
  })

  it('shows a request without an amount even when no price is known', async () => {
    getClosestPreviousPrice.mockResolvedValue(undefined)
    getPriceNow.mockImplementation(resolveAfter(PRICE_REQUEST_MS, { error: 'unavailable' }))

    const wrapper = await pasteRequest({ amount: 0, fee: 0, asset: 'nim' })

    expect(wrapper.text()).toContain('Payment Request - $0.00')
  })

  it('prices a USDT request with the USDT price', async () => {
    getClosestPreviousPrice.mockResolvedValue(undefined)
    getPriceNow.mockImplementation(async ({ currency }) => ({ data: { price: toValue(currency) === 'USDT' ? 1 : 2 } }))

    const wrapper = await pasteRequest({ amount: 5_000_000, fee: 0, asset: 'usdt' })

    expect(wrapper.text()).toContain('Payment Request - $5.00')
  })
})

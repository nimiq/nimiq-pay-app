import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref, toValue, watch } from 'vue'

vi.mock('pinia', async () => {
  const actual = await vi.importActual<typeof import('pinia')>('pinia')
  return {
    ...actual,
    storeToRefs: <T extends object>(store: T) => store,
  }
})

vi.mock('@/stores/app', () => {
  const selectedFiat = ref('USD')
  return {
    Crypto: {
      NIM: 'NIM',
      USDT: 'USDT',
    },
    DECIMALS: {
      NIM: 5,
      USDT: 6,
    },
    Fiat: {
      USD: 'USD',
      EUR: 'EUR',
    },
    useApp: () => ({
      selectedFiat,
    }),
  }
})

let height = ref(0)

vi.mock('@/stores/nimiq-network', () => ({
  useNimiqNetwork: () => ({
    height,
  }),
}))

const loggerError = vi.fn()

vi.mock('@/composables/useLogger', () => ({
  useLogger: () => ({
    error: loggerError,
  }),
}))

vi.mock('@/composables/useCurrencyFormatter', () => ({
  useCurrencyFormatter: () => ({
    formatFiat: (amount: number) => `USD ${amount}`,
    formatCrypto: (amount: number) => `${amount}`,
  }),
}))

const getPriceDb = vi.fn().mockResolvedValue(undefined)
const insertPrice = vi.fn().mockResolvedValue(undefined)
const getClosestPreviousPrice = vi.fn().mockResolvedValue(undefined)

vi.mock('@/composables/usePriceDb', () => ({
  usePriceDb: () => ({
    getPriceDb,
    insertPrice,
    getClosestPreviousPrice,
  }),
}))

vi.mock('@/composables/useTime', () => ({
  toMs: (value: number) => value,
}))

const usdPrices: Record<string, number | undefined> = {}

async function fetchPrice({ currency }: { currency: string }) {
  const price = usdPrices[toValue(currency)]
  return price === undefined
    ? { data: undefined, error: 'unavailable' }
    : { data: { price }, error: undefined }
}

const getPriceNow = vi.fn(fetchPrice)
const getPriceAt = vi.fn((request: { currency: string, timestamp: number }) => fetchPrice(request))

vi.mock('@/composables/useApi', () => ({
  useCurrencyPriceApi: () => ({ getPriceNow, getPriceAt }),
}))

beforeEach(() => {
  Object.assign(usdPrices, { NIM: 2, USDT: 1, EUR: 0.5 })
})

describe('usePrice', () => {
  it('refreshes the fiat total when the crypto asset changes', async () => {
    const { usePrice } = await import('./usePrice')
    const { Crypto } = await import('@/stores/app')

    const amountInUnits = ref(100000)
    const cryptoCurrency = ref(Crypto.NIM)
    const { fiat } = usePrice(amountInUnits, { cryptoCurrency })

    await flushPromises()
    expect(fiat.total).toBe(2)

    cryptoCurrency.value = Crypto.USDT
    amountInUnits.value = 1000000

    await flushPromises()
    expect(fiat.total).toBe(1)
  })

  it('resolves with the fetched price when caching it in the database fails', async () => {
    insertPrice.mockRejectedValueOnce(new Error('database is closed'))
    const { usePrice } = await import('./usePrice')

    const { fiat, getFiatPrice, state } = usePrice(ref(100000), { immediate: false })

    await expect(getFiatPrice()).resolves.toBeUndefined()
    expect(state.value).toBe('loaded')
    expect(fiat.total).toBe(2)
  })
  it('fetches the price from the API when reading the cached price fails', async () => {
    const dbError = new Error('database is closed')
    getPriceDb.mockRejectedValueOnce(dbError)
    getClosestPreviousPrice.mockRejectedValueOnce(dbError)
    loggerError.mockClear()
    const { usePrice } = await import('./usePrice')

    const { fiat, getFiatPrice, state } = usePrice(ref(100000), { immediate: false })

    await expect(getFiatPrice()).resolves.toBeUndefined()
    expect(state.value).toBe('loaded')
    expect(fiat.total).toBe(2)
    expect(loggerError).toHaveBeenCalledWith('Reading cached price failed:', dbError)
  })

  it('shows the closest cached price while fetching when only the exact read fails', async () => {
    getPriceDb.mockRejectedValueOnce(new Error('database is closed'))
    getClosestPreviousPrice.mockResolvedValueOnce({ price: 3 })
    const { usePrice } = await import('./usePrice')

    const { fiat, getFiatPrice, state } = usePrice(ref(100000), { immediate: false })

    const closestTotals: number[] = []
    watch(state, (value) => {
      if (value === 'closest_price')
        closestTotals.push(fiat.total)
    }, { flush: 'sync' })

    await getFiatPrice()
    expect(closestTotals).toEqual([3])
    expect(state.value).toBe('loaded')
    expect(fiat.total).toBe(2)
  })
})

describe('usePrice checkpoints', () => {
  const at = (time: string) => new Date(`2026-10-07T${time}:00Z`)
  const checkpointAt = (time: string) => at(time).getTime()

  let rows: { fiat: string, crypto: string, checkpoint: number, price: number }[]

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: at('10:03') })
    height = ref(1)
    rows = []
    getPriceNow.mockClear()
    getPriceAt.mockClear()
    insertPrice.mockImplementation(async ({ fiat, crypto, checkpoint, price }) => {
      rows.push({ fiat: toValue(fiat), crypto: toValue(crypto), checkpoint, price: toValue(price) })
    })
    getPriceDb.mockImplementation(async ({ fiat, crypto, checkpoint }) =>
      rows.find(row => row.fiat === toValue(fiat) && row.crypto === toValue(crypto) && row.checkpoint === checkpoint))
    getClosestPreviousPrice.mockImplementation(async ({ fiat, crypto, checkpoint }) =>
      rows
        .filter(row => row.fiat === toValue(fiat) && row.crypto === toValue(crypto) && row.checkpoint <= checkpoint)
        .sort((a, b) => b.checkpoint - a.checkpoint)[0])
  })

  afterEach(() => {
    vi.useRealTimers()
    insertPrice.mockReset().mockResolvedValue(undefined)
    getPriceDb.mockReset().mockResolvedValue(undefined)
    getClosestPreviousPrice.mockReset().mockResolvedValue(undefined)
  })

  async function open(options: Parameters<typeof import('./usePrice').usePrice>[1] = {}) {
    const { usePrice } = await import('./usePrice')
    const price = usePrice(ref(100000), options)
    await flushPromises()
    return price
  }

  async function tickAt(time: string) {
    vi.setSystemTime(at(time))
    height.value = (Math.floor(height.value / 60) + 1) * 60
    await flushPromises()
  }

  it('saves the price under the current window when the currency changes long after opening', async () => {
    const { Fiat } = await import('@/stores/app')
    const fiatCurrency = ref(Fiat.USD)
    const { fiat } = await open({ fiatCurrency })

    vi.setSystemTime(at('12:03'))
    usdPrices.NIM = 6
    fiatCurrency.value = Fiat.EUR
    await flushPromises()

    expect(fiat.total).toBe(3)
    expect(rows).toEqual([
      { fiat: 'USD', crypto: 'NIM', checkpoint: checkpointAt('10:00'), price: 2 },
      { fiat: 'EUR', crypto: 'NIM', checkpoint: checkpointAt('12:00'), price: 3 },
    ])
  })

  it('saves the price under the current window when the asset changes long after opening', async () => {
    const { Crypto } = await import('@/stores/app')
    const cryptoCurrency = ref(Crypto.NIM)
    await open({ cryptoCurrency })

    vi.setSystemTime(at('12:03'))
    cryptoCurrency.value = Crypto.USDT
    await flushPromises()

    expect(rows.at(-1)).toEqual({ fiat: 'USD', crypto: 'USDT', checkpoint: checkpointAt('12:00'), price: 1 })
  })

  it('saves under the later window when the first lookup fails and a later one succeeds', async () => {
    usdPrices.NIM = undefined
    const { state } = await open()
    expect(state.value).toBe('error')
    expect(rows).toEqual([])

    usdPrices.NIM = 4
    await tickAt('10:25')

    expect(state.value).toBe('loaded')
    expect(rows).toEqual([{ fiat: 'USD', crypto: 'NIM', checkpoint: checkpointAt('10:20'), price: 4 }])
  })

  it('replaces a cached price with the current one in a later window without showing an older price', async () => {
    rows.push(
      { fiat: 'USD', crypto: 'NIM', checkpoint: checkpointAt('09:00'), price: 1 },
      { fiat: 'USD', crypto: 'NIM', checkpoint: checkpointAt('10:00'), price: 3 },
    )
    const { fiat } = await open()
    expect(fiat.total).toBe(3)
    expect(getPriceNow).not.toHaveBeenCalled()

    const totals: number[] = []
    watch(() => fiat.total, total => totals.push(total), { flush: 'sync' })
    usdPrices.NIM = 5
    await tickAt('10:13')
    usdPrices.NIM = 7
    await tickAt('10:23')

    expect(totals).toEqual([5, 7])
    expect(rows.slice(2)).toEqual([
      { fiat: 'USD', crypto: 'NIM', checkpoint: checkpointAt('10:10'), price: 5 },
      { fiat: 'USD', crypto: 'NIM', checkpoint: checkpointAt('10:20'), price: 7 },
    ])
  })

  it('requests the price once per window', async () => {
    await open()
    await tickAt('10:04')
    await tickAt('10:09')
    expect(getPriceNow).toHaveBeenCalledTimes(1)

    await tickAt('10:10')
    await tickAt('10:11')
    expect(getPriceNow).toHaveBeenCalledTimes(2)
  })

  it('keeps the checkpoint of an explicit timestamp', async () => {
    const { Fiat } = await import('@/stores/app')
    const fiatCurrency = ref(Fiat.USD)
    await open({ timestamp: checkpointAt('08:27'), fiatCurrency })

    vi.setSystemTime(at('12:03'))
    fiatCurrency.value = Fiat.EUR
    await flushPromises()
    await tickAt('12:13')

    expect(rows.map(({ fiat, checkpoint }) => ({ fiat, checkpoint }))).toEqual([
      { fiat: 'USD', checkpoint: checkpointAt('08:20') },
      { fiat: 'EUR', checkpoint: checkpointAt('08:20') },
    ])
    expect(new Set(getPriceAt.mock.calls.map(([{ timestamp }]) => timestamp))).toEqual(new Set([checkpointAt('08:20')]))
    expect(getPriceNow).not.toHaveBeenCalled()
  })

  it('ignores a late price of the previous asset after switching back to a cached one', async () => {
    const { Crypto } = await import('@/stores/app')
    const cryptoCurrency = ref(Crypto.NIM)
    const { fiat, state } = await open({ cryptoCurrency })

    const usdtPrice = Promise.withResolvers<Awaited<ReturnType<typeof fetchPrice>>>()
    getPriceNow.mockReturnValueOnce(usdtPrice.promise)
    cryptoCurrency.value = Crypto.USDT
    await flushPromises()
    cryptoCurrency.value = Crypto.NIM
    await flushPromises()
    expect(fiat.total).toBe(2)

    usdtPrice.resolve({ data: { price: 1 }, error: undefined })
    await flushPromises()

    expect(fiat.total).toBe(2)
    expect(state.value).toBe('loaded')
    expect(rows).toEqual([{ fiat: 'USD', crypto: 'NIM', checkpoint: checkpointAt('10:00'), price: 2 }])
  })

  it('ignores late prices of an older refresh of the same pair', async () => {
    const { Fiat } = await import('@/stores/app')
    usdPrices.EUR = 1
    const { fiat } = await open({ fiatCurrency: ref(Fiat.EUR) })
    type PriceResponse = Awaited<ReturnType<typeof fetchPrice>>
    const responses = Array.from({ length: 4 }, () => Promise.withResolvers<PriceResponse>())
    responses.forEach(({ promise }) => getPriceNow.mockReturnValueOnce(promise))
    const respond = async (index: number, price: number) => {
      responses[index].resolve({ data: { price }, error: undefined })
      await flushPromises()
    }
    await tickAt('10:19')
    await tickAt('10:20')

    await respond(2, 8)
    await respond(0, 4)
    await respond(3, 0.5)
    await respond(1, 0.25)

    expect(fiat.total).toBe(4)
    expect(rows.slice(1)).toEqual([{ fiat: 'EUR', crypto: 'NIM', checkpoint: checkpointAt('10:20'), price: 4 }])
  })

  it('does not mix a late price of the previous asset into the current one', async () => {
    const { Crypto, Fiat } = await import('@/stores/app')
    type PriceResponse = Awaited<ReturnType<typeof fetchPrice>>
    const nimPrice = Promise.withResolvers<PriceResponse>()
    const eurPrice = Promise.withResolvers<PriceResponse>()
    getPriceNow
      .mockReturnValueOnce(nimPrice.promise)
      .mockResolvedValueOnce({ data: { price: 0.5 }, error: undefined })
      .mockResolvedValueOnce({ data: { price: 1 }, error: undefined })
      .mockReturnValueOnce(eurPrice.promise)
    const cryptoCurrency = ref(Crypto.NIM)
    const { fiat } = await open({ cryptoCurrency, fiatCurrency: ref(Fiat.EUR) })
    cryptoCurrency.value = Crypto.USDT
    await flushPromises()

    nimPrice.resolve({ data: { price: 2 }, error: undefined })
    await flushPromises()
    eurPrice.resolve({ data: { price: 0.5 }, error: undefined })
    await flushPromises()

    expect(fiat.total).toBe(0.05)
    expect(rows).toEqual([{ fiat: 'EUR', crypto: 'USDT', checkpoint: checkpointAt('10:00'), price: 0.5 }])
  })

  it('ignores a late cached price of the previous asset', async () => {
    const { Crypto } = await import('@/stores/app')
    const cachedNim = Promise.withResolvers<(typeof rows)[number]>()
    getPriceDb.mockReturnValueOnce(cachedNim.promise)
    const cryptoCurrency = ref(Crypto.NIM)
    const { state, price } = await open({ cryptoCurrency })
    cryptoCurrency.value = Crypto.USDT
    await flushPromises()

    cachedNim.resolve({ fiat: 'USD', crypto: 'NIM', checkpoint: checkpointAt('10:00'), price: 9 })
    await flushPromises()

    expect(price.nim.value).toBe(1)
    expect(state.value).toBe('loaded')
  })

  it('does not value the new asset at the previous price when its lookup fails', async () => {
    const { Crypto } = await import('@/stores/app')
    const cryptoCurrency = ref(Crypto.NIM)
    const { fiat, state } = await open({ cryptoCurrency })
    expect(fiat.total).toBe(2)

    usdPrices.USDT = undefined
    cryptoCurrency.value = Crypto.USDT
    await flushPromises()

    expect(state.value).toBe('error')
    expect(fiat.total).toBe(0)
  })

  it.each(['cached', 'fetched'])('keeps the last %s price when a refresh fails', async (source) => {
    if (source === 'cached')
      rows.push({ fiat: 'USD', crypto: 'NIM', checkpoint: checkpointAt('10:00'), price: 2 })
    const { fiat } = await open()

    usdPrices.NIM = undefined
    await tickAt('10:13')

    expect(fiat.total).toBe(2)
    expect(rows).toHaveLength(1)
  })
})

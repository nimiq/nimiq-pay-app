import type { MaybeRef } from 'vue'
import type { FormatCryptoOptions, FormatFiatOptions } from '@/composables/useCurrencyFormatter'
import { storeToRefs } from 'pinia'
import { computed, reactive, ref, toRef, toValue, watch } from 'vue'
import { useCurrencyPriceApi } from '@/composables/useApi'
import { useCurrencyFormatter } from '@/composables/useCurrencyFormatter'
import { useLogger } from '@/composables/useLogger'
import { usePriceDb } from '@/composables/usePriceDb'
import { toMs } from '@/composables/useTime'
import { isMockEnabled } from '@/lib/mock-mode'
import { Crypto, DECIMALS, Fiat, useApp } from '@/stores/app'
import { useNimiqNetwork } from '@/stores/nimiq-network'

const logger = useLogger('usePrice')

enum PriceStatus {
  Initial = 'initial',
  Loading = 'loading',
  Error = 'error',

  ClosestPrice = 'closest_price',

  Loaded = 'loaded',
}

interface UsePriceNow {
  timestamp?: undefined
  reactiveToNetwork?: boolean
}

interface UsePriceAt {
  timestamp?: number
  reactiveToNetwork?: undefined
}

type UsePriceTime = UsePriceNow | UsePriceAt

type UsePriceOption = UsePriceTime & {
  fiatCurrency?: MaybeRef<Fiat>

  cryptoCurrency?: MaybeRef<Crypto>

  formatter?: Pick<FormatFiatOptions, 'short' | 'locale' | 'isPayment'> | Pick<FormatCryptoOptions, 'locale'>

  immediate?: boolean
}

export const toCoins = (amount: number, asset: Crypto) => amount / 10 ** DECIMALS[asset]

const toCheckpoint = (timestamp: number) => Math.floor(toMs(timestamp) / 1000 / 60 / 10) * 1000 * 60 * 10

export function usePrice(_amountInUnits: MaybeRef<number>, options: UsePriceOption = {}) {
  const { selectedFiat } = storeToRefs(useApp())
  const { fiatCurrency = selectedFiat, cryptoCurrency = Crypto.NIM, immediate = true } = options
  const reactiveToNetwork = options.timestamp ? false : (options.reactiveToNetwork ?? true)

  const { getPriceDb, insertPrice, getClosestPreviousPrice } = usePriceDb()
  const { formatFiat, formatCrypto } = useCurrencyFormatter()
  const { getPriceAt, getPriceNow } = useCurrencyPriceApi()
  const { height } = storeToRefs(useNimiqNetwork())

  const state = ref<PriceStatus>(PriceStatus.Initial)

  const amountInUnits = toRef(_amountInUnits)
  const amountInCoins = computed(() => toCoins(amountInUnits.value, toValue(cryptoCurrency)))

  async function fetchUsdPrice(currency: Fiat | Crypto) {
    if (currency === Fiat.USD)
      return 1
    const { data, error } = options.timestamp
      ? await getPriceAt({ currency, timestamp: toCheckpoint(options.timestamp) })
      : await getPriceNow({ currency })
    if (error)
      logger.error(error)
    return data?.price
  }

  const priceDb = ref<number>()
  const priceCryptoUsd = ref<number>()
  const priceFiatUsd = ref<number>()

  const price = computed(() => priceDb.value || (priceCryptoUsd.value || 0) * (priceFiatUsd.value || 0))

  const closestPreviousPrice = ref<number>()

  const usingClosestPreviousPrice = computed(() => state.value === PriceStatus.ClosestPrice)
  const fiatTotal = computed(() => usingClosestPreviousPrice.value
    ? (closestPreviousPrice.value || 0) * amountInCoins.value
    : price.value * amountInCoins.value)
  const fiat = reactive({
    total: fiatTotal,
    usd: computed(() => fiatTotal.value * (priceFiatUsd.value || 0)),
    usingClosestPreviousPrice,
    currency: fiatCurrency,
    formatted: computed(() => formatFiat(fiatTotal.value, { currency: fiatCurrency, ...options.formatter })),
  })

  const crypto = reactive({
    total: amountInCoins,
    totalUnits: amountInUnits,
    usd: computed(() => amountInCoins.value * (priceCryptoUsd.value || 0)),
    currency: cryptoCurrency,
    formatted: computed(() => formatCrypto(amountInUnits.value, { currency: cryptoCurrency, ...options.formatter })),
  })

  let latestLookup = 0

  async function getFiatPrice() {
    if (isMockEnabled) {
      const { getMockPrice } = await import('@/lib/mock-data')
      priceDb.value = getMockPrice(toValue(cryptoCurrency), toValue(fiatCurrency))
      state.value = PriceStatus.Loaded
      return
    }

    const lookup = ++latestLookup
    const pair = { fiat: toValue(fiatCurrency), crypto: toValue(cryptoCurrency) }
    const checkpoint = toCheckpoint(options.timestamp ?? Date.now())
    state.value = closestPreviousPrice.value ? PriceStatus.ClosestPrice : PriceStatus.Loading

    const logCacheError = (error: unknown) => {
      logger.error('Reading cached price failed:', error)
      return undefined
    }
    const [cachedPrice, fallbackPrice] = await Promise.all([
      getPriceDb({ checkpoint, ...pair }).catch(logCacheError),
      getClosestPreviousPrice({ checkpoint, ...pair }).catch(logCacheError),
    ])
    if (lookup !== latestLookup)
      return

    if (cachedPrice) {
      priceDb.value = toValue(cachedPrice.price)
      state.value = PriceStatus.Loaded
      closestPreviousPrice.value = undefined
      return
    }

    if (fallbackPrice) {
      closestPreviousPrice.value = toValue(fallbackPrice.price)
      state.value = PriceStatus.ClosestPrice
    }

    const [cryptoResult, fiatResult] = await Promise.allSettled([fetchUsdPrice(pair.crypto), fetchUsdPrice(pair.fiat)])
    if (lookup !== latestLookup)
      return

    if (cryptoResult.status === 'rejected' || fiatResult.status === 'rejected') {
      logger.error([cryptoResult, fiatResult].flatMap(result => result.status === 'rejected' ? [result.reason] : []))
      state.value = PriceStatus.Error
      return
    }

    if (!cryptoResult.value || !fiatResult.value) {
      logger.error('Prices failed to set from API:', cryptoResult.value, fiatResult.value)
      state.value = closestPreviousPrice.value ? PriceStatus.ClosestPrice : PriceStatus.Error
      return
    }

    priceCryptoUsd.value = cryptoResult.value
    priceFiatUsd.value = fiatResult.value
    priceDb.value = undefined
    state.value = PriceStatus.Loaded
    closestPreviousPrice.value = undefined

    await insertPrice({ ...pair, checkpoint, price: price.value }).catch(error => logger.error('Caching price failed:', error))
  }

  if (reactiveToNetwork) {
    watch(height, () => {
      if (height.value % 60 === 0)
        getFiatPrice()
    })
  }

  watch(
    [() => toValue(fiatCurrency), () => toValue(cryptoCurrency)],
    () => {
      priceDb.value = undefined
      priceCryptoUsd.value = undefined
      priceFiatUsd.value = undefined
      closestPreviousPrice.value = undefined
      getFiatPrice()
    },
  )

  if (immediate)
    getFiatPrice()

  return {
    getFiatPrice,
    state,

    price: {
      nim: price,
      luna: computed(() => price.value / 1e5),
    },

    fiat,
    crypto,
  }
}

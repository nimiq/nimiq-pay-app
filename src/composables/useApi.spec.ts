import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'

const socket = vi.hoisted(() => ({
  send: vi.fn(),
  options: undefined as any,
  data: undefined as any,
}))

vi.mock('@vueuse/core', () => ({
  useWebSocket: (_url: URL, options: unknown) => {
    socket.options = options
    socket.data = ref<string>()
    return { send: socket.send, data: socket.data }
  },
}))
const logger = vi.hoisted(() => ({ log: vi.fn(), warn: vi.fn(), error: vi.fn() }))

vi.mock('@/composables/useLogger', () => ({ useLogger: () => logger }))
vi.mock('@/i18n/i18n-setup', () => ({ i18n: { t: (message: string) => message } }))
vi.mock('@/lib/index', () => ({ isTestnet: true, isDev: true }))
vi.mock('@/lib/mock-mode', () => ({ isMockEnabled: false }))
vi.mock('@/stores/app', () => ({ useApp: () => ({ language: 'en' }), Crypto: {}, Fiat: { USD: 'USD', EUR: 'EUR' }, DECIMALS: 1e5 }))
const getServerTime = vi.hoisted(() => vi.fn(async () => Date.now()))
vi.mock('./useTime', () => ({ getServerTime, toSeconds: (time: number) => Math.round(time / 1000) }))

describe('cosigner WebSocket requests', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers()
    socket.send.mockReset()
  })

  afterEach(() => vi.useRealTimers())

  it('times out reads and removes them from the reconnect queue', async () => {
    const { useRemoteSignerApi } = await import('./useApi')
    let result: unknown
    void useRemoteSignerApi().getRemoteSigner({ address: { toUserFriendlyAddress: () => 'NQ00 OWNER' } as any }).then(value => result = value)

    await vi.advanceTimersByTimeAsync(30_001)

    expect(result).toMatchObject({ hasError: true, status: 504 })
    socket.send.mockClear()
    socket.options.onConnected({ url: 'wss://cosigner' })
    expect(socket.send).not.toHaveBeenCalled()
  })

  it('times out cosigner status reads after the given timeout', async () => {
    const { useRemoteSignerApi } = await import('./useApi')
    let result: unknown
    void useRemoteSignerApi().getStatus(10_000).then(value => result = value)

    await vi.advanceTimersByTimeAsync(9_999)
    expect(result).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)

    expect(result).toMatchObject({ hasError: true, status: 504 })
  })

  it('returns a successful read without replaying it on reconnect', async () => {
    const { useRemoteSignerApi } = await import('./useApi')
    const request = useRemoteSignerApi().getTransactionState({ hash: 'tx-hash' })
    const { data: { id } } = JSON.parse(socket.send.mock.calls[0][0])
    socket.data.value = JSON.stringify({ event: 'result', data: { id, payload: { state: 'confirmed' } } })
    await nextTick()

    await expect(request).resolves.toMatchObject({ data: { state: 'confirmed' }, hasError: false })
    await vi.advanceTimersByTimeAsync(30_001)
    socket.send.mockClear()
    socket.options.onConnected({ url: 'wss://cosigner' })
    expect(socket.send).not.toHaveBeenCalled()
  })

  it('marks a rejection after reconnect as replayed', async () => {
    const { useRemoteSignerApi } = await import('./useApi')
    const request = useRemoteSignerApi().sendRawTransaction({ address: 'NQ00 OWNER', rawTx: 'serialized' })
    const { data: { id } } = JSON.parse(socket.send.mock.calls[0][0])
    socket.options.onConnected({ url: 'wss://cosigner' })
    socket.data.value = JSON.stringify({ event: 'error', data: { id, statusCode: 412 } })
    await nextTick()
    await expect(request).resolves.toMatchObject({ hasError: true, status: 412, replayed: true })
  })

  it('preserves unresolved sends for the send pipeline to reconcile', async () => {
    const { useRemoteSignerApi } = await import('./useApi')
    let result: unknown
    const request = useRemoteSignerApi().sendRawTransaction({ address: 'NQ00 OWNER', rawTx: 'serialized' })
    void request.then(value => result = value)
    const { data: { id } } = JSON.parse(socket.send.mock.calls[0][0])

    await vi.advanceTimersByTimeAsync(30_001)
    expect(result).toBeUndefined()
    socket.options.onConnected({ url: 'wss://cosigner' })
    expect(socket.send).toHaveBeenCalledTimes(2)
    socket.data.value = JSON.stringify({ event: 'result', data: { id, payload: { txSent: true } } })
    await nextTick()
    await expect(request).resolves.toMatchObject({ data: { txSent: true }, hasError: false })
  })
})

describe('points API failure logs', () => {
  beforeEach(() => logger.error.mockReset())

  afterEach(() => vi.unstubAllGlobals())

  it('logs neither the token nor phone credentials when a request throws', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    }))
    const { usePointsApi } = await import('./useApi')
    const api = usePointsApi()

    await api.verify({ phoneNumber: '+34600000000', accessCode: '123456' })
    await api.payWithPoints({ token: 'secret-token', rail: 'cpl' as any, reference: 'ref-1', recipient: 'merchant' })

    const logged = JSON.stringify(logger.error.mock.calls)
    expect(logger.error).toHaveBeenCalledTimes(2)
    expect(logged).not.toContain('secret-token')
    expect(logged).not.toContain('+34600000000')
    expect(logged).not.toContain('123456')
    expect(logged).toContain('ref-1')
    expect(logged).toContain('merchant')
  })

  it('logs neither the token nor phone credentials when an error response is not JSON', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 502 })))
    const { usePointsApi } = await import('./useApi')
    const api = usePointsApi()

    await api.authorize({ phoneNumber: '+34600000000', publicKey: 'public-key' })
    await api.getBalance({ token: 'secret-token' })

    const logged = JSON.stringify(logger.error.mock.calls)
    expect(logger.error).toHaveBeenCalledTimes(2)
    expect(logged).not.toContain('secret-token')
    expect(logged).not.toContain('+34600000000')
    expect(logged).not.toContain('public-key')
  })
})

describe('current price staleness reports', () => {
  const nowSeconds = 1_800_000_000

  beforeEach(() => {
    logger.error.mockReset()
    getServerTime.mockReset()
    getServerTime.mockImplementation(async () => Date.now())
    vi.useFakeTimers()
    vi.setSystemTime(nowSeconds * 1e3)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function stubPrice(currency: string, ageSeconds: number) {
    const body = { currency, time: nowSeconds - ageSeconds, price: 0.0002 }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })))
    return body
  }

  it('reports a crypto price older than one hour and returns it unchanged', async () => {
    const body = stubPrice('NIM', 2 * 60 * 60)
    const { useCurrencyPriceApi } = await import('./useApi')

    const result = await useCurrencyPriceApi().getPriceNow({ currency: 'NIM' })

    expect(result).toEqual({ data: body, status: 200, error: undefined, hasError: false })
    expect(logger.error).toHaveBeenCalledWith('Stale NIM price from prices.nim.sh', { currency: 'NIM', ageSeconds: 2 * 60 * 60 })
  })

  it('does not report a fresh crypto price', async () => {
    const body = stubPrice('NIM', 5 * 60)
    const { useCurrencyPriceApi } = await import('./useApi')

    await expect(useCurrencyPriceApi().getPriceNow({ currency: 'NIM' })).resolves.toMatchObject({ data: body })
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('does not report a fresh crypto price when the device clock runs ahead', async () => {
    const body = stubPrice('NIM', 5 * 60)
    getServerTime.mockImplementation(async () => nowSeconds * 1e3)
    vi.setSystemTime((nowSeconds + 2 * 60 * 60) * 1e3)
    const { useCurrencyPriceApi } = await import('./useApi')

    await expect(useCurrencyPriceApi().getPriceNow({ currency: 'NIM' })).resolves.toMatchObject({ data: body })
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('does not report a fiat price from the last daily update', async () => {
    const body = stubPrice('EUR', 20 * 60 * 60)
    const { useCurrencyPriceApi } = await import('./useApi')

    await expect(useCurrencyPriceApi().getPriceNow({ currency: 'EUR' })).resolves.toMatchObject({ data: body })
    expect(logger.error).not.toHaveBeenCalled()
  })
})

describe('order lookup for CPLinks', () => {
  beforeEach(() => logger.error.mockReset())

  afterEach(() => vi.unstubAllGlobals())

  it.each([
    '../../../../../evil/databases/(default)/documents/orders/x',
    '..',
    '.',
    'a/b',
    'a?b',
    'a#b',
    '%2e%2e',
    '',
  ])('rejects order id %j without a request', async (id) => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const { useCplApi } = await import('./useApi')

    const result = await useCplApi().getOrderById({ id })

    expect(fetch).not.toHaveBeenCalled()
    expect(result).toMatchObject({ data: undefined, hasError: true, error: { error: { code: 404, status: 'NOT_FOUND' } } })
    expect(logger.error).toHaveBeenCalledWith('Invalid CPL order id')
  })

  it('fetches a plain order id from the checkout-service project', async () => {
    const fetch = vi.fn(async (_url: URL) => new Response('{}', { status: 404 }))
    vi.stubGlobal('fetch', fetch)
    const { useCplApi } = await import('./useApi')

    await useCplApi().getOrderById({ id: 'PZEdCP62' })

    expect(fetch).toHaveBeenCalledOnce()
    expect(String(fetch.mock.calls[0][0])).toBe('https://firestore.googleapis.com/v1/projects/checkout-service-staging-0/databases/(default)/documents/orders/PZEdCP62')
  })
})

describe('recipient lookup for CPLinks', () => {
  const checkoutOptions = {
    paymentOptions: [
      { currency: 'btc', protocolSpecific: { recipient: 'bc1qexample' } },
      { currency: 'nim', protocolSpecific: { recipient: 'NQ51 PF64 3FPJ 86JE RCTP 5R7F 0BR5 U41V ELP6' } },
    ],
  }

  beforeEach(() => logger.error.mockReset())

  afterEach(() => vi.unstubAllGlobals())

  it.each([
    ['a JSON body', checkoutOptions],
    ['a JSON-encoded string body', JSON.stringify(checkoutOptions)],
  ])('reads the NIM recipient of the order from %s', async (_, body) => {
    const fetch = vi.fn(async (_url: URL, _init: RequestInit) => new Response(JSON.stringify(body), { status: 200 }))
    vi.stubGlobal('fetch', fetch)
    const { useCplApi } = await import('./useApi')

    await expect(useCplApi().getCheckoutRecipient({ id: 'PZEdCP62', currency: 'nim' })).resolves.toBe('NQ51 PF64 3FPJ 86JE RCTP 5R7F 0BR5 U41V ELP6')
    expect(String(fetch.mock.calls[0][0])).toBe('https://checkout-service-staging-0.web.app/api/generate-checkout-options')
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'POST', body: '{"order_id":"PZEdCP62"}' })
  })

  it('reads the recipient of the requested currency', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(checkoutOptions), { status: 200 })))
    const { useCplApi } = await import('./useApi')

    await expect(useCplApi().getCheckoutRecipient({ id: 'PZEdCP62', currency: 'btc' })).resolves.toBe('bc1qexample')
  })

  it.each([
    ['the request fails', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the order is not found', async () => new Response('{"status":"ERROR"}', { status: 400 })],
    ['the order has no NIM option', async () => new Response(JSON.stringify({ paymentOptions: [checkoutOptions.paymentOptions[0]] }), { status: 200 })],
    ['the NIM recipient is not a string', async () => new Response(JSON.stringify({ paymentOptions: [{ currency: 'nim', protocolSpecific: { recipient: 42 } }] }), { status: 200 })],
    ['the body is not JSON', async () => new Response('<html></html>', { status: 200 })],
  ])('returns no recipient when %s', async (_, respond) => {
    vi.stubGlobal('fetch', vi.fn(respond))
    const { useCplApi } = await import('./useApi')

    await expect(useCplApi().getCheckoutRecipient({ id: 'PZEdCP62', currency: 'nim' })).resolves.toBeUndefined()
    expect(logger.error).toHaveBeenCalledWith('Could not verify CPLink recipient', expect.any(Error))
  })
})

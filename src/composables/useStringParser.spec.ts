import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { Asset } from '@/lib/assets'
import { Rail } from '@/types/transactions'

const state = vi.hoisted(() => ({
  query: vi.fn(),
  run: vi.fn(),
  createSwap: vi.fn(),
  getSwap: vi.fn(),
  parseBitcoinLightningInvoice: vi.fn(),
  getOrderById: vi.fn(),
  getCheckoutRecipient: vi.fn(),
  activeAsset: 'NIM' as string,
  isPolygonHtlcRelayAvailable: true,
  logger: {
    log: vi.fn(),
    error: vi.fn(),
  },
}))

vi.mock('@/stores/conn', () => ({
  useConn: () => ({
    query: state.query,
    run: state.run,
  }),
}))

vi.mock('@/composables/useLogger', () => ({
  useLogger: () => state.logger,
}))

vi.mock('@vueuse/core', async () => ({
  ...await vi.importActual<typeof import('@vueuse/core')>('@vueuse/core'),
  useWebSocket: () => ({ data: ref(), send: vi.fn() }),
}))

vi.mock('@/lib/polygon/htlc-relay', () => ({
  get isPolygonHtlcRelayAvailable() {
    return state.isPolygonHtlcRelayAvailable
  },
}))

vi.mock('./useApi', async importOriginal => ({
  ...await importOriginal<typeof import('./useApi')>(),
  useCplApi: () => ({
    getOrderById: state.getOrderById,
    getCheckoutRecipient: state.getCheckoutRecipient,
  }),
}))

vi.mock('./useFastspotV2', () => ({
  useFastspotApiV2: async () => ({
    createSwap: state.createSwap,
    getSwap: state.getSwap,
  }),
}))

vi.mock('./useBitcoinLightning', () => ({
  parseBitcoinLightningInvoice: state.parseBitcoinLightningInvoice,
}))

vi.mock('./useGoCrypto', () => ({
  GOCRYPTO_ID_PARAM: 'gocrypto_id',
  parseGoCryptoRequestLink: vi.fn(() => null),
}))

vi.mock('@/stores/app', () => ({
  Fiat: {
    USD: 'USD',
  },
  useApp: () => ({
    activeAsset: state.activeAsset,
  }),
}))

describe('useStringParser', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubGlobal('__ENABLE_BTC_LN__', true)
    state.query.mockReset()
    state.run.mockReset()
    state.createSwap.mockReset()
    state.getSwap.mockReset()
    state.parseBitcoinLightningInvoice.mockReset()
    state.getOrderById.mockReset()
    state.getCheckoutRecipient.mockReset()
    state.logger.log.mockReset()
    state.logger.error.mockReset()

    state.activeAsset = 'NIM'
    state.isPolygonHtlcRelayAvailable = true
    state.query.mockResolvedValue(undefined)
    state.run.mockResolvedValue(undefined)
  })

  afterEach(() => vi.unstubAllGlobals())

  it('does not echo invalid input in the returned error', async () => {
    const seed = 'witch collapse practice feed shame open despair creek road again ice least'
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData(seed)

    expect(data).toBeUndefined()
    expect(error).toBe('Invalid URL')
  })

  it('parses a raw Polygon address as a USDT payment target', async () => {
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('0x1111111111111111111111111111111111111111')

    expect(error).toBeUndefined()
    expect(data).toMatchObject({
      recipient: '0x1111111111111111111111111111111111111111',
      amount: 0,
      transfer: 'user-payment',
      asset: 'USDT',
      chain: 'Polygon',
    })
  })

  it('parses an ERC-681 Polygon USDT transfer URI', async () => {
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('ethereum:0xc2132D05D31c914a87C6611C10748AEb04B58e8F@137/transfer?address=0x1111111111111111111111111111111111111111&uint256=2500000')

    expect(error).toBeUndefined()
    expect(data).toMatchObject({
      recipient: '0x1111111111111111111111111111111111111111',
      amount: 2500000,
      transfer: 'user-payment',
      asset: 'USDT',
      chain: 'Polygon',
    })
  })

  it('parses a short-form EIP-681 Polygon receive URI as a USDT payment target', async () => {
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('ethereum:0x1111111111111111111111111111111111111111@137')

    expect(error).toBeUndefined()
    expect(data).toMatchObject({
      recipient: '0x1111111111111111111111111111111111111111',
      amount: 0,
      transfer: 'user-payment',
      asset: 'USDT',
      chain: 'Polygon',
    })
  })

  it('rejects native MATIC polygon protocol links from the USDT payment flow', async () => {
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('polygon:0x1111111111111111111111111111111111111111?value=2500000')

    expect(data).toBeUndefined()
    expect(error).toContain('Only USDT Wallet requests are supported')
  })

  it('rejects ambiguous ethereum recipient-only links without Polygon context', async () => {
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('ethereum:0x1111111111111111111111111111111111111111')

    expect(data).toBeUndefined()
    expect(error).toBeTruthy()
  })

  it('rejects non-Polygon USDT transfer links', async () => {
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('ethereum:0xdAC17F958D2ee523a2206206994597C13D831ec7@1/transfer?address=0x1111111111111111111111111111111111111111&uint256=2500000')

    expect(data).toBeUndefined()
    expect(error).toContain('Only Polygon network requests are supported')
  })

  it('keeps Nimiq wallet requests on the NIM/Nimiq asset pair', async () => {
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('nimiq:NQ51PF643FPJ86JERCTP5R7F0BR5U41VELP6?amount=1.25')

    expect(error).toBeUndefined()
    expect(data).toMatchObject({
      amount: 125000,
      asset: 'NIM',
      chain: 'Nimiq',
    })
  })

  it('keeps an amount-less Nimiq wallet request at amount 0 so the user enters it', async () => {
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('nimiq:NQ51PF643FPJ86JERCTP5R7F0BR5U41VELP6')

    expect(error).toBeUndefined()
    expect(data).toMatchObject({ recipient: 'NQ51PF643FPJ86JERCTP5R7F0BR5U41VELP6', amount: 0 })
  })

  it('keeps the message of a Nimiq wallet request', async () => {
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('nimiq:NQ51PF643FPJ86JERCTP5R7F0BR5U41VELP6?amount=1.25&message=Order%20123')

    expect(error).toBeUndefined()
    expect(data).toMatchObject({ amount: 125000, message: 'Order 123', rail: Rail.NimiqWallet })
  })

  it('accepts a Nimiq wallet request message of exactly 64 bytes', async () => {
    const message = 'é'.repeat(32)
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData(`nimiq:NQ51PF643FPJ86JERCTP5R7F0BR5U41VELP6?amount=1&message=${encodeURIComponent(message)}`)

    expect(error).toBeUndefined()
    expect(data?.message).toBe(message)
  })

  it('rejects a Nimiq wallet request whose message exceeds 64 bytes', async () => {
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData(`nimiq:NQ51PF643FPJ86JERCTP5R7F0BR5U41VELP6?amount=1&message=${encodeURIComponent('é'.repeat(32))}a`)

    expect(data).toBeUndefined()
    expect(error).toBe('The payment message is too long.')
  })

  it.each([
    ['a bad checksum', 'nimiq:NQ51PF643FPJ86JERCTP5R7F0BR5U41VELP7?amount=1'],
    ['a non-address path', 'nimiq:hello?amount=1'],
  ])('rejects a Nimiq wallet request with %s recipient', async (_, link) => {
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData(link)

    expect(data).toBeUndefined()
    expect(error).toBe('Invalid Nimiq address')
  })

  it.each(['abc', '-5', 'Infinity', '1e12'])('rejects a Nimiq wallet request with amount=%s', async (amount) => {
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData(`nimiq:NQ51PF643FPJ86JERCTP5R7F0BR5U41VELP6?amount=${amount}`)

    expect(data).toBeUndefined()
    expect(error).toBe('Invalid amount')
  })

  it.each(['pending', 'paying'])('parses a CPLink with a valid recipient and amount when the order is %s', async (status) => {
    state.getOrderById.mockResolvedValue({ data: { acceptedCurrencies: ['nim'], fiatCurrency: 'EUR', fiatAmount: 1.5, itemDescription: 'Shoes', status }, error: undefined })
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('nimiq:NQ51PF643FPJ86JERCTP5R7F0BR5U41VELP6?amount=1.83&label=Maxi%20Shoes&cpl_id=PZEdCP62')

    expect(error).toBeUndefined()
    expect(data).toMatchObject({ recipient: 'NQ51PF643FPJ86JERCTP5R7F0BR5U41VELP6', amount: 183000, paymentRef: 'PZEdCP62', rail: Rail.CryptoPaymentLink })
  })

  it('accepts a CPLink whose recipient matches its order', async () => {
    state.getOrderById.mockResolvedValue({ data: { acceptedCurrencies: ['nim'], fiatCurrency: 'EUR', fiatAmount: 1.5, itemDescription: 'Shoes', status: 'pending' }, error: undefined })
    state.getCheckoutRecipient.mockResolvedValue('NQ51 PF64 3FPJ 86JE RCTP 5R7F 0BR5 U41V ELP6')
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('nimiq:NQ51PF643FPJ86JERCTP5R7F0BR5U41VELP6?amount=1.83&cpl_id=PZEdCP62')

    expect(error).toBeUndefined()
    expect(data).toMatchObject({ recipient: 'NQ51PF643FPJ86JERCTP5R7F0BR5U41VELP6', cplRecipientCheck: 'match' })
    expect(state.getCheckoutRecipient).toHaveBeenCalledWith({ id: 'PZEdCP62', currency: 'nim' })
  })

  it('rejects a CPLink whose recipient differs from its order', async () => {
    state.getOrderById.mockResolvedValue({ data: { acceptedCurrencies: ['nim'], fiatCurrency: 'EUR', fiatAmount: 1.5, itemDescription: 'Shoes', status: 'pending' }, error: undefined })
    state.getCheckoutRecipient.mockResolvedValue('NQ51 PF64 3FPJ 86JE RCTP 5R7F 0BR5 U41V ELP6')
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('nimiq:NQ0700000000000000000000000000000000?amount=1.83&cpl_id=PZEdCP62')

    expect(data).toBeUndefined()
    expect(error).toBe('This CPLink doesn\'t match its order.')
  })

  it('marks a CPLink as unverified when its order recipient cannot be fetched', async () => {
    state.getOrderById.mockResolvedValue({ data: { acceptedCurrencies: ['nim'], fiatCurrency: 'EUR', fiatAmount: 1.5, itemDescription: 'Shoes', status: 'pending' }, error: undefined })
    state.getCheckoutRecipient.mockResolvedValue(undefined)
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('nimiq:NQ51PF643FPJ86JERCTP5R7F0BR5U41VELP6?amount=1.83&cpl_id=PZEdCP62')

    expect(error).toBeUndefined()
    expect(data).toMatchObject({ recipient: 'NQ51PF643FPJ86JERCTP5R7F0BR5U41VELP6', cplRecipientCheck: 'unverified' })
  })

  it.each([
    ['the order brand name', 'Maxi Shoes', 'Maxi Shoes'],
    ['the link label without an order brand name', '', 'Label Shop'],
  ])('names the CPLink merchant after %s', async (_, brandName, merchantName) => {
    state.getOrderById.mockResolvedValue({ data: { acceptedCurrencies: ['nim'], brandName, fiatCurrency: 'EUR', fiatAmount: 1.5, itemDescription: 'Shoes', status: 'pending' }, error: undefined })
    const { useStringParser } = await import('./useStringParser')
    const { data } = await useStringParser().getPaymentRequestData('nimiq:NQ51PF643FPJ86JERCTP5R7F0BR5U41VELP6?amount=1.83&label=Label%20Shop&cpl_id=PZEdCP62')

    expect(data?.merchantName).toBe(merchantName)
  })

  it.each(['confirmed', 'on-hold'])('rejects a CPLink as already paid when the order is %s', async (status) => {
    state.getOrderById.mockResolvedValue({ data: { acceptedCurrencies: ['nim'], fiatCurrency: 'EUR', fiatAmount: 1.5, itemDescription: 'Shoes', status }, error: undefined })
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('nimiq:NQ51PF643FPJ86JERCTP5R7F0BR5U41VELP6?amount=1.83&label=Maxi%20Shoes&cpl_id=PZEdCP62')

    expect(data).toBeUndefined()
    expect(error).toBe('This order is already paid.')
  })

  it('rejects a CPLink whose order does not accept NIM', async () => {
    state.getOrderById.mockResolvedValue({ data: { acceptedCurrencies: ['btc', 'usdc'], fiatCurrency: 'EUR', fiatAmount: 1.5, itemDescription: 'Shoes', status: 'pending' }, error: undefined })
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('nimiq:NQ51PF643FPJ86JERCTP5R7F0BR5U41VELP6?amount=1.83&cpl_id=PZEdCP62')

    expect(data).toBeUndefined()
    expect(error).toBe('This CPLink doesn\'t match its order.')
  })

  it.each([
    ['BTC', 'bitcoin:bc1q4zmxru2j75vgqsznl2e5g7z9jwu2la20s0t4mm?amount=0.0000002&fee=0.00000188&label=Shop&cpl_id=sddbvvKM'],
    ['USDC on Polygon', 'polygon:0x2791bca1f2de4661ed88a30c99a7a9449aa84174@137/transfer?address=0x4001016722CD8029191db087b1BdFcbEc6264B09&uint256=0.01e6&gasPrice=0e9&gasLimit=45000&cpl_id=sddbvvKM'],
  ])('rejects a %s CPLink as unsupported without fetching the order', async (_, link) => {
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData(link)

    expect(data).toBeUndefined()
    expect(error).toBe('Invalid link format. CPLinks are only supported for NIM.')
    expect(state.getOrderById).not.toHaveBeenCalled()
  })

  it('rejects a CPLink with a bad recipient checksum before fetching the order', async () => {
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('nimiq:NQ51PF643FPJ86JERCTP5R7F0BR5U41VELP7?amount=1&cpl_id=PZEdCP62')

    expect(data).toBeUndefined()
    expect(error).toBe('Invalid Nimiq address')
    expect(state.getOrderById).not.toHaveBeenCalled()
  })

  it.each([
    '../../../../../evil/databases/(default)/documents/orders/x',
    '..',
    '.',
    'a/b',
  ])('rejects a CPLink with cpl_id=%s without fetching the order', async (cplId) => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const { useCplApi } = await vi.importActual<typeof import('./useApi')>('./useApi')
    state.getOrderById.mockImplementation(useCplApi().getOrderById)
    state.getCheckoutRecipient.mockImplementation(useCplApi().getCheckoutRecipient)
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData(`nimiq:NQ51PF643FPJ86JERCTP5R7F0BR5U41VELP6?amount=1&cpl_id=${cplId}`)

    expect(data).toBeUndefined()
    expect(error).toBe('Invalid CPLink. Could not fetch payment details.')
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    ['a negative amount', '-5'],
    ['an infinite amount', 'Infinity'],
    ['a sub-luna amount', '0.000001'],
    ['an amount beyond safe integer luna', '1e12'],
    ['no amount', ''],
  ])('rejects a CPLink with %s before fetching the order', async (_, amount) => {
    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData(`nimiq:NQ51PF643FPJ86JERCTP5R7F0BR5U41VELP6?amount=${amount}&cpl_id=PZEdCP62`)

    expect(data).toBeUndefined()
    expect(error).toBe('Invalid CPLink. Missing amount or recipient.')
    expect(state.getOrderById).not.toHaveBeenCalled()
  })

  it('normalizes supported Lightning swap fee tickers into app crypto values', async () => {
    state.parseBitcoinLightningInvoice.mockResolvedValue({
      paymentRequest: 'lnbc1supportedfees',
      description: 'Invoice description',
      expiry: 600,
      sections: [
        { name: 'timestamp', value: Math.floor(Date.now() / 1e3) },
        { name: 'coin_network', letters: 'tb' },
        { name: 'amount', value: '1000' },
      ],
    })
    state.createSwap.mockResolvedValue({
      id: 'swap-1',
      status: 'PENDING_CONFIRMATION',
      sell: { asset: 'NIM', amount: 125000 },
      buy: { asset: 'BTC_LN', amount: 1000 },
      fees: [
        { asset: 'BTC', amount: 25, included: true, source: 'NETWORK' },
        { asset: 'BTC', amount: 5, included: true, source: 'NETWORK' },
        { asset: 'NIM', amount: 100, included: true, source: 'NETWORK' },
      ],
      expiry: Math.floor(Date.now() / 1e3) + 600,
    })

    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('lightning:lnbc1supportedfees')

    expect(error).toBeUndefined()
    expect(data?.swap?.fees).toEqual([
      { asset: 'BTC', amount: 30, included: true, source: 'NETWORK' },
      { asset: 'NIM', amount: 100, included: true, source: 'NETWORK' },
    ])
  })

  it('rejects an expired Lightning invoice before requesting a quote', async () => {
    state.parseBitcoinLightningInvoice.mockResolvedValue({
      paymentRequest: 'lnbc1expired',
      expiry: Math.floor(Date.now() / 1e3) - 700,
      sections: [
        { name: 'timestamp', value: Math.floor(Date.now() / 1e3) - 1000 },
        { name: 'expiry', value: 300 },
        { name: 'coin_network', letters: 'tb' },
        { name: 'amount', value: '1000' },
      ],
    })

    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('lightning:lnbc1expired')

    expect(data).toBeUndefined()
    expect(error).toBe('Bitcoin Lightning invoice expired.')
    expect(state.createSwap).not.toHaveBeenCalled()
  })

  it('rejects a Lightning invoice with less than 20 seconds remaining before requesting a quote', async () => {
    state.parseBitcoinLightningInvoice.mockResolvedValue({
      paymentRequest: 'lnbc1nearexpiry',
      sections: [
        { name: 'timestamp', value: Math.floor(Date.now() / 1e3) - 50 },
        { name: 'expiry', value: 60 },
        { name: 'coin_network', letters: 'tb' },
        { name: 'amount', value: '1000' },
      ],
    })

    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('lightning:lnbc1nearexpiry')

    expect(data).toBeUndefined()
    expect(error).toBe('Bitcoin Lightning invoice expired.')
    expect(state.createSwap).not.toHaveBeenCalled()
  })

  it('uses the BOLT11 default expiry when no expiry tag exists', async () => {
    state.parseBitcoinLightningInvoice.mockResolvedValue({
      paymentRequest: 'lnbc1defaultexpiry',
      sections: [{ name: 'timestamp', value: Math.floor(Date.now() / 1e3) - 3700 }],
    })

    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('lightning:lnbc1defaultexpiry')

    expect(data).toBeUndefined()
    expect(error).toBe('Bitcoin Lightning invoice expired.')
    expect(state.createSwap).not.toHaveBeenCalled()
  })

  it('rejects a Lightning invoice paid with USDT before requesting a swap quote while the HTLC relay is unavailable', async () => {
    state.activeAsset = 'USDT'
    state.isPolygonHtlcRelayAvailable = false
    state.parseBitcoinLightningInvoice.mockResolvedValue({
      paymentRequest: 'lnbc1usdtswap',
      sections: [
        { name: 'timestamp', value: Math.floor(Date.now() / 1e3) },
        { name: 'coin_network', letters: 'tb' },
        { name: 'amount', value: '1000' },
      ],
    })

    const { useStringParser } = await import('./useStringParser')
    const result = await useStringParser().getPaymentRequestData('lightning:lnbc1usdtswap')

    expect(result).toEqual({ data: undefined, error: 'Lightning payments with USDT are temporarily unavailable.', reason: 'usdt_lightning_unavailable' })
    expect(state.createSwap).not.toHaveBeenCalled()
    expect(state.run).not.toHaveBeenCalled()
  })

  it('creates USDT_MATIC swap when active asset is USDT', async () => {
    state.activeAsset = 'USDT'
    state.parseBitcoinLightningInvoice.mockResolvedValue({
      paymentRequest: 'lnbc1usdtswap',
      description: 'USDT swap test',
      expiry: 600,
      payment_hash: 'abc123',
      sections: [
        { name: 'timestamp', value: Math.floor(Date.now() / 1e3) },
        { name: 'coin_network', letters: 'tb' },
        { name: 'amount', value: '1000' },
      ],
    })
    state.createSwap.mockResolvedValue({
      id: 'swap-usdt-1',
      status: 'PENDING_CONFIRMATION',
      sell: { asset: 'USDT_MATIC', amount: 500000 },
      buy: { asset: 'BTC_LN', amount: 1000 },
      fees: [
        { asset: 'BTC', amount: 25, included: true, source: 'NETWORK' },
        { asset: 'USDT', amount: 1000, included: true, source: 'NETWORK' },
        { asset: 'USDT', amount: 500, included: false, source: 'NETWORK' },
      ],
      expiry: Math.floor(Date.now() / 1e3) + 600,
    })

    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('lightning:lnbc1usdtswap')

    expect(error).toBeUndefined()
    expect(data).toMatchObject({
      asset: 'USDT',
      chain: 'Polygon',
      transfer: 'user-payment-to-atomic-swap',
      rail: 'bitcoin-lightning',
      amount: 500000,
    })
    expect(state.createSwap).toHaveBeenCalledWith(
      { asset: 'USDT_MATIC' },
      expect.objectContaining({ asset: 'BTC_LN' }),
    )
    expect(state.run).toHaveBeenCalledWith(expect.stringContaining('INSERT OR REPLACE INTO swap_quotes'), [
      'USDT_MATIC:lnbc1usdtswap',
      'swap-usdt-1',
      expect.any(Number),
    ])
    expect(data?.swap?.fees).toEqual([
      { asset: 'BTC', amount: 25, included: true, source: 'NETWORK' },
      { asset: 'USDT', amount: 1000, included: true, source: 'NETWORK' },
      { asset: 'USDT', amount: 500, included: false, source: 'NETWORK' },
    ])
  })

  it('quotes NIM for a Mini App even when the active asset is USDT', async () => {
    state.activeAsset = 'USDT'
    state.parseBitcoinLightningInvoice.mockResolvedValue({
      paymentRequest: 'lnbc1nimfromminiapp',
      expiry: 600,
      sections: [
        { name: 'timestamp', value: Math.floor(Date.now() / 1e3) },
        { name: 'coin_network', letters: 'tb' },
        { name: 'amount', value: '1000' },
      ],
    })
    state.createSwap.mockResolvedValue({
      id: 'swap-mini-app',
      status: 'PENDING_CONFIRMATION',
      sell: { asset: 'NIM', amount: 125000 },
      buy: { asset: 'BTC_LN', amount: 1000 },
      fees: [],
      expiry: Math.floor(Date.now() / 1e3) + 600,
    })

    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('lightning:lnbc1nimfromminiapp', Asset.NIM)

    expect(error).toBeUndefined()
    expect(data).toMatchObject({ asset: 'NIM', chain: 'Nimiq', paymentRef: 'swap-mini-app' })
    expect(state.createSwap).toHaveBeenCalledWith({ asset: 'NIM' }, expect.objectContaining({ asset: 'BTC_LN' }))
    expect(state.activeAsset).toBe('USDT')
  })

  it('namespaces Lightning swap quote cache entries by sell asset', async () => {
    const quoteExpiry = Math.floor(Date.now() / 1e3) + 600
    state.parseBitcoinLightningInvoice.mockResolvedValue({
      paymentRequest: 'lnbc1sharedinvoice',
      description: 'Shared invoice',
      expiry: 600,
      sections: [
        { name: 'timestamp', value: Math.floor(Date.now() / 1e3) },
        { name: 'coin_network', letters: 'tb' },
        { name: 'amount', value: '1000' },
      ],
    })

    state.createSwap.mockResolvedValue({
      id: 'swap-nim-1',
      status: 'PENDING_CONFIRMATION',
      sell: { asset: 'NIM', amount: 125000 },
      buy: { asset: 'BTC_LN', amount: 1000 },
      fees: [],
      expiry: quoteExpiry,
    })

    const { useStringParser } = await import('./useStringParser')
    await useStringParser().getPaymentRequestData('lightning:lnbc1sharedinvoice')

    expect(state.query).toHaveBeenLastCalledWith(expect.any(String), ['NIM:lnbc1sharedinvoice'], { single: true })
    expect(state.run).toHaveBeenLastCalledWith(expect.stringContaining('INSERT OR REPLACE INTO swap_quotes'), [
      'NIM:lnbc1sharedinvoice',
      'swap-nim-1',
      quoteExpiry * 1e3,
    ])

    state.query.mockClear()
    state.run.mockClear()
    state.createSwap.mockResolvedValue({
      id: 'swap-usdt-2',
      status: 'PENDING_CONFIRMATION',
      sell: { asset: 'USDT_MATIC', amount: 500000 },
      buy: { asset: 'BTC_LN', amount: 1000 },
      fees: [],
      expiry: Math.floor(Date.now() / 1e3) + 600,
    })
    state.activeAsset = 'USDT'

    await useStringParser().getPaymentRequestData('lightning:lnbc1sharedinvoice')

    expect(state.query).toHaveBeenLastCalledWith(expect.any(String), ['USDT_MATIC:lnbc1sharedinvoice'], { single: true })
    expect(state.run).toHaveBeenLastCalledWith(expect.stringContaining('INSERT OR REPLACE INTO swap_quotes'), [
      'USDT_MATIC:lnbc1sharedinvoice',
      'swap-usdt-2',
      expect.any(Number),
    ])
  })

  it('accepts USD-denominated Lightning swap fees and passes through percentage', async () => {
    state.activeAsset = 'USDT'
    state.parseBitcoinLightningInvoice.mockResolvedValue({
      paymentRequest: 'lnbc1usdswapfee',
      description: 'USD fee test',
      expiry: 600,
      sections: [
        { name: 'timestamp', value: Math.floor(Date.now() / 1e3) },
        { name: 'coin_network', letters: 'tb' },
        { name: 'amount', value: '1000' },
      ],
    })
    state.createSwap.mockResolvedValue({
      id: 'swap-usd-fee',
      status: 'PENDING_CONFIRMATION',
      sell: { asset: 'USDT_MATIC', amount: 500000 },
      buy: { asset: 'BTC_LN', amount: 1000 },
      fees: [
        { asset: 'USD', amount: 0.25, percentage: '0.0025', included: true, source: 'SERVICE' },
        { asset: 'BTC', amount: 25, included: true, source: 'NETWORK' },
      ],
      expiry: Math.floor(Date.now() / 1e3) + 600,
    })

    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('lightning:lnbc1usdswapfee')

    expect(error).toBeUndefined()
    expect(data?.swap?.fees).toEqual([
      { asset: 'USD', amount: 0.25, included: true, source: 'SERVICE', percentage: 0.0025 },
      { asset: 'BTC', amount: 25, included: true, source: 'NETWORK' },
    ])
  })

  it('keeps unsupported Lightning swap fee tickers as-is', async () => {
    state.parseBitcoinLightningInvoice.mockResolvedValue({
      paymentRequest: 'lnbc1unsupportedfees',
      description: 'Invoice description',
      expiry: 600,
      sections: [
        { name: 'timestamp', value: Math.floor(Date.now() / 1e3) },
        { name: 'coin_network', letters: 'tb' },
        { name: 'amount', value: '1000' },
      ],
    })
    state.createSwap.mockResolvedValue({
      id: 'swap-2',
      status: 'PENDING_CONFIRMATION',
      sell: { asset: 'NIM', amount: 125000 },
      buy: { asset: 'BTC_LN', amount: 1000 },
      fees: [
        { asset: 'USDC', amount: 10, included: true, source: 'NETWORK' },
      ],
      expiry: Math.floor(Date.now() / 1e3) + 600,
    })

    const { useStringParser } = await import('./useStringParser')
    const { data, error } = await useStringParser().getPaymentRequestData('lightning:lnbc1unsupportedfees')

    expect(error).toBeUndefined()
    expect(data?.swap?.fees).toEqual([
      { asset: 'USDC', amount: 10, included: true, source: 'NETWORK' },
    ])
  })

  it.each([
    ['invalid_url', 'not a link'],
    ['invalid_address', 'nimiq:NQ51PF643FPJ86JERCTP5R7F0BR5U41VELP7?amount=1'],
    ['message_too_long', `nimiq:NQ51PF643FPJ86JERCTP5R7F0BR5U41VELP6?amount=1&message=${'a'.repeat(65)}`],
    ['cpl_already_paid', 'nimiq:NQ51PF643FPJ86JERCTP5R7F0BR5U41VELP6?amount=1.83&cpl_id=PZEdCP62'],
    ['unsupported_format', 'polygon:0x1111111111111111111111111111111111111111?value=2500000'],
  ])('returns the reason %s for a rejected request', async (expectedReason, link) => {
    state.getOrderById.mockResolvedValue({ data: { acceptedCurrencies: ['nim'], fiatCurrency: 'EUR', fiatAmount: 1.5, itemDescription: 'Shoes', status: 'confirmed' }, error: undefined })
    const { useStringParser } = await import('./useStringParser')
    const { reason } = await useStringParser().getPaymentRequestData(link)

    expect(reason).toBe(expectedReason)
  })

  it('keeps the decoder error out of the reason of an invalid Lightning invoice', async () => {
    state.parseBitcoinLightningInvoice.mockRejectedValue(new Error('https://service.example/pay?secret=1 failed'))
    const { useStringParser } = await import('./useStringParser')
    const { error, reason } = await useStringParser().getPaymentRequestData('lightning:lnbc1broken')

    expect(error).toContain('https://service.example')
    expect(reason).toBe('invalid_invoice')
  })
})

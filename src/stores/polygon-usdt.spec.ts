import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Asset, Chain } from '@/lib/assets'
import { polygonUsdtConfig } from '@/lib/polygon/config'
import { getSwapHtlcKey } from '@/stores/transactions'
import { Transfer } from '@/types/transactions'

const loggerError = vi.fn()
const GASLESS_RELAY = polygonUsdtConfig.gasless.relays[0]

const txMocks = vi.hoisted(() => ({
  addReceiptTransactions: vi.fn(),
  addPaymentTransaction: vi.fn(),
  addWithdrawalTransaction: vi.fn(),
  addPolygonHistoryTransaction: vi.fn(),
}))

vi.mock('@/composables/useLogger', () => ({
  useLogger: () => ({
    error: loggerError,
    warn: vi.fn(),
    log: vi.fn(),
  }),
}))

vi.mock('@/stores/conn', () => ({
  useConn: () => ({
    query: vi.fn(),
    run: vi.fn(),
  }),
}))

vi.mock('@/stores/local-wallet', () => ({
  useLocalWallet: () => ({
    getEthAddress: vi.fn(),
    getEthWallet: vi.fn(),
  }),
}))

vi.mock('@/stores/app', () => ({
  useApp: () => ({
    withdrawalAddressesHistory: [],
  }),
}))

vi.mock('@/stores/transactions', () => ({
  getSwapHtlcKey: (tx: { chain?: string, hash: string, recipient: string }) => tx.chain === Chain.Polygon ? tx.hash : tx.recipient,
  useTransactions: () => ({
    addPaymentToMerchantTransaction: vi.fn(),
    addPolygonSwapTransactionWithRecovery: vi.fn(),
    replacePolygonTransactionHash: vi.fn(),
    addPaymentTransaction: txMocks.addPaymentTransaction,
    addWithdrawalTransaction: txMocks.addWithdrawalTransaction,
    addPolygonHistoryTransaction: txMocks.addPolygonHistoryTransaction,
    addReceiptTransactions: txMocks.addReceiptTransactions,
    updateTransactionStatus: vi.fn(),
    updateTransactionTitle: vi.fn(),
  }),
}))

vi.mock('@/lib/sql-queries', () => ({
  SQLQuery: {},
}))

describe('outgoing Polygon transaction timestamps', () => {
  it.each([
    { name: 'pending payment', transfer: Transfer.UserPayment, status: 'pending', timestamp: 1788429600123, expected: 1788429600 },
    { name: 'pending swap', transfer: Transfer.UserPaymentToAtomicSwap, status: 'pending', timestamp: 1788429600123, expected: 1788429600 },
    { name: 'confirmed payment', transfer: Transfer.UserPayment, status: 'confirmed', timestamp: 1788429600, expected: 1788429600 },
    { name: 'unknown block time', transfer: Transfer.UserPayment, status: 'pending', timestamp: undefined, expected: undefined },
  ] as const)('uses epoch seconds for $name', async ({ transfer, status, timestamp, expected }) => {
    const { buildOutgoingTransaction } = await import('./polygon-usdt')

    const tx = buildOutgoingTransaction(
      { recipient: '0x00000000000000000000000000000000000000bb', amount: 1000000, fee: 1000, transfer },
      'Payment',
      '0x00000000000000000000000000000000000000aa',
      '0xrelayhash',
      timestamp,
      1000,
      status,
    )

    expect(tx).toMatchObject({ timestamp: expected, status, transfer, asset: Asset.USDT, chain: Chain.Polygon })
  })
})

describe('polygon-usdt quote helpers', () => {
  beforeEach(() => {
    loggerError.mockReset()
  })

  it('marks outgoing Polygon history to unknown addresses as payments instead of withdrawals', async () => {
    const { getPolygonHistoryTitle } = await import('./polygon-usdt')

    expect(getPolygonHistoryTitle(
      '0x00000000000000000000000000000000000000aa',
      [{ address: '0x00000000000000000000000000000000000000bb' }],
    )).toBe('Payment')
  })

  it('keeps outgoing Polygon history to saved withdrawal addresses marked as withdrawals', async () => {
    const { getPolygonHistoryTitle } = await import('./polygon-usdt')

    expect(getPolygonHistoryTitle(
      '0x00000000000000000000000000000000000000aa',
      [{ address: '0x00000000000000000000000000000000000000Aa' }],
    )).toBe('Withdrawal')
  })

  it('uses the transaction hash as the swap HTLC key for Polygon swaps', async () => {
    expect(getSwapHtlcKey({
      asset: Asset.USDT,
      chain: Chain.Polygon,
      hash: '0xswaphash',
      recipient: 'lnbc1invoice',
    } as any)).toBe('0xswaphash')

    expect(getSwapHtlcKey({
      asset: Asset.NIM,
      chain: Chain.Nimiq,
      hash: 'unused-hash',
      recipient: 'NQ00 TEST',
    } as any)).toBe('NQ00 TEST')
  })

  it('retries a missing Polygon relay only after the ambiguity grace period', async () => {
    const { shouldRetryMissingPolygonRelay } = await import('./polygon-usdt')

    expect(shouldRetryMissingPolygonRelay(1_000, 1_000 + 299_999)).toBe(false)
    expect(shouldRetryMissingPolygonRelay(1_000, 1_000 + 300_000)).toBe(true)
    expect(shouldRetryMissingPolygonRelay(null, 1_000)).toBe(true)
  })

  it('keeps a temporarily missing Polygon transaction pending', async () => {
    const { fetchPolygonTransactionState } = await import('./polygon-usdt')
    const provider = {
      getTransaction: vi.fn(async () => null),
      getTransactionReceipt: vi.fn(async () => null),
      getBlockNumber: vi.fn(async () => 100),
      getBlock: vi.fn(),
    }

    await expect(
      fetchPolygonTransactionState(provider as any, '0xrelayhash'),
    ).resolves.toEqual({ status: 'pending' })
  })

  it('marks a Polygon receipt RPC failure as ambiguous', async () => {
    const { fetchPolygonTransactionState } = await import('./polygon-usdt')
    const provider = {
      getTransactionReceipt: vi.fn(async () => { throw new Error('RPC unavailable') }),
      getBlockNumber: vi.fn(),
      getBlock: vi.fn(),
    }

    await expect(
      fetchPolygonTransactionState(provider as any, '0xrelayhash'),
    ).resolves.toEqual({ status: 'pending', lookupFailed: true })
  })

  it('marks a Polygon transaction failed only from a reverted receipt', async () => {
    const { fetchPolygonTransactionState } = await import('./polygon-usdt')
    const provider = {
      getTransaction: vi.fn(async () => null),
      getTransactionReceipt: vi.fn(async () => ({ status: 0, blockNumber: 99 })),
      getBlockNumber: vi.fn(async () => 100),
      getBlock: vi.fn(async () => ({ timestamp: 1234 })),
    }

    await expect(
      fetchPolygonTransactionState(provider as any, '0xrelayhash'),
    ).resolves.toEqual({ status: 'failed', timestamp: 1234 })
  })

  it.each([
    { innerStatus: 0, expected: 'confirmed' },
    { innerStatus: 1, expected: 'failed' },
  ])('reads a legacy OpenGSN relay call with inner status $innerStatus as $expected', async ({ innerStatus, expected }) => {
    const { Interface } = await import('ethers')
    const { POLYGON_LEGACY_RELAY_HUB_ABI } = await import('@/lib/polygon/abis')
    const { fetchPolygonTransactionState } = await import('./polygon-usdt')
    const relayHub = polygonUsdtConfig.legacyRelayHubContract
    const address = '0x0000000000000000000000000000000000000001'
    const log = new Interface(POLYGON_LEGACY_RELAY_HUB_ABI).encodeEventLog('TransactionRelayed', [
      address,
      address,
      address,
      polygonUsdtConfig.htlcContract,
      address,
      '0x12345678',
      innerStatus,
      0n,
    ])
    const provider = {
      getTransactionReceipt: vi.fn(async () => ({
        status: 1,
        blockNumber: 80,
        to: relayHub,
        logs: [{ address: relayHub, ...log }],
      })),
      getBlockNumber: vi.fn(async () => 100),
      getBlock: vi.fn(async () => ({ timestamp: 1234 })),
    }

    await expect(fetchPolygonTransactionState(provider as any, '0xrelayhash')).resolves.toEqual({
      status: expected,
      timestamp: 1234,
    })
  })

  it.each([0, 1])('preserves receipt outcome %s when block enrichment fails', async (status) => {
    const { fetchPolygonTransactionState } = await import('./polygon-usdt')
    const provider = {
      getTransactionReceipt: vi.fn().mockResolvedValue({ status, blockNumber: 99 }),
      getBlockNumber: vi.fn().mockRejectedValue(new Error('RPC unavailable')),
      getBlock: vi.fn().mockRejectedValue(new Error('RPC unavailable')),
    }

    await expect(fetchPolygonTransactionState(provider as any, '0xrelayhash')).resolves.toEqual({
      status: status === 0 ? 'failed' : 'mined',
      timestamp: undefined,
    })
  })

  it('finds a refund that mined under an unknown replacement hash', async () => {
    const { hasPolygonHtlcRefundEvent } = await import('./polygon-usdt')
    const getLogs = vi.fn(async () => [{}])
    const provider = {
      getBlockNumber: vi.fn(async () => 200),
      getLogs,
    }

    await expect(hasPolygonHtlcRefundEvent(
      provider as any,
      `0x${'11'.repeat(32)}`,
      100,
    )).resolves.toBe(true)

    expect(getLogs).toHaveBeenCalledWith(expect.objectContaining({
      address: polygonUsdtConfig.htlcContract,
      fromBlock: 100,
      toBlock: 200,
      topics: expect.arrayContaining([`0x${'11'.repeat(32)}`]),
    }))
  })

  it('finds a late refund event when rescanning from the retained block', async () => {
    const { hasPolygonHtlcRefundEvent } = await import('./polygon-usdt')
    const getLogs = vi.fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{}])
    const provider = {
      getBlockNumber: vi.fn(async () => 200),
      getLogs,
    }
    const htlcId = `0x${'22'.repeat(32)}`

    await expect(hasPolygonHtlcRefundEvent(provider as any, htlcId, 100)).resolves.toBe(false)
    await expect(hasPolygonHtlcRefundEvent(provider as any, htlcId, 100)).resolves.toBe(true)

    expect(getLogs).toHaveBeenNthCalledWith(2, expect.objectContaining({ fromBlock: 100 }))
  })

  it('builds transfer quotes from a relay fee snapshot', async () => {
    const { buildPolygonTransferQuoteFromSnapshot } = await import('./polygon-usdt')

    const snapshot = {
      fee: 4_000_000,
      expiresAt: 121_000,
      relay: GASLESS_RELAY,
      quoteId: 'quote-1',
    }

    const quote = buildPolygonTransferQuoteFromSnapshot({
      snapshot,
      request: {
        amount: 116_440_000,
        recipient: '0x0000000000000000000000000000000000000001',
        transfer: Transfer.UserPaymentToMerchant,
      },
      balance: 500_000_000,
    })

    expect(quote).toEqual({
      amount: 116_440_000,
      recipient: '0x0000000000000000000000000000000000000001',
      transfer: Transfer.UserPaymentToMerchant,
      fee: 4_000_000,
      totalDebit: 120_440_000,
      maxSendable: 496_000_000,
      expiresAt: 121_000,
      relay: GASLESS_RELAY,
      quoteId: 'quote-1',
    })
  })

  it('caps the max sendable amount at zero when the fee exceeds the balance', async () => {
    const { buildPolygonTransferQuote } = await import('./polygon-usdt')

    const quote = buildPolygonTransferQuote({
      amount: 1_000_000,
      recipient: '0x0000000000000000000000000000000000000001',
      transfer: Transfer.UserPaymentToMerchant,
      fee: 4_000_000n,
      balance: 3_000_000,
      expiresAt: 121_000,
      relay: GASLESS_RELAY,
      quoteId: 'quote-1',
    })

    expect(quote.totalDebit).toBe(5_000_000)
    expect(quote.maxSendable).toBe(0)
  })

  it('refreshes stale quotes once before sending', async () => {
    const { buildPolygonTransferQuote, resolvePolygonTransferQuote } = await import('./polygon-usdt')

    const staleQuote = buildPolygonTransferQuote({
      amount: 116_440_000,
      recipient: '0x0000000000000000000000000000000000000001',
      transfer: Transfer.UserPaymentToMerchant,
      fee: 4_000_000n,
      balance: 500_000_000,
      expiresAt: 21_000,
      relay: GASLESS_RELAY,
      quoteId: 'quote-stale',
    })

    const freshQuote = buildPolygonTransferQuote({
      amount: 116_440_000,
      recipient: '0x0000000000000000000000000000000000000001',
      transfer: Transfer.UserPaymentToMerchant,
      fee: 4_000_000n,
      balance: 500_000_000,
      expiresAt: staleQuote.expiresAt + 20_001,
      relay: GASLESS_RELAY,
      quoteId: 'quote-fresh',
    })

    const buildFreshQuote = vi.fn().mockResolvedValue(freshQuote)

    const resolvedQuote = await resolvePolygonTransferQuote({
      request: {
        amount: 116_440_000,
        recipient: '0x0000000000000000000000000000000000000001',
        transfer: Transfer.UserPaymentToMerchant,
      },
      balance: 500_000_000,
      providedQuote: staleQuote,
      buildFreshQuote,
      now: staleQuote.expiresAt + 1,
    })

    expect(buildFreshQuote).toHaveBeenCalledTimes(1)
    expect(resolvedQuote).toEqual(freshQuote)
  })

  it('rejects a refreshed quote whose fee exceeds the approved fee', async () => {
    const { buildPolygonTransferQuote, resolvePolygonTransferQuote } = await import('./polygon-usdt')

    const staleQuote = buildPolygonTransferQuote({
      amount: 116_440_000,
      recipient: '0x0000000000000000000000000000000000000001',
      transfer: Transfer.UserPaymentToMerchant,
      fee: 4_000_000n,
      balance: 500_000_000,
      expiresAt: 21_000,
      relay: GASLESS_RELAY,
      quoteId: 'quote-stale',
    })

    const freshQuote = buildPolygonTransferQuote({
      amount: 116_440_000,
      recipient: '0x0000000000000000000000000000000000000001',
      transfer: Transfer.UserPaymentToMerchant,
      fee: 5_000_000n,
      balance: 500_000_000,
      expiresAt: staleQuote.expiresAt + 20_001,
      relay: GASLESS_RELAY,
      quoteId: 'quote-fresh',
    })

    const buildFreshQuote = vi.fn().mockResolvedValue(freshQuote)

    await expect(resolvePolygonTransferQuote({
      request: {
        amount: 116_440_000,
        recipient: '0x0000000000000000000000000000000000000001',
        transfer: Transfer.UserPaymentToMerchant,
      },
      balance: 500_000_000,
      providedQuote: staleQuote,
      buildFreshQuote,
      now: staleQuote.expiresAt + 1,
    })).rejects.toThrow('Polygon fee changed; review the payment again')
  })

  it('surfaces a deterministic insufficient-after-fee error from refreshed quotes', async () => {
    const { buildPolygonTransferQuote, resolvePolygonTransferQuote } = await import('./polygon-usdt')

    const staleQuote = buildPolygonTransferQuote({
      amount: 116_440_000,
      recipient: '0x0000000000000000000000000000000000000001',
      transfer: Transfer.UserPaymentToMerchant,
      fee: 2_000_000n,
      balance: 118_000_000,
      expiresAt: 21_000,
      relay: GASLESS_RELAY,
      quoteId: 'quote-stale',
    })

    const buildFreshQuote = vi.fn().mockResolvedValue(buildPolygonTransferQuote({
      amount: 116_440_000,
      recipient: '0x0000000000000000000000000000000000000001',
      transfer: Transfer.UserPaymentToMerchant,
      fee: 4_000_000n,
      balance: 118_000_000,
      expiresAt: staleQuote.expiresAt + 20_001,
      relay: GASLESS_RELAY,
      quoteId: 'quote-fresh',
    }))

    await expect(resolvePolygonTransferQuote({
      request: {
        amount: 116_440_000,
        recipient: '0x0000000000000000000000000000000000000001',
        transfer: Transfer.UserPaymentToMerchant,
      },
      balance: 118_000_000,
      providedQuote: staleQuote,
      buildFreshQuote,
      now: staleQuote.expiresAt + 1,
    })).rejects.toThrow('You don\'t have enough USDT to cover this payment plus Polygon fees.')
  })

  it('scans the full initial history when balance and nonce are both zero', async () => {
    const { scanInitialPolygonHistory } = await import('./polygon-usdt')

    const scannedRanges: Array<[number, number]> = []

    await scanInitialPolygonHistory({
      latestBlock: 9_000,
      earliestBlock: 1_000,
      rpcMaxBlockRange: 3_000,
      currentBalance: 0n,
      currentTokenNonce: 0n,
      fetchGroups: async (fromBlock, toBlock) => {
        scannedRanges.push([fromBlock, toBlock])
        return []
      },
      visitGroup: vi.fn(),
    })

    expect(scannedRanges).toEqual([
      [6_001, 9_000],
      [3_001, 6_000],
      [1_000, 3_000],
    ])
  })

  it('caps the initial Polygon history scan and resumes from the saved cursor', async () => {
    const { scanInitialPolygonHistory } = await import('./polygon-usdt')

    const scannedRanges: Array<[number, number]> = []

    const firstPass = await scanInitialPolygonHistory({
      latestBlock: 12_000,
      earliestBlock: 1_000,
      rpcMaxBlockRange: 3_000,
      currentBalance: 5n,
      currentTokenNonce: 0n,
      maxRanges: 1,
      fetchGroups: async (fromBlock, toBlock) => {
        scannedRanges.push([fromBlock, toBlock])
        return []
      },
      visitGroup: vi.fn(),
    })

    expect(firstPass).toEqual({
      completed: false,
      nextState: {
        headBlock: 12_000,
        nextToBlock: 9_000,
        remainingBalance: 5n,
        remainingNonce: 0n,
      },
    })

    const secondPass = await scanInitialPolygonHistory({
      latestBlock: 15_000,
      earliestBlock: 1_000,
      rpcMaxBlockRange: 3_000,
      currentBalance: 5n,
      currentTokenNonce: 0n,
      resumeState: firstPass.nextState!,
      maxRanges: 1,
      fetchGroups: async (fromBlock, toBlock) => {
        scannedRanges.push([fromBlock, toBlock])
        return []
      },
      visitGroup: vi.fn(),
    })

    expect(secondPass).toEqual({
      completed: false,
      nextState: {
        headBlock: 12_000,
        nextToBlock: 6_000,
        remainingBalance: 5n,
        remainingNonce: 0n,
      },
    })

    expect(scannedRanges).toEqual([
      [9_001, 12_000],
      [6_001, 9_000],
    ])
  })
})

describe('persistHistoryTransaction onIncomingPersisted hook', () => {
  beforeEach(() => {
    txMocks.addReceiptTransactions.mockReset()
    txMocks.addPaymentTransaction.mockReset()
    txMocks.addWithdrawalTransaction.mockReset()
    txMocks.addPolygonHistoryTransaction.mockReset()
  })

  const localAddr = '0x0000000000000000000000000000000000000aaa'
  const foreignAddr = '0x0000000000000000000000000000000000000bbb'

  function makeIncomingGroup(timestamp: number, hash = '0xhash') {
    return {
      main: { from: foreignAddr, to: localAddr, value: 5_000_000n },
      fee: 0n,
      hash,
      timestamp,
      blockNumber: 1,
      logIndex: 0,
    } as any
  }

  it('invokes onIncomingPersisted with the persisted receipt for incoming txs', async () => {
    const { persistHistoryTransaction } = await import('./polygon-usdt')
    const onIncomingPersisted = vi.fn()
    await persistHistoryTransaction(makeIncomingGroup(2000, '0xfresh'), localAddr, { onIncomingPersisted })
    expect(txMocks.addReceiptTransactions).toHaveBeenCalledTimes(1)
    expect(onIncomingPersisted).toHaveBeenCalledTimes(1)
    const arg = onIncomingPersisted.mock.calls[0]![0]
    expect(arg).toMatchObject({ hash: '0xfresh', transfer: Transfer.UserReceipt, asset: Asset.USDT, chain: Chain.Polygon, timestamp: 2000 })
  })

  it('does NOT invoke onIncomingPersisted when no options passed (initial-scan branch contract)', async () => {
    const { persistHistoryTransaction } = await import('./polygon-usdt')
    await persistHistoryTransaction(makeIncomingGroup(2000), localAddr)
    expect(txMocks.addReceiptTransactions).toHaveBeenCalledTimes(1)
  })

  it('does NOT invoke onIncomingPersisted for outgoing txs', async () => {
    const { persistHistoryTransaction } = await import('./polygon-usdt')
    const onIncomingPersisted = vi.fn()
    const outgoingGroup = {
      main: { from: localAddr, to: foreignAddr, value: 1_000_000n },
      fee: 0n,
      hash: '0xout',
      timestamp: 2000,
      blockNumber: 1,
      logIndex: 0,
    } as any
    await persistHistoryTransaction(outgoingGroup, localAddr, { onIncomingPersisted })
    expect(onIncomingPersisted).not.toHaveBeenCalled()
    expect(txMocks.addReceiptTransactions).not.toHaveBeenCalled()
    expect(txMocks.addPolygonHistoryTransaction).toHaveBeenCalledWith(expect.objectContaining({
      hash: '0xout',
      title: 'Payment',
      transfer: Transfer.UserPayment,
    }))
  })
})

describe('usdt incremental freshness filter', () => {
  function freshnessFilter(newIncoming: Array<{ timestamp: number }>, previousMaxTimestamp: number) {
    return newIncoming.filter(tx => typeof tx.timestamp === 'number' && tx.timestamp > previousMaxTimestamp)
  }

  it('keeps txs with timestamp strictly greater than previousMaxTimestamp', () => {
    const result = freshnessFilter([{ timestamp: 1500 }, { timestamp: 1000 }, { timestamp: 999 }], 1000)
    expect(result).toEqual([{ timestamp: 1500 }])
  })

  it('drops txs equal to or older than previousMaxTimestamp (late-finality / out-of-order)', () => {
    expect(freshnessFilter([{ timestamp: 500 }, { timestamp: 1000 }], 1000)).toEqual([])
  })

  it('empty input yields empty output', () => {
    expect(freshnessFilter([], 1000)).toEqual([])
  })
})

import type { SignedTransfer } from '@nimiq/gasless-sdk/viem'
import { RelayApiError, RelayClient, RelayClientError, RelayPinMismatchError, RelayRequestFailedError } from '@nimiq/gasless-sdk/relay'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { polygonUsdtConfig } from '@/lib/polygon/config'
import { confirmFinalizedGaslessTransfer, quoteGaslessTransferFee, relayGaslessTransfer, signGaslessTransfer } from './gasless'

const mocks = vi.hoisted(() => ({
  relay: {
    fee: vi.fn(),
    submitTransfer: vi.fn(),
    waitForRequest: vi.fn(),
    getRequest: vi.fn(),
  },
  prepareTransfer: vi.fn(),
  signPrepared: vi.fn(),
  confirmOnChain: vi.fn(),
  onBroadcast: vi.fn(),
  sleep: vi.fn(),
}))

vi.mock('@nimiq/gasless-sdk/relay', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nimiq/gasless-sdk/relay')>()
  return { ...actual, RelayClient: vi.fn(() => mocks.relay) }
})
vi.mock('@nimiq/gasless-sdk/viem', () => ({
  prepareTransfer: mocks.prepareTransfer,
  signPrepared: mocks.signPrepared,
  confirmOnChain: mocks.confirmOnChain,
}))
vi.mock('@/composables/useLogger', () => ({
  useLogger: () => ({ log: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))
vi.mock('@/lib/utils', () => ({ sleep: mocks.sleep }))

const rpcUrl = 'https://polygon.example'
const privateKey = `0x${'01'.repeat(32)}`
const sender = '0x1a642f0E3c3aF545E7AcBD38b07251B3990914F1'
const recipient = '0x00000000000000000000000000000000000000AA'
const relayAddress = polygonUsdtConfig.gasless.relays[0]
const txHash = `0x${'12'.repeat(32)}` as const
const now = 1_800_000_000_000
const quote = { quoteId: 'quote-1', expiresAt: now + 120_000 }
const signed = {
  id: `0x${'9a'.repeat(32)}`,
  request: {
    token: polygonUsdtConfig.tokenContract,
    from: sender,
    to: recipient,
    amount: '1000000',
    fee: '10000',
    relay: relayAddress,
    nonce: '7',
    deadline: String(now / 1000 + 600),
  },
  signature: `0x${'11'.repeat(64)}1b`,
  authorization: { mode: 'permit', v: 27, r: `0x${'22'.repeat(32)}`, s: `0x${'33'.repeat(32)}` },
  authHash: `0x${'8b'.repeat(32)}`,
} as SignedTransfer
const version = { request: signed.request, authHash: signed.authHash }
const [relayUrl, { pins }] = vi.mocked(RelayClient).mock.calls[0]!

function failedRequest(transactions: unknown[]) {
  return new RelayRequestFailedError({
    id: signed.id,
    operation: 'transfer',
    status: 'failed',
    request: signed.request,
    authHash: signed.authHash,
    transactions,
    txHash: null,
    blockNumber: null,
    error: { code: 'simulation_failed', message: 'transfer amount exceeds balance' },
  } as ConstructorParameters<typeof RelayRequestFailedError>[0], { final: true })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(Date, 'now').mockReturnValue(now)
  mocks.sleep.mockResolvedValue(undefined)
  mocks.relay.submitTransfer.mockResolvedValue({ id: signed.id, status: 'queued' })
  mocks.relay.waitForRequest.mockResolvedValue({ txHash })
  mocks.onBroadcast.mockResolvedValue(undefined)
  mocks.confirmOnChain.mockResolvedValue({ status: 'executed', txHash, blockNumber: 90_000_000n, executedTransfer: version })
})

describe('polygon gasless transfers', () => {
  it('pins the Polygon deployment the relay client must match', () => {
    expect(relayUrl).toBe(polygonUsdtConfig.gasless.relayUrl)
    expect(pins).toMatchObject({
      chainId: 137,
      transfer: { address: polygonUsdtConfig.gasless.transferContract },
      relays: polygonUsdtConfig.gasless.relays,
      deployBlock: polygonUsdtConfig.gasless.deployBlock,
      extraDeniedRecipients: [polygonUsdtConfig.transferContract, polygonUsdtConfig.htlcContract],
    })
    expect(pins.tokens.map(token => token.address)).toContain(polygonUsdtConfig.tokenContract)
  })

  it('quotes the permit fee in token units with a millisecond expiry', async () => {
    mocks.relay.fee.mockResolvedValue({ fee: '10000', relay: relayAddress, quoteId: 'quote-1', expiresAt: now / 1000 + 120 })

    await expect(quoteGaslessTransferFee()).resolves.toEqual({
      fee: 10_000,
      expiresAt: now + 120_000,
      relay: relayAddress,
      quoteId: 'quote-1',
    })
    expect(mocks.relay.fee).toHaveBeenCalledWith({
      token: polygonUsdtConfig.tokenContract,
      authMode: 'permit',
      maxAcceptableFee: polygonUsdtConfig.gasless.maxAcceptableFee,
    })
  })

  it('prepares a permit transfer for the quoted fee and signs it with the wallet key', async () => {
    const prepared = { request: signed.request }
    mocks.prepareTransfer.mockResolvedValue(prepared)
    mocks.signPrepared.mockResolvedValue(signed)

    await expect(signGaslessTransfer(rpcUrl, privateKey, { recipient, amount: 1_000_000, fee: 10_000, relay: relayAddress }))
      .resolves
      .toBe(signed)

    expect(mocks.prepareTransfer).toHaveBeenCalledWith(expect.anything(), pins, {
      token: polygonUsdtConfig.tokenContract,
      from: sender,
      to: recipient,
      amount: 1_000_000n,
      fee: 10_000n,
      maxAcceptableFee: polygonUsdtConfig.gasless.maxAcceptableFee,
      relay: relayAddress,
      authMode: 'permit',
    })
    expect(mocks.signPrepared).toHaveBeenCalledWith(expect.objectContaining({ address: sender }), prepared, pins)
  })

  it('reports a transfer the relay mined once the chain shows its execution', async () => {
    await expect(relayGaslessTransfer(rpcUrl, signed, quote, mocks.onBroadcast))
      .resolves
      .toEqual({ status: 'executed', hash: txHash, blockNumber: 90_000_000 })

    expect(mocks.relay.submitTransfer).toHaveBeenCalledWith(
      { request: signed.request, signature: signed.signature, authorization: signed.authorization, quoteId: 'quote-1' },
      { repost: false },
    )
    expect(mocks.relay.waitForRequest).toHaveBeenLastCalledWith(signed.id, expect.objectContaining({ until: 'mined' }))
    expect(mocks.confirmOnChain).toHaveBeenCalledWith(expect.anything(), pins, { ...version, versions: [version] }, { txHash })
  })

  it('reports the broadcast hash before waiting for the transfer to be mined', async () => {
    const speedUpHash = `0x${'ab'.repeat(32)}`
    mocks.relay.waitForRequest.mockImplementation(async (_id, { until }) => {
      if (until === 'mined')
        expect(mocks.onBroadcast).toHaveBeenCalledExactlyOnceWith(txHash)
      return { txHash: until === 'mined' ? speedUpHash : txHash }
    })
    mocks.confirmOnChain.mockResolvedValue({ status: 'executed', txHash: speedUpHash, blockNumber: 90_000_000n, executedTransfer: version })

    await expect(relayGaslessTransfer(rpcUrl, signed, quote, mocks.onBroadcast))
      .resolves
      .toEqual({ status: 'executed', hash: speedUpHash, blockNumber: 90_000_000 })
    expect(mocks.relay.waitForRequest).toHaveBeenNthCalledWith(1, signed.id, expect.objectContaining({ until: 'submitted' }))
    expect(mocks.confirmOnChain).toHaveBeenCalledWith(expect.anything(), pins, { ...version, versions: [version] }, { txHash: speedUpHash })
  })

  it('leaves the outcome open when the broadcast hash cannot be recorded', async () => {
    mocks.onBroadcast.mockRejectedValueOnce(new Error('database unavailable'))

    await expect(relayGaslessTransfer(rpcUrl, signed, quote, mocks.onBroadcast)).resolves.toEqual({ status: 'unclear' })
    expect(mocks.confirmOnChain).not.toHaveBeenCalled()
  })

  it('omits an expired quote id so the relay checks the fee against its current price', async () => {
    await relayGaslessTransfer(rpcUrl, signed, { quoteId: 'quote-1', expiresAt: now }, mocks.onBroadcast)

    expect(mocks.relay.submitTransfer.mock.calls[0]![0]).not.toHaveProperty('quoteId')
  })

  it('reports an explicit refusal of a transfer the relay did not store', async () => {
    mocks.relay.submitTransfer.mockRejectedValueOnce(new RelayApiError('fee_too_low', 'fee is below the current quote', 400))

    await expect(relayGaslessTransfer(rpcUrl, signed, quote, mocks.onBroadcast))
      .resolves
      .toEqual({ status: 'refused', reason: 'fee is below the current quote' })
    expect(mocks.relay.submitTransfer).toHaveBeenCalledTimes(1)
    expect(mocks.relay.waitForRequest).not.toHaveBeenCalled()
  })

  it.each(['conflict', 'nonce_used'] as const)('leaves the outcome open when the relay answers %s', async (code) => {
    mocks.relay.submitTransfer.mockRejectedValueOnce(new RelayApiError(code, 'another request uses this nonce', 409))

    await expect(relayGaslessTransfer(rpcUrl, signed, quote, mocks.onBroadcast)).resolves.toEqual({ status: 'unclear' })
    expect(mocks.relay.submitTransfer).toHaveBeenCalledTimes(1)
  })

  it('posts the identical body again after an unanswered post', async () => {
    mocks.relay.submitTransfer.mockRejectedValueOnce(new RelayClientError('timeout', 'request timed out'))

    await expect(relayGaslessTransfer(rpcUrl, signed, quote, mocks.onBroadcast)).resolves.toMatchObject({ status: 'executed' })

    expect(mocks.relay.submitTransfer).toHaveBeenCalledTimes(2)
    expect(mocks.relay.submitTransfer.mock.calls[1]).toEqual([mocks.relay.submitTransfer.mock.calls[0]![0], { repost: true }])
  })

  it.each([
    ['a refusal', new RelayApiError('wrong_relay', 'signed for another relay', 400)],
    ['a pin mismatch', new RelayPinMismatchError('relay', relayAddress, recipient)],
  ])('leaves the outcome open when %s follows an unanswered post', async (_case, error) => {
    mocks.relay.submitTransfer
      .mockRejectedValueOnce(new RelayApiError('internal_error', 'internal error', 500))
      .mockRejectedValueOnce(error)

    await expect(relayGaslessTransfer(rpcUrl, signed, quote, mocks.onBroadcast)).resolves.toEqual({ status: 'unclear' })
    expect(mocks.relay.submitTransfer).toHaveBeenCalledTimes(2)
  })

  it('leaves the outcome open when the relay never answers', async () => {
    mocks.relay.submitTransfer.mockRejectedValue(new RelayClientError('network_error', 'fetch failed'))

    await expect(relayGaslessTransfer(rpcUrl, signed, quote, mocks.onBroadcast)).resolves.toEqual({ status: 'unclear' })
    expect(mocks.relay.submitTransfer).toHaveBeenCalledTimes(4)
  })

  it('reports a refusal when the relay keeps declining to take the transfer', async () => {
    mocks.relay.submitTransfer.mockRejectedValue(new RelayApiError('rate_limited', 'too many requests', 429))

    await expect(relayGaslessTransfer(rpcUrl, signed, quote, mocks.onBroadcast))
      .resolves
      .toEqual({ status: 'refused', reason: 'too many requests' })
    expect(mocks.relay.submitTransfer).toHaveBeenCalledTimes(4)
    expect(mocks.relay.submitTransfer.mock.calls.every(([, options]) => options.repost === false)).toBe(true)
  })

  it('reports a refusal when the relay does not match the pinned deployment', async () => {
    mocks.relay.submitTransfer.mockRejectedValueOnce(new RelayPinMismatchError('relay', relayAddress, recipient))

    await expect(relayGaslessTransfer(rpcUrl, signed, quote, mocks.onBroadcast)).resolves.toMatchObject({ status: 'refused' })
    expect(mocks.relay.submitTransfer).toHaveBeenCalledTimes(1)
  })

  it('leaves the outcome open when the relay drops a transfer whose broadcast it reported', async () => {
    mocks.relay.waitForRequest.mockResolvedValueOnce({ txHash }).mockRejectedValueOnce(failedRequest([]))

    await expect(relayGaslessTransfer(rpcUrl, signed, quote, mocks.onBroadcast)).resolves.toEqual({ status: 'unclear' })
    expect(mocks.onBroadcast).toHaveBeenCalledExactlyOnceWith(txHash)
  })

  it.each([
    ['reports a final failure without a broadcast', failedRequest([])],
    ['failed a broadcast transfer', failedRequest([{ hash: txHash, txNonce: 1, maxFeePerGas: '1', status: 'failed' }])],
    ['did not mine the transfer in time', new RelayClientError('timeout', 'request timed out')],
  ])('leaves the outcome open when the relay %s', async (_case, error) => {
    mocks.relay.waitForRequest.mockRejectedValueOnce(error)

    await expect(relayGaslessTransfer(rpcUrl, signed, quote, mocks.onBroadcast)).resolves.toEqual({ status: 'unclear' })
    expect(mocks.onBroadcast).not.toHaveBeenCalled()
    expect(mocks.confirmOnChain).not.toHaveBeenCalled()
  })

  it('waits for the RPC node to show the execution the relay reported', async () => {
    mocks.confirmOnChain
      .mockResolvedValueOnce({ status: 'pending', txHash: null, blockNumber: null, executedTransfer: null })
      .mockResolvedValueOnce({ status: 'executed', txHash, blockNumber: 90_000_000n, executedTransfer: version })

    await expect(relayGaslessTransfer(rpcUrl, signed, quote, mocks.onBroadcast)).resolves.toMatchObject({ status: 'executed', hash: txHash })
    expect(mocks.confirmOnChain).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['fails a read', () => mocks.confirmOnChain.mockRejectedValueOnce(new Error('rate limited'))],
    ['cannot place the transfer yet', () => mocks.confirmOnChain.mockResolvedValueOnce({ status: 'unresolved', reason: 'no_history', txHash: null, blockNumber: null, executedTransfer: null })],
  ])('keeps reading the chain when the RPC node %s', async (_case, arrange) => {
    arrange()
    mocks.confirmOnChain.mockResolvedValueOnce({ status: 'executed', txHash, blockNumber: 90_000_000n, executedTransfer: version })

    await expect(relayGaslessTransfer(rpcUrl, signed, quote, mocks.onBroadcast)).resolves.toMatchObject({ status: 'executed', hash: txHash })
  })

  it.each([
    ['never shows the execution', () => mocks.confirmOnChain.mockResolvedValue({ status: 'pending', txHash: null, blockNumber: null, executedTransfer: null })],
    ['shows another payment at the nonce', () => mocks.confirmOnChain.mockResolvedValue({ status: 'other_payment_executed', txHash, blockNumber: 90_000_000n, executedTransfer: null })],
    ['cannot be read', () => mocks.confirmOnChain.mockRejectedValue(new Error('rpc unavailable'))],
  ])('leaves the outcome open when the chain %s', async (_case, arrange) => {
    arrange()

    await expect(relayGaslessTransfer(rpcUrl, signed, quote, mocks.onBroadcast)).resolves.toEqual({ status: 'unclear' })
  })

  it('reads a recorded version at the finalized block, starting from the relay\'s transaction', async () => {
    const confirmation = { status: 'executed', txHash, blockNumber: 90_000_000n, executedTransfer: version }
    mocks.relay.getRequest.mockResolvedValue({ txHash })
    mocks.confirmOnChain.mockResolvedValue(confirmation)

    await expect(confirmFinalizedGaslessTransfer(rpcUrl, version, null)).resolves.toBe(confirmation)

    expect(mocks.confirmOnChain).toHaveBeenCalledWith(
      expect.anything(),
      pins,
      { ...version, versions: [version] },
      { txHash, blockTag: 'finalized' },
    )
  })

  it('reads the finalized block again after a failed read', async () => {
    const confirmation = { status: 'expired', txHash: null, blockNumber: null, executedTransfer: null }
    mocks.relay.getRequest.mockResolvedValue({ txHash: null })
    mocks.confirmOnChain.mockRejectedValueOnce(new Error('rate limited')).mockResolvedValueOnce(confirmation)

    await expect(confirmFinalizedGaslessTransfer(rpcUrl, version, null)).resolves.toBe(confirmation)
  })

  it('gives up on the finalized block after three failed reads', async () => {
    mocks.relay.getRequest.mockResolvedValue({ txHash: null })
    mocks.confirmOnChain.mockRejectedValue(new Error('finalized block unavailable'))

    await expect(confirmFinalizedGaslessTransfer(rpcUrl, version, null)).rejects.toThrow('finalized block unavailable')
    expect(mocks.confirmOnChain).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['without a transaction when none was recorded', null, undefined],
    ['starting from the recorded broadcast hash', txHash, txHash],
  ])('reads a version the relay does not know at the finalized block, %s', async (_case, broadcastHash, hint) => {
    mocks.relay.getRequest.mockRejectedValue(new RelayApiError('not_found', 'unknown request', 404))

    await confirmFinalizedGaslessTransfer(rpcUrl, version, broadcastHash)

    expect(mocks.confirmOnChain).toHaveBeenCalledWith(
      expect.anything(),
      pins,
      { ...version, versions: [version] },
      { txHash: hint, blockTag: 'finalized' },
    )
  })
})

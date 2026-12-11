import type { Address, Hex, TransferVersion } from '@nimiq/gasless-sdk/core'
import type { OnChainConfirmation, SignedTransfer } from '@nimiq/gasless-sdk/viem'
import type { PolygonTransferFeeSnapshot, PolygonTransferQuote } from '@/lib/polygon/types'
import { buildSubmitTransferBody, definePins, POLYGON_TOKENS, transferDigestFromAuthHash } from '@nimiq/gasless-sdk/core'
import { RelayApiError, RelayClient, RelayClientError } from '@nimiq/gasless-sdk/relay'
import { confirmOnChain, prepareTransfer, signPrepared } from '@nimiq/gasless-sdk/viem'
import { createClient, http } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { useLogger } from '@/composables/useLogger'
import { polygonUsdtConfig } from '@/lib/polygon/config'
import { sleep } from '@/lib/utils'

export type GaslessTransferResult
  = | { status: 'executed', hash: string, blockNumber: number }
    | { status: 'refused', reason: string }
    | { status: 'unclear' }

const MAX_SUBMIT_ATTEMPTS = 4
const MINED_TIMEOUT_MS = 2 * 60_000
const MAX_INCLUSION_READS = 8
const MAX_FINALIZED_READS = 3
const READ_INTERVAL_MS = 2_000

const logger = useLogger('polygon-gasless')
const { gasless } = polygonUsdtConfig

const pins = definePins({
  chainId: polygonUsdtConfig.networkId,
  transfer: gasless.transferContract,
  relays: gasless.relays,
  tokens: POLYGON_TOKENS,
  deployBlock: gasless.deployBlock,
  extraDeniedRecipients: [polygonUsdtConfig.transferContract, polygonUsdtConfig.htlcContract],
})
const relay = new RelayClient(gasless.relayUrl, { pins })

// The SDK's on-chain checks poll by themselves and expect a refused read of old state to fail at once.
function createRpcClient(rpcUrl: string) {
  return createClient({ transport: http(rpcUrl, { retryCount: 0 }) })
}

export async function quoteGaslessTransferFee(): Promise<PolygonTransferFeeSnapshot> {
  const quote = await relay.fee({
    token: polygonUsdtConfig.tokenContract,
    authMode: 'permit',
    maxAcceptableFee: gasless.maxAcceptableFee,
  })
  return {
    fee: Number(quote.fee),
    expiresAt: quote.expiresAt * 1000,
    relay: quote.relay,
    quoteId: quote.quoteId,
  }
}

export async function signGaslessTransfer(
  rpcUrl: string,
  privateKey: string,
  quote: Pick<PolygonTransferQuote, 'recipient' | 'amount' | 'fee' | 'relay'>,
) {
  const account = privateKeyToAccount(privateKey as Hex)
  const prepared = await prepareTransfer(createRpcClient(rpcUrl), pins, {
    token: polygonUsdtConfig.tokenContract,
    from: account.address,
    to: quote.recipient as Address,
    amount: BigInt(quote.amount),
    fee: BigInt(quote.fee),
    maxAcceptableFee: gasless.maxAcceptableFee,
    relay: quote.relay as Address,
    authMode: 'permit',
  })
  return signPrepared(account, prepared, pins)
}

async function submitGaslessTransfer(
  signed: SignedTransfer,
  quote: Pick<PolygonTransferQuote, 'quoteId' | 'expiresAt'>,
): Promise<{ status: 'accepted' } | Exclude<GaslessTransferResult, { status: 'executed' }>> {
  const body = buildSubmitTransferBody({
    request: signed.request,
    signature: signed.signature,
    authorization: signed.authorization,
    ...(quote.expiresAt > Date.now() ? { quoteId: quote.quoteId } : {}),
  })

  let possiblyStored = false
  for (let attempt = 1; ; attempt++) {
    try {
      await relay.submitTransfer(body, { repost: possiblyStored })
      return { status: 'accepted' }
    }
    catch (error) {
      logger.error('Gasless relay did not accept the transfer', error, { id: signed.id, attempt })
      if (error instanceof RelayApiError && (error.code === 'conflict' || error.code === 'nonce_used'))
        return { status: 'unclear' }

      const isUnanswered = error instanceof RelayApiError
        ? error.code === 'internal_error'
        : error instanceof RelayClientError && error.code !== 'pin_mismatch'
      possiblyStored ||= isUnanswered
      const canPostAgain = isUnanswered || (error instanceof RelayApiError && error.retryable)
      if (!canPostAgain || attempt >= MAX_SUBMIT_ATTEMPTS) {
        return possiblyStored
          ? { status: 'unclear' }
          : { status: 'refused', reason: error instanceof Error ? error.message : String(error) }
      }
      await sleep(1_000 * attempt)
    }
  }
}

export async function relayGaslessTransfer(
  rpcUrl: string,
  signed: SignedTransfer,
  quote: Pick<PolygonTransferQuote, 'quoteId' | 'expiresAt'>,
  onBroadcast: (hash: string) => Promise<void>,
): Promise<GaslessTransferResult> {
  const submission = await submitGaslessTransfer(signed, quote)
  if (submission.status !== 'accepted')
    return submission

  const minedBy = Date.now() + MINED_TIMEOUT_MS
  let txHash: Hex | null = null
  try {
    txHash = (await relay.waitForRequest(signed.id, { until: 'submitted', timeoutMs: MINED_TIMEOUT_MS })).txHash
    if (txHash)
      await onBroadcast(txHash)
    txHash = (await relay.waitForRequest(signed.id, { until: 'mined', timeoutMs: Math.max(minedBy - Date.now(), 1) })).txHash
  }
  catch (error) {
    logger.error('Failed to follow the gasless transfer until it was mined', error, { id: signed.id })
    return { status: 'unclear' }
  }

  const version: TransferVersion = { request: signed.request, authHash: signed.authHash }
  const client = createRpcClient(rpcUrl)
  for (let read = 1; read <= MAX_INCLUSION_READS; read++) {
    const confirmation = await confirmOnChain(client, pins, { ...version, versions: [version] }, { txHash: txHash ?? undefined })
      .catch((error) => {
        logger.error('Failed to confirm gasless transfer on-chain', error, { id: signed.id, txHash, read })
        return null
      })
    if (confirmation?.status === 'executed' && confirmation.txHash && confirmation.blockNumber !== null)
      return { status: 'executed', hash: confirmation.txHash, blockNumber: Number(confirmation.blockNumber) }
    if (confirmation && confirmation.status !== 'pending' && confirmation.status !== 'unresolved')
      break
    await sleep(READ_INTERVAL_MS)
  }
  return { status: 'unclear' }
}

export async function confirmFinalizedGaslessTransfer(
  rpcUrl: string,
  version: TransferVersion,
  broadcastHash: string | null,
): Promise<OnChainConfirmation> {
  const id = transferDigestFromAuthHash(pins.chainId, pins.transfer.address, version.request, version.authHash)
  const reportedHash = await relay.getRequest(id).then(state => state.txHash, (error) => {
    logger.error('Gasless relay does not report the transfer', error, { id })
    return null
  })
  const txHash = reportedHash ?? broadcastHash as Hex | null
  const client = createRpcClient(rpcUrl)
  for (let read = 1; ; read++) {
    try {
      return await confirmOnChain(client, pins, { ...version, versions: [version] }, { txHash: txHash ?? undefined, blockTag: 'finalized' })
    }
    catch (error) {
      if (read >= MAX_FINALIZED_READS)
        throw error
      logger.error('Failed to read the finalized gasless transfer outcome', error, { id, read })
      await sleep(READ_INTERVAL_MS)
    }
  }
}

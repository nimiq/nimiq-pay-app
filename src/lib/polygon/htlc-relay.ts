import type { HDNodeWallet } from 'ethers/wallet'
import type { PolygonHtlcFeeSnapshot } from './types'
import { i18n } from '@/i18n/i18n-setup'

export interface PolygonRelayCallbacks {
  beforeRelay?: () => Promise<void>
  beforeBroadcast?: (hash: string) => Promise<void>
  onReplaced?: (oldHash: string, newHash: string) => Promise<void>
}

export interface PolygonRelayOutcome {
  hash: string
  status: 'mined' | 'pending' | 'rejected'
}

export class PolygonRelayRejectedError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'PolygonRelayRejectedError'
  }
}

export const isPolygonHtlcRelayAvailable: boolean = false

export async function fetchPolygonHtlcFeeSnapshot(): Promise<PolygonHtlcFeeSnapshot> {
  throw new PolygonRelayRejectedError(i18n.t('Lightning payments with USDT are temporarily unavailable.'))
}

export async function relayHtlcTransaction(
  _wallet: HDNodeWallet,
  _data: string,
  _callbacks: PolygonRelayCallbacks,
): Promise<PolygonRelayOutcome> {
  throw new PolygonRelayRejectedError(i18n.t('Lightning payments with USDT are temporarily unavailable.'))
}

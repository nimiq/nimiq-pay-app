import type { Provider } from 'ethers'

export interface RpcLikeError extends Error {
  code?: number | string
  error?: {
    code?: number | string
    message?: string
    data?: {
      code?: number | string
      details?: {
        latestBlock?: number
        finalizedBlock?: number
      }
    }
  }
  info?: {
    error?: {
      code?: number | string
      message?: string
      data?: {
        code?: number | string
        details?: {
          latestBlock?: number
          finalizedBlock?: number
        }
      }
    }
    responseBody?: string
    responseStatus?: string | number
  }
}

export interface PolygonTransferQuote {
  amount: number
  recipient: string
  transfer: string
  fee: number
  totalDebit: number
  maxSendable: number
  expiresAt: number
  relay: string
  quoteId: string
}

export interface PolygonTransferFeeSnapshot {
  fee: number
  expiresAt: number
  relay: string
  quoteId: string
}

export interface PolygonHtlcFeeSnapshot {
  fee: number
  expiresAt: number
}

export interface RegisteredPoolAddressOptions {
  provider: Provider
  registryAddress: string
  tokenAddress: string
}

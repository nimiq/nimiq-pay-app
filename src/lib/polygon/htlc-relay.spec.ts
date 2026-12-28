import type { HDNodeWallet } from 'ethers/wallet'
import { describe, expect, it, vi } from 'vitest'
import { fetchPolygonHtlcFeeSnapshot, isPolygonHtlcRelayAvailable, PolygonRelayRejectedError, relayHtlcTransaction } from './htlc-relay'

vi.mock('@/i18n/i18n-setup', () => ({ i18n: { t: (text: string) => text } }))

describe('polygon HTLC relay', () => {
  it('is unavailable', () => {
    expect(isPolygonHtlcRelayAvailable).toBe(false)
  })

  it('rejects fee quotes as unavailable', async () => {
    const quote = fetchPolygonHtlcFeeSnapshot()

    await expect(quote).rejects.toBeInstanceOf(PolygonRelayRejectedError)
    await expect(quote).rejects.toThrow('Lightning payments with USDT are temporarily unavailable.')
  })

  it('rejects a relay before running any callback', async () => {
    const callbacks = { beforeRelay: vi.fn(), beforeBroadcast: vi.fn(), onReplaced: vi.fn() }
    const relay = relayHtlcTransaction({} as HDNodeWallet, '0x', callbacks)

    await expect(relay).rejects.toBeInstanceOf(PolygonRelayRejectedError)
    await expect(relay).rejects.toThrow('Lightning payments with USDT are temporarily unavailable.')
    expect(callbacks.beforeRelay).not.toHaveBeenCalled()
    expect(callbacks.beforeBroadcast).not.toHaveBeenCalled()
    expect(callbacks.onReplaced).not.toHaveBeenCalled()
  })
})

import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { usePoints } from './points'

const enabled = ref(false)
const api = vi.hoisted(() => ({
  getStatus: vi.fn(async () => ({ data: { campaign_running: true }, hasError: false })),
  getBalance: vi.fn(async () => ({ data: { balance: 100 }, hasError: false })),
  getReferralInfo: vi.fn(async () => ({ data: { claims_remaining: 1 }, hasError: false })),
  claimReferral: vi.fn(),
}))

vi.mock('@/composables/useApi', () => ({ usePointsApi: () => api }))
vi.mock('@/composables/useLogger', () => ({ useLogger: () => ({ error: vi.fn() }) }))
vi.mock('@/composables/useToast', () => ({ useToast: () => ({ setToast: vi.fn() }) }))
vi.mock('@/i18n/i18n-setup', () => ({ i18n: { t: (text: string) => text } }))
vi.mock('./app', async () => {
  const { defineStore } = await import('pinia')
  return {
    useApp: defineStore('app', () => ({
      phoneNumber: ref('test'),
      pointsToken: ref('test'),
      referralCode: ref('test'),
    })),
  }
})
vi.mock('@/stores/local-wallet', async () => {
  const { defineStore } = await import('pinia')
  return { useLocalWallet: defineStore('localWallet', () => ({ publicKey: ref(), localAddress: ref() })) }
})
vi.mock('@/stores/feature-flags', async () => {
  const { defineStore } = await import('pinia')
  return { useFeatureFlags: defineStore('featureFlags', () => ({ isCryptocityPointsEnabled: enabled })) }
})
vi.mock('@/stores/transactions', () => ({ useTransactions: vi.fn() }))

describe('points feature flag', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    enabled.value = false
    vi.clearAllMocks()
  })

  it('skips background Points and referral calls while disabled', async () => {
    const points = usePoints()
    await points.updateStatus()
    await points.updatePointsBalance()
    await points.getReferralInfo()
    await points.redeemReferral()

    expect(api.getStatus).not.toHaveBeenCalled()
    expect(api.getBalance).not.toHaveBeenCalled()
    expect(api.getReferralInfo).not.toHaveBeenCalled()
    expect(api.claimReferral).not.toHaveBeenCalled()
  })

  it('loads Points and referral data when enabled', async () => {
    const points = usePoints()
    enabled.value = true
    await points.updateStatus()
    await points.updatePointsBalance()
    await points.getReferralInfo()

    expect(api.getStatus).toHaveBeenCalledOnce()
    expect(api.getBalance).toHaveBeenCalledOnce()
    expect(api.getReferralInfo).toHaveBeenCalledOnce()
    expect(points.isCampaignActive).toBe(true)
    expect(points.pointsBalance).toBe(100)
  })
})

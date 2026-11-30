import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'
import { DEFERRED_DEEPLINK_KEY, DEFERRED_DEEPLINK_PAGE_KEY, PAGE_LOAD_ID } from '@/lib/app-resume'

const listeners = vi.hoisted(() => new Map<string, (...args: any[]) => unknown>())
const handleDeepLink = vi.hoisted(() => vi.fn())
const decrypted = ref(false)
const platform = { isWeb: true, hasPin: true, dbExists: false }
const isAppStarting = ref(false)
const isAppInBackground = ref(false)
const refreshFromDb = vi.fn()
const updateTransactionHistory = vi.fn()

enableAutoUnmount(afterEach)

vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn((event: string, handler: (...args: any[]) => unknown) => listeners.set(event, handler)),
    getInfo: vi.fn().mockResolvedValue({ version: 'test', build: '1' }),
  },
}))
vi.mock('@capacitor/core', () => ({ SystemBars: {}, SystemBarsStyle: {} }))
vi.mock('@capacitor/screen-orientation', () => ({ ScreenOrientation: {} }))
vi.mock('@capacitor/status-bar', () => ({ StatusBar: {}, Style: {} }))
vi.mock('@capawesome/capacitor-android-edge-to-edge-support', () => ({ EdgeToEdge: {} }))
vi.mock('@capawesome/capacitor-posthog', () => ({ Posthog: { reloadFeatureFlags: vi.fn().mockResolvedValue(undefined) } }))
vi.mock('@capgo/camera-preview', () => ({ CameraPreview: { stop: vi.fn().mockResolvedValue(undefined) } }))
vi.mock('capacitor-extended-dialog', () => ({ ExtendedDialog: { dismissLoading: vi.fn().mockResolvedValue(undefined) } }))
vi.mock('@ionic/vue', () => ({
  IonApp: defineComponent({ template: '<div><slot /></div>' }),
  IonFab: defineComponent({ template: '<div><slot /></div>' }),
  IonFabButton: defineComponent({ template: '<button><slot /></button>' }),
  IonIcon: defineComponent({ template: '<i />' }),
  IonRouterOutlet: defineComponent({ template: '<div />' }),
}))
vi.mock('vue-router', () => ({ useRouter: () => ({ go: vi.fn() }) }))
vi.mock('@/components/NetworkOverrideBadge.vue', () => ({ default: defineComponent({ template: '<div />' }) }))
vi.mock('@/composables/useDecrypt', () => ({ useDecrypt: () => ({ decrypted, hasPin: () => platform.hasPin }) }))
vi.mock('@/composables/useDevice', () => ({ useDevice: () => ({ isWeb: platform.isWeb }) }))
vi.mock('@/composables/useLogger', () => ({
  useLogger: () => ({ log: vi.fn(), error: vi.fn(), forceSaveToFile: vi.fn() }),
}))
vi.mock('@/composables/useModal', () => ({ Modal: {}, useModal: () => ({ showModal: vi.fn() }) }))
vi.mock('@/composables/useApi', () => ({
  useRemoteSignerApi: () => ({ getStatus: vi.fn().mockResolvedValue({ hasError: true }) }),
}))
vi.mock('@/lib/analytics', () => ({ trackCurrentAppOpen: vi.fn() }))
vi.mock('@/lib/deep-link', () => ({ handleDeepLink }))
vi.mock('@/lib/index', () => ({ isDev: false }))
vi.mock('@/lib/mock-mode', () => ({ isMockEnabled: false }))
vi.mock('@/stores/conn', () => ({ useConn: () => ({ dbExists: platform.dbExists }) }))
vi.mock('@/stores/app', () => ({ useApp: () => ({ reopenMiniAppWebviewAfterResume: ref(false) }) }))
vi.mock('@/stores/feature-flags', () => ({
  useFeatureFlags: () => ({ refreshUsdtMaintenance: vi.fn(), refreshCryptocityPoints: vi.fn() }),
}))
vi.mock('@/stores/locks', () => ({ useLocks: () => ({ isAppStarting, isAppInBackground }) }))
vi.mock('@/stores/nimiq-network', () => ({ useNimiqNetwork: () => ({ height: ref(0), reconnect: vi.fn() }) }))
vi.mock('@/stores/transactions', () => ({ useTransactions: () => ({ refreshFromDb }) }))
vi.mock('@/stores/sync', () => ({ useSync: () => ({ updateTransactionHistory }) }))

beforeEach(() => {
  Object.assign(platform, { isWeb: true, hasPin: true, dbExists: false })
})

async function resumeApp() {
  mount((await import('./App.vue')).default)
  await listeners.get('resume')!()
  await flushPromises()
}

describe('app resume', () => {
  beforeEach(() => {
    listeners.clear()
    refreshFromDb.mockReset()
    updateTransactionHistory.mockReset()
    isAppStarting.value = false
  })

  // Biometric unlock resumes the app on the PIN screen. Loading transactions then reads the
  // wallet address before its keys are loaded, and the failed load leaves the home list empty.
  it('does not load transactions while the wallet is locked', async () => {
    decrypted.value = false

    await resumeApp()

    expect(refreshFromDb).not.toHaveBeenCalled()
    expect(updateTransactionHistory).not.toHaveBeenCalled()
  })

  it('loads cached transactions and syncs history once unlocked', async () => {
    decrypted.value = true

    await resumeApp()

    expect(refreshFromDb).toHaveBeenCalledOnce()
    expect(updateTransactionHistory).toHaveBeenCalledOnce()
  })
})

describe('deep link on a cold start', () => {
  const url = 'nimiqpay://miniapp?url=https%3A%2F%2Fcinima.app'

  async function openDeepLink() {
    mount((await import('./App.vue')).default)
    await listeners.get('appUrlOpen')!({ url })
    await flushPromises()
  }

  beforeEach(() => {
    listeners.clear()
    handleDeepLink.mockReset()
    sessionStorage.clear()
  })

  it.each([
    { isWeb: true, hasPin: true, dbExists: false },
    { isWeb: false, hasPin: false, dbExists: true },
  ])('holds the link for the PIN screen while the wallet is locked (isWeb: $isWeb)', async (wallet) => {
    Object.assign(platform, wallet)
    decrypted.value = false

    await openDeepLink()

    expect(sessionStorage.getItem(DEFERRED_DEEPLINK_KEY)).toBe(url)
    expect(sessionStorage.getItem(DEFERRED_DEEPLINK_PAGE_KEY)).toBe(PAGE_LOAD_ID)
    expect(handleDeepLink).not.toHaveBeenCalled()
  })

  it.each([true, false])('handles the link directly when there is no wallet (isWeb: %s)', async (isWeb) => {
    Object.assign(platform, { isWeb, hasPin: false, dbExists: false })
    decrypted.value = false

    await openDeepLink()

    expect(sessionStorage.getItem(DEFERRED_DEEPLINK_KEY)).toBeNull()
    expect(handleDeepLink).toHaveBeenCalledWith({ url })
  })

  it('handles the link directly once unlocked', async () => {
    decrypted.value = true

    await openDeepLink()

    expect(sessionStorage.getItem(DEFERRED_DEEPLINK_KEY)).toBeNull()
    expect(handleDeepLink).toHaveBeenCalledWith({ url })
  })
})

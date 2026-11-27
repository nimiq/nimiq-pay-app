import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { defineComponent, ref, watch } from 'vue'
import { DEFERRED_DEEPLINK_HELD_AT_KEY, DEFERRED_DEEPLINK_KEY, DEFERRED_DEEPLINK_MAX_AGE_MS, DEFERRED_DEEPLINK_PAGE_KEY, PAGE_LOAD_ID } from '@/lib/app-resume'

const listeners = vi.hoisted(() => new Map<string, (...args: any[]) => unknown>())
const handleDeepLink = vi.hoisted(() => vi.fn())
const decrypted = ref(false)
const platform = { isWeb: true, hasPin: true, dbExists: false }
const isAppStarting = ref(false)
const isAppInBackground = ref(false)
const refreshFromDb = vi.fn()
const updateTransactionHistory = vi.fn()
const minimizeApp = vi.hoisted(() => vi.fn())
const reloadFlags = vi.fn()
const reloadsPage = vi.hoisted(() => vi.fn(() => false))
const canGoBack = vi.fn(() => false)
const topModal = vi.fn()
const topAlert = vi.fn()

enableAutoUnmount(afterEach)

vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn((event: string, handler: (...args: any[]) => unknown) => listeners.set(event, handler)),
    getInfo: vi.fn().mockResolvedValue({ version: 'test', build: '1' }),
    minimizeApp,
  },
}))
vi.mock('@capacitor/core', () => ({ SystemBars: {}, SystemBarsStyle: {} }))
vi.mock('@capacitor/screen-orientation', () => ({ ScreenOrientation: {} }))
vi.mock('@capacitor/status-bar', () => ({ StatusBar: {}, Style: {} }))
vi.mock('@capawesome/capacitor-android-edge-to-edge-support', () => ({ EdgeToEdge: {} }))
vi.mock('@capawesome/capacitor-posthog', () => ({ Posthog: { reloadFeatureFlags: vi.fn().mockResolvedValue(undefined) } }))
vi.mock('@capgo/camera-preview', () => ({ CameraPreview: { stop: vi.fn().mockResolvedValue(undefined) } }))
vi.mock('capacitor-extended-dialog', () => ({ ExtendedDialog: { dismissLoading: vi.fn().mockResolvedValue(undefined) } }))
vi.mock('@ionic/vue', async importOriginal => ({
  useBackButton: (await importOriginal<typeof import('@ionic/vue')>()).useBackButton,
  useIonRouter: () => ({ canGoBack }),
  modalController: { getTop: topModal },
  alertController: { getTop: topAlert },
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
vi.mock('@/lib/app-resume', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/app-resume')>(),
  shouldReloadAppAfterBackground: reloadsPage,
}))
vi.mock('@/lib/deep-link', () => ({ handleDeepLink }))
vi.mock('@/lib/index', () => ({ isDev: false }))
vi.mock('@/lib/mock-mode', () => ({ isMockEnabled: false }))
vi.mock('@/stores/conn', () => ({ useConn: () => ({ dbExists: platform.dbExists }) }))
vi.mock('@/stores/app', () => ({ useApp: () => ({ reopenMiniAppWebviewAfterResume: ref(false) }) }))
vi.mock('@/stores/feature-flags', () => ({
  useFeatureFlags: () => ({ refreshUsdtMaintenance: vi.fn(), refreshCryptocityPoints: vi.fn(), reloadFlags }),
}))
vi.mock('@/stores/locks', () => ({ useLocks: () => ({ isAppStarting, isAppInBackground }) }))
vi.mock('@/stores/nimiq-network', () => ({ useNimiqNetwork: () => ({ height: ref(0), reconnect: vi.fn() }) }))
vi.mock('@/stores/transactions', () => ({ useTransactions: () => ({ refreshFromDb }) }))
vi.mock('@/stores/sync', () => ({ useSync: () => ({ updateTransactionHistory }) }))
vi.mock('@/composables/useMiniAppHost', () => ({ closeActiveMiniApp: vi.fn(async () => undefined), getActiveMiniAppSession: () => undefined, hideActiveMiniApp: vi.fn() }))
vi.mock('@/composables/useMiniAppSession', () => ({ clearSession: vi.fn(async () => undefined), saveSession: vi.fn() }))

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

describe('feature flags on resume', () => {
  beforeEach(async () => {
    listeners.clear()
    reloadFlags.mockReset()
    sessionStorage.clear()
    decrypted.value = true
    isAppStarting.value = false
    isAppInBackground.value = true
    refreshFromDb.mockReset().mockReturnValue(new Promise(() => {}))
    mount((await import('./App.vue')).default)
    await flushPromises()
  })

  afterEach(() => {
    reloadsPage.mockReturnValue(false)
    refreshFromDb.mockReset()
  })

  it('reloads the flags before Home sees the app in front, as Home\'s tick would reload them first', async () => {
    let reloadsWhenInFront = -1
    watch(isAppInBackground, (background) => {
      if (!background)
        reloadsWhenInFront = reloadFlags.mock.calls.length
    })
    void listeners.get('resume')!()
    await flushPromises()
    expect(reloadsWhenInFront).toBe(1)
    expect(reloadFlags).toHaveBeenCalledExactlyOnceWith({ force: true })
  })

  it('reloads nothing while the app is still starting', async () => {
    isAppStarting.value = true
    void listeners.get('resume')!()
    await flushPromises()
    expect(reloadFlags).not.toHaveBeenCalled()
  })

  it('has the page a long background reloads make the flag reload that resume skipped', async () => {
    reloadsPage.mockReturnValue(true)
    await listeners.get('resume')!()
    await flushPromises()
    expect(reloadFlags).not.toHaveBeenCalled()
    mount((await import('./App.vue')).default)
    await flushPromises()
    expect(reloadFlags).toHaveBeenCalledExactlyOnceWith({ force: true })
    mount((await import('./App.vue')).default)
    await flushPromises()
    expect(reloadFlags).toHaveBeenCalledOnce()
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
    const heldAfter = Date.now()

    await openDeepLink()

    expect(sessionStorage.getItem(DEFERRED_DEEPLINK_KEY)).toBe(url)
    expect(sessionStorage.getItem(DEFERRED_DEEPLINK_PAGE_KEY)).toBe(PAGE_LOAD_ID)
    expect(Number(sessionStorage.getItem(DEFERRED_DEEPLINK_HELD_AT_KEY))).toBeGreaterThanOrEqual(heldAfter)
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

describe('held deep link on resume', () => {
  const url = 'nimiqpay://miniapp?url=https%3A%2F%2Fcinima.app'

  function holdDeepLink(heldAgoMs: number) {
    sessionStorage.setItem(DEFERRED_DEEPLINK_KEY, url)
    sessionStorage.setItem(DEFERRED_DEEPLINK_PAGE_KEY, PAGE_LOAD_ID)
    sessionStorage.setItem(DEFERRED_DEEPLINK_HELD_AT_KEY, String(Date.now() - heldAgoMs))
  }

  beforeEach(() => {
    listeners.clear()
    handleDeepLink.mockReset()
    sessionStorage.clear()
    isAppStarting.value = false
    decrypted.value = true
  })

  it('opens a link held for less than the max age', async () => {
    holdDeepLink(DEFERRED_DEEPLINK_MAX_AGE_MS - 60_000)

    await resumeApp()

    expect(handleDeepLink).toHaveBeenCalledExactlyOnceWith({ url })
    expect(sessionStorage).toHaveLength(0)
  })

  it('drops a link held for more than the max age', async () => {
    holdDeepLink(DEFERRED_DEEPLINK_MAX_AGE_MS + 60_000)

    await resumeApp()

    expect(handleDeepLink).not.toHaveBeenCalled()
    expect(sessionStorage).toHaveLength(0)
  })
})

describe('hardware back button', () => {
  type BackHandler = (processNextHandler: () => void) => void

  function pressHardwareBack() {
    const handlers: { priority: number, handler: BackHandler }[] = []
    document.dispatchEvent(new CustomEvent('ionBackButton', {
      detail: { register: (priority: number, handler: BackHandler) => handlers.push({ priority, handler }) },
    }))
    handlers.sort((a, b) => b.priority - a.priority)
    const processNextHandler = () => handlers.shift()?.handler(processNextHandler)
    processNextHandler()
    return flushPromises()
  }

  function registerBackHandler(priority: number, handler: BackHandler) {
    const callback = (ev: Event) => (ev as CustomEvent).detail.register(priority, handler)
    document.addEventListener('ionBackButton', callback)
    onTestFinished(() => document.removeEventListener('ionBackButton', callback))
  }

  beforeEach(async () => {
    minimizeApp.mockReset()
    canGoBack.mockReturnValue(false)
    topModal.mockResolvedValue(undefined)
    topAlert.mockResolvedValue(undefined)
    mount((await import('./App.vue')).default)
  })

  it('minimizes the app at the root page', async () => {
    await pressHardwareBack()

    expect(minimizeApp).toHaveBeenCalledOnce()
  })

  it('does not minimize while the router can go back', async () => {
    canGoBack.mockReturnValue(true)

    await pressHardwareBack()

    expect(minimizeApp).not.toHaveBeenCalled()
  })

  it.each([100, 101])('does not minimize while an overlay or flow handler (priority %i) consumes the press', async (priority) => {
    const overlayHandler = vi.fn()
    registerBackHandler(priority, overlayHandler)

    await pressHardwareBack()

    expect(overlayHandler).toHaveBeenCalledOnce()
    expect(minimizeApp).not.toHaveBeenCalled()
  })

  it('minimizes when the router handler passes the press on at the root page', async () => {
    registerBackHandler(0, processNextHandler => processNextHandler())

    await pressHardwareBack()

    expect(minimizeApp).toHaveBeenCalledOnce()
  })

  it.each([
    ['a modal', topModal],
    ['an alert', topAlert],
  ])('does not minimize while %s is open and no overlay handler took the press', async (_, getTop) => {
    getTop.mockResolvedValue({})
    registerBackHandler(0, processNextHandler => processNextHandler())

    await pressHardwareBack()

    expect(minimizeApp).not.toHaveBeenCalled()
  })
})

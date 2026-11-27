import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { watch } from 'vue'

const mocks = await vi.hoisted(async () => {
  const { ref } = await import('vue')
  return {
    handlers: {} as Record<string, () => Promise<void>>,
    locks: { isAppStarting: ref(false), isAppInBackground: ref(true) },
    decrypted: ref(false),
    height: ref(0),
    reloadFlags: vi.fn(),
    refreshFromDb: vi.fn(),
    reloadsPage: vi.fn(() => false),
    reopenMiniApp: ref(false),
  }
})

const Slot = { render(this: { $slots: { default?: () => unknown } }) {
  return this.$slots.default?.()
} }

vi.mock('@capacitor/app', () => ({ App: {
  addListener: (name: string, handler: () => Promise<void>) => {
    mocks.handlers[name] = handler
  },
  getInfo: async () => ({ version: '1', build: '1' }),
} }))
vi.mock('@capacitor/core', () => ({ SystemBars: { setStyle: vi.fn() }, SystemBarsStyle: { Light: 'LIGHT' } }))
vi.mock('@capacitor/screen-orientation', () => ({ ScreenOrientation: { lock: vi.fn() } }))
vi.mock('@capacitor/status-bar', () => ({ StatusBar: { setBackgroundColor: vi.fn(), setStyle: vi.fn() }, Style: { Light: 'LIGHT' } }))
vi.mock('@capawesome/capacitor-android-edge-to-edge-support', () => ({ EdgeToEdge: {} }))
vi.mock('@capgo/camera-preview', () => ({ CameraPreview: { stop: vi.fn() } }))
vi.mock('@ionic/vue', () => ({ IonApp: Slot, IonFab: Slot, IonFabButton: Slot, IonIcon: Slot, IonRouterOutlet: Slot }))
vi.mock('@vueuse/core', async original => ({ ...await original<object>(), onLongPress: vi.fn() }))
vi.mock('capacitor-extended-dialog', () => ({ ExtendedDialog: { dismissLoading: async () => undefined } }))
vi.mock('ionicons/icons', () => ({ bugOutline: 'bug' }))
vi.mock('vue-router', () => ({ useRouter: () => ({ go: vi.fn() }) }))
vi.mock('@/components/NetworkOverrideBadge.vue', () => ({ default: Slot }))
vi.mock('@/composables/useDecrypt', () => ({ useDecrypt: () => ({ decrypted: mocks.decrypted }) }))
vi.mock('@/composables/useDevice', () => ({ useDevice: () => ({ isWeb: true }) }))
vi.mock('@/composables/useLogger', () => ({ useLogger: () => ({ log: vi.fn(), error: vi.fn(), forceSaveToFile: vi.fn() }) }))
vi.mock('@/composables/useModal', () => ({ Modal: { Dev: 'Dev' }, useModal: () => ({ showModal: vi.fn() }) }))
vi.mock('@/lib/analytics', () => ({ trackCurrentAppOpen: vi.fn() }))
vi.mock('@/lib/app-resume', () => ({ DEFERRED_DEEPLINK_KEY: 'deferred', RELOADED_AFTER_BACKGROUND_KEY: 'reloadedAfterBackground', shouldPreserveMiniAppSession: vi.fn(), shouldReloadAppAfterBackground: mocks.reloadsPage }))
vi.mock('@/lib/index', () => ({ isDev: false }))
vi.mock('@/lib/mock-mode', () => ({ isMockEnabled: false }))
vi.mock('@/stores/app', () => ({ useApp: () => ({ reopenMiniAppWebviewAfterResume: mocks.reopenMiniApp }) }))
vi.mock('@/stores/feature-flags', () => ({ useFeatureFlags: () => ({ reloadFlags: mocks.reloadFlags }) }))
vi.mock('@/stores/locks', () => ({ useLocks: () => mocks.locks }))
vi.mock('@/composables/useApi', () => ({ useRemoteSignerApi: () => ({ getStatus: async () => ({ hasError: true }) }) }))
vi.mock('@/stores/nimiq-network', () => ({ useNimiqNetwork: () => ({ height: mocks.height }) }))
vi.mock('@/stores/transactions', () => ({ useTransactions: () => ({ refreshFromDb: mocks.refreshFromDb }) }))
vi.mock('@/stores/sync', () => ({ useSync: () => ({ updateTransactionHistory: vi.fn() }) }))
vi.mock('@/composables/useMiniAppHost', () => ({ closeActiveMiniApp: vi.fn(async () => undefined), getActiveMiniAppSession: () => undefined, hideActiveMiniApp: vi.fn() }))
vi.mock('@/composables/useMiniAppSession', () => ({ clearSession: vi.fn(async () => undefined), saveSession: vi.fn() }))

const { default: App } = await import('./App.vue')

describe('resuming', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    sessionStorage.clear()
    mocks.reloadsPage.mockReturnValue(false)
    mocks.locks.isAppStarting.value = false
    mocks.locks.isAppInBackground.value = true
    mocks.refreshFromDb.mockReturnValue(new Promise(() => {}))
    mount(App)
    await flushPromises()
  })

  it('reloads the flags before Home sees the app in front, as Home\'s tick would reload them first', async () => {
    let reloadsWhenInFront = -1
    watch(mocks.locks.isAppInBackground, (background) => {
      if (!background)
        reloadsWhenInFront = mocks.reloadFlags.mock.calls.length
    })
    void mocks.handlers.resume!()
    await flushPromises()
    expect(reloadsWhenInFront).toBe(1)
    expect(mocks.reloadFlags).toHaveBeenCalledExactlyOnceWith({ force: true })
  })

  it('reloads nothing while the app is still starting', async () => {
    mocks.locks.isAppStarting.value = true
    void mocks.handlers.resume!()
    await flushPromises()
    expect(mocks.reloadFlags).not.toHaveBeenCalled()
  })

  it('has the page a long background reloads make the flag reload that resume skipped', async () => {
    mocks.reloadsPage.mockReturnValue(true)
    await mocks.handlers.resume!()
    await flushPromises()
    expect(mocks.reloadFlags).not.toHaveBeenCalled()
    mount(App)
    await flushPromises()
    expect(mocks.reloadFlags).toHaveBeenCalledExactlyOnceWith({ force: true })
    mount(App)
    await flushPromises()
    expect(mocks.reloadFlags).toHaveBeenCalledOnce()
  })
})

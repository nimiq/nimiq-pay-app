import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { defineComponent, reactive, ref } from 'vue'
import { myAppsPagerPageKey } from '@/lib/my-apps-pager'

const isCryptocityPointsEnabled = ref(false)
const getReferralInfo = vi.fn(async () => ({ data: null, error: null }))
const localNotifications = ref([{ id: 'first', title: 'First notification' }])
const isHomeVisible = ref(false)
const { preferences, promiseWithTimeout, refreshWidgets } = vi.hoisted(() => ({
  preferences: new Map<string, string>(),
  promiseWithTimeout: vi.fn(),
  refreshWidgets: vi.fn(),
}))
const myApps = reactive({ enabled: true, refreshWidgets })

enableAutoUnmount(afterEach)

const slotStub = defineComponent({ template: '<div><slot /></div>' })

vi.mock('@ionic/vue', () => ({
  IonBackdrop: slotStub,
  IonButton: slotStub,
  IonButtons: slotStub,
  IonContent: slotStub,
  IonGrid: slotStub,
  IonHeader: slotStub,
  IonPage: slotStub,
  IonRefresher: defineComponent({ template: '<div data-testid="refresher"><slot /></div>' }),
  IonRefresherContent: slotStub,
  IonRow: slotStub,
  IonToolbar: slotStub,
}))

vi.mock('pinia', () => ({
  storeToRefs: <T>(store: T) => store,
}))

vi.mock('@/components/BackupNotification.vue', () => ({ default: slotStub }))
vi.mock('@/components/icons/cryptocity-logo.vue', () => ({ default: slotStub }))
vi.mock('@/components/icons/menu.vue', () => ({ default: slotStub }))
vi.mock('@/components/LiveChat.vue', () => ({ default: slotStub }))
vi.mock('@/components/LiveChatBadge.vue', () => ({ default: slotStub }))
vi.mock('@/components/NotificationCard.vue', () => ({ default: slotStub }))
vi.mock('@/components/TheHomeAmounts.vue', () => ({ default: slotStub }))
vi.mock('@/components/TheHomeTransactions.vue', () => ({ default: slotStub }))

vi.mock('@/composables/useLogger', () => ({
  useLogger: () => ({ log: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))
vi.mock('@/composables/useMiniAppHost', () => ({ isMiniAppActive: ref(false) }))
vi.mock('@/composables/useModal', () => ({ Modal: {}, useModal: () => ({ showModal: vi.fn() }) }))
vi.mock('@/composables/useNotifications', () => ({
  useNotifications: () => ({
    addLocalNotification: vi.fn(),
    localNotifications,
    removeLocalNotification: vi.fn(),
  }),
}))
vi.mock('@/composables/usePolygonSync', () => ({ usePolygonSync: () => ({ triggerNow: vi.fn() }) }))
vi.mock('@/composables/usePrice', () => ({ toCoins: (value: number) => value }))
vi.mock('@/i18n/i18n-setup', () => ({ i18n: { t: (value: string) => value } }))
vi.mock('@/lib/analytics', () => ({ trackUpdatingConnection: vi.fn() }))
vi.mock('@/lib/flows', () => ({ initializeFlow: vi.fn() }))
vi.mock('@/lib/mock-mode', () => ({ isMockEnabled: false }))
vi.mock('@/lib', () => ({ isMiniAppsEnabled: true }))
vi.mock('@/lib/utils', () => ({ promiseWithTimeout, sleep: vi.fn() }))

vi.mock('@/stores/app', () => ({
  Crypto: { NIM: 'nim' },
  kvPreferences: () => ({
    getItem: async (key: string) => preferences.get(key) ?? null,
    setItem: async (key: string, value: string) => { preferences.set(key, value) },
    removeItem: async (key: string) => { preferences.delete(key) },
  }),
  useApp: () => ({
    phoneNumberVerified: ref(true),
    referralCode: ref(''),
    hasDoneBackup: ref(true),
    showAnimations: ref(false),
    isNimiqAsset: ref(true),
  }),
}))
vi.mock('@/stores/feature-flags', () => ({
  useFeatureFlags: () => ({ isUsdtMaintenanceActive: ref(false), isCryptocityPointsEnabled }),
}))
vi.mock('@/stores/livechat', () => ({
  useLiveChat: () => ({ enabled: ref(false), shown: ref(false), initFromBackground: vi.fn() }),
}))
vi.mock('@/stores/locks', () => ({
  useLocks: () => ({ isUpdatingTransactions: ref(false), isHomeVisible }),
}))
vi.mock('@/stores/my-apps', () => ({ useMyApps: () => myApps }))
vi.mock('@/stores/points', () => ({
  usePoints: () => ({
    pointsBalance: ref(0),
    isCampaignActive: ref(false),
    updatePointsBalance: vi.fn(),
    updateStatus: vi.fn(),
    redeemReferral: vi.fn(),
    getReferralInfo,
  }),
}))
vi.mock('@/stores/remote-signer', () => ({
  useRemoteSigner: () => ({ isRemoteOk: ref(true), hasHtlcExpired: ref(false) }),
}))
vi.mock('@/stores/sync', () => ({
  useSync: () => ({ htlcHistoryChecked: ref(true), htlcCheckHoldStartedAt: ref(undefined) }),
}))
vi.mock('@/stores/transactions', () => ({ useTransactions: () => ({ refreshFromDb: vi.fn() }) }))

describe('homeView notifications', () => {
  it('only requests referral information when the Points flag is enabled', async () => {
    getReferralInfo.mockClear()
    const notifications = localNotifications.value
    localNotifications.value = []
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(0)
    onTestFinished(() => {
      raf.mockRestore()
      localNotifications.value = notifications
    })
    isCryptocityPointsEnabled.value = false
    onTestFinished(() => {
      isCryptocityPointsEnabled.value = false
    })
    const { default: HomeView } = await import('./HomeView.vue')
    mount(HomeView, { global: { mocks: { $t: (value: string) => value, $tc: (value: string) => value } } })
    await flushPromises()

    expect(getReferralInfo).not.toHaveBeenCalled()

    isCryptocityPointsEnabled.value = true
    await flushPromises()

    expect(getReferralInfo).toHaveBeenCalledOnce()
  })

  it('scrolls the notification list element to the first notification on mount', async () => {
    const scrollTo = vi.fn()
    Object.defineProperty(Element.prototype, 'scrollTo', { value: scrollTo, configurable: true })
    onTestFinished(() => {
      Reflect.deleteProperty(Element.prototype, 'scrollTo')
    })
    const errors: unknown[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      try {
        callback(0)
      }
      catch (error) {
        errors.push(error)
      }
      return 0
    })

    vi.stubGlobal('IntersectionObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    })
    onTestFinished(() => {
      vi.unstubAllGlobals()
    })

    const { default: HomeView } = await import('./HomeView.vue')
    mount(HomeView, { global: { mocks: { $t: (value: string) => value, $tc: (value: string) => value } } })
    await flushPromises()

    expect(errors).toEqual([])
    expect(scrollTo).toHaveBeenCalledWith({ left: expect.any(Number), behavior: 'smooth' })
    expect(scrollTo.mock.contexts[0]).toBeInstanceOf(HTMLUListElement)
  })
})

describe('homeView visibility', () => {
  it('stops counting Home as visible while the pager shows My Apps', async () => {
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private readonly callback: IntersectionObserverCallback) {}
      observe(target: Element) {
        this.callback([{ target, isIntersecting: true, time: 1 } as unknown as IntersectionObserverEntry], this as unknown as IntersectionObserver)
      }

      unobserve() {}
      disconnect() {}
    })
    onTestFinished(() => {
      vi.unstubAllGlobals()
    })
    const pagerPage = ref(0)

    const { default: HomeView } = await import('./HomeView.vue')
    mount(HomeView, {
      global: {
        provide: { [myAppsPagerPageKey as symbol]: pagerPage },
        mocks: { $t: (value: string) => value, $tc: (value: string) => value },
      },
    })
    await flushPromises()
    expect(isHomeVisible.value).toBe(true)

    pagerPage.value = 1
    await flushPromises()
    expect(isHomeVisible.value).toBe(false)

    pagerPage.value = 0
    await flushPromises()
    expect(isHomeVisible.value).toBe(true)
  })
})

function stubIntersectionObserver() {
  vi.stubGlobal('IntersectionObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
}

async function mountHome(pagerPage = ref(0)) {
  const { default: HomeView } = await import('./HomeView.vue')
  const wrapper = mount(HomeView, {
    global: {
      provide: { [myAppsPagerPageKey as symbol]: pagerPage },
      mocks: { $t: (value: string) => value, $tc: (value: string) => value },
    },
  })
  await flushPromises()
  return wrapper
}

describe('homeView coach mark', () => {
  it('shows the coach mark until My Apps was visited', async () => {
    stubIntersectionObserver()
    preferences.clear()
    const pagerPage = ref(0)
    const wrapper = await mountHome(pagerPage)
    const coachMark = wrapper.get('[data-testid="my-apps-coach-mark"]')
    expect(coachMark.text()).toBe('Your apps are one swipe awaySwipe left, or tap here.')

    await coachMark.trigger('click')
    expect(pagerPage.value).toBe(1)
    await flushPromises()
    await vi.waitFor(() => expect(wrapper.find('[data-testid="my-apps-coach-mark"]').exists()).toBe(false))
    expect(preferences.get('myAppsVisited')).toBe('true')

    wrapper.unmount()
    const again = await mountHome()
    expect(again.find('[data-testid="my-apps-coach-mark"]').exists()).toBe(false)
  })

  it('shows no coach mark and leaves no room for the page dots while My Apps is off', async () => {
    stubIntersectionObserver()
    preferences.clear()
    myApps.enabled = false
    onTestFinished(() => {
      myApps.enabled = true
    })
    const wrapper = await mountHome()
    expect(wrapper.find('[data-testid="my-apps-coach-mark"]').exists()).toBe(false)
    expect(wrapper.get('.ion-padding').attributes('style')).toBeUndefined()

    myApps.enabled = true
    await flushPromises()
    expect(wrapper.find('[data-testid="my-apps-coach-mark"]').exists()).toBe(true)
    expect(wrapper.get('.ion-padding').attributes('style')).toContain('--padding-bottom: 46px')
  })
})

describe('homeView refresh', () => {
  it('refreshes the widgets through My Apps, and finishes when they fail', async () => {
    stubIntersectionObserver()
    promiseWithTimeout.mockImplementation((promise: Promise<unknown>) => promise)
    refreshWidgets.mockRejectedValueOnce(new Error('offline'))
    const wrapper = await mountHome()
    const complete = vi.fn()

    wrapper.get('[data-testid="refresher"]').element.dispatchEvent(new CustomEvent('ion-refresh', { detail: { complete } }))
    await flushPromises()

    expect(refreshWidgets).toHaveBeenCalledOnce()
    expect(complete).toHaveBeenCalledOnce()
  })
})

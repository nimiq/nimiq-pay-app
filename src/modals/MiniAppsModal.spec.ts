import type { Component } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { defineComponent } from 'vue'
import MiniAppActionsSheet from '@/components/MiniAppActionsSheet.vue'
import { i18n } from '@/i18n/i18n-setup'
import { openingMiniAppUrl } from '@/lib/mini-app-launcher'
import { useMiniApps } from '@/stores/mini-apps'
import MiniAppsModal from './MiniAppsModal.vue'

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })

  return { promise, resolve, reject }
}

function translate(value: string, params: Record<string, unknown> = {}) {
  return Object.entries(params).reduce((text, [key, replacement]) => text.replace(`{${key}}`, String(replacement)), value)
}

function miniAppsResponse(): { status: number, data: unknown } {
  return {
    status: 200,
    data: {
      nimiq: [],
      evm: [
        { name: 'EVM Mini Wallet', url: 'https://evm-mini-wallet.vercel.app/', type: 'evm', description: 'Test wallet', logo: '', source: null, developer: null, featured: true, slug: 'evm-mini-wallet' },
        { name: '1inch', url: 'https://1inch.com/', type: 'evm', description: '', logo: '', source: null, developer: null, featured: false, slug: '1inch' },
        { name: 'Uniswap', url: 'https://app.uniswap.org', type: 'evm', description: '', logo: '', source: null, developer: null, featured: false, slug: 'uniswap' },
        { name: 'Polymarket', url: 'https://polymarket.com', type: 'evm', description: '', logo: '', source: null, developer: null, featured: false, slug: 'polymarket' },
        { name: 'OpenSea', url: 'https://opensea.io', type: 'evm', description: '', logo: '', source: null, developer: null, featured: false, slug: 'opensea' },
        { name: 'Aave', url: 'https://app.aave.com', type: 'evm', description: '', logo: '', source: null, developer: null, featured: false, slug: 'aave' },
        { name: 'DappRadar', url: 'https://dappradar.com', type: 'evm', description: '', logo: '', source: null, developer: null, featured: false, slug: 'dappradar' },
      ],
    },
  }
}

function competitionFeedResponse(): { status: number, data: unknown } {
  return {
    status: 200,
    data: {
      generated_at: '2026-07-22T11:22:14.251Z',
      commit: '457ce53',
      apps: [{
        cycle: 'cycle2',
        app_name: 'Roundtrip',
        category: 'Productivity',
        tagline: 'Split the trip. Settle in a tap.',
        description: 'Track shared expenses and settle in NIM.',
        pricing: 'Free',
        url: 'https://roundtrip.example/',
        repo_url: 'https://github.com/example/roundtrip',
        video_url: null,
        icon: 'https://assets.example/icon.png',
        thumbnail: 'https://assets.example/thumbnail.png',
        screenshots: [],
        github_login: 'builder',
        x_account: null,
        team_name: null,
        team_members: [],
        submitted_at: '2026-07-10T12:36:19.329Z',
      }],
    },
  }
}

const {
  addListener,
  browserOpen,
  capacitorHttpGet,
  clearAllCookies,
  fetchBestIcon,
  fetchPageDescription,
  getFaviconUrl,
  hostDestroy,
  isDevState,
  miniAppActiveState,
  loggerError,
  loggerLog,
  openWebView,
  screenOrientationLock,
  screenOrientationUnlock,
  setToast,
  trackDAppClosed,
  trackFeatureOpened,
  trackDAppOpened,
} = vi.hoisted(() => ({
  openWebView: vi.fn(() => Promise.resolve({ id: 'main-webview' })),
  browserOpen: vi.fn(() => Promise.resolve()),
  addListener: vi.fn(() => Promise.resolve({ remove: vi.fn() })),
  clearAllCookies: vi.fn(() => Promise.resolve()),
  setToast: vi.fn(),
  loggerError: vi.fn(),
  loggerLog: vi.fn(),
  fetchBestIcon: vi.fn((_url: string): Promise<string | undefined> => Promise.resolve(undefined)),
  fetchPageDescription: vi.fn(() => Promise.resolve(undefined)),
  getFaviconUrl: vi.fn((url: string) => `https://icons.example/${encodeURIComponent(url)}`),
  hostDestroy: vi.fn(() => Promise.resolve()),
  screenOrientationUnlock: vi.fn(() => Promise.resolve()),
  screenOrientationLock: vi.fn(() => Promise.resolve()),
  trackDAppClosed: vi.fn(),
  trackFeatureOpened: vi.fn(),
  trackDAppOpened: vi.fn(),
  isDevState: { value: false },
  miniAppActiveState: { value: false },
  capacitorHttpGet: vi.fn((_options?: { url: string }): Promise<{ status: number, data: unknown }> => Promise.resolve({ status: 200, data: {} })),
}))

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    getPlatform: () => 'ios',
    isNativePlatform: () => false,
  },
  CapacitorHttp: {
    get: capacitorHttpGet,
  },
}))

vi.mock('@capacitor/browser', () => ({
  Browser: { open: browserOpen },
}))

vi.mock('@capacitor/keyboard', () => ({
  Keyboard: { addListener: vi.fn(() => Promise.resolve({ remove: vi.fn() })), hide: vi.fn(() => Promise.resolve()) },
}))

vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: vi.fn(() => Promise.resolve({ value: null })),
    set: vi.fn(() => Promise.resolve()),
    remove: vi.fn(() => Promise.resolve()),
  },
}))

vi.mock('@capacitor/haptics', () => ({
  Haptics: {
    impact: vi.fn(() => Promise.resolve()),
    notification: vi.fn(() => Promise.resolve()),
  },
  ImpactStyle: { Light: 'LIGHT', Medium: 'MEDIUM', Heavy: 'HEAVY' },
  NotificationType: { Success: 'SUCCESS', Warning: 'WARNING', Error: 'ERROR' },
}))

vi.mock('@capacitor/screen-orientation', () => ({
  ScreenOrientation: {
    lock: screenOrientationLock,
    unlock: screenOrientationUnlock,
  },
}))

vi.mock('@capgo/capacitor-inappbrowser', () => ({
  InAppBrowser: {
    openWebView,
    addListener,
    clearAllCookies,
  },
  ToolBarType: {
    NAVIGATION: 'navigation',
  },
}))

vi.mock('@/composables/useLogger', () => ({
  useLogger: () => ({
    error: loggerError,
    log: loggerLog,
    warn: vi.fn(),
  }),
}))

vi.mock('@/composables/useToast', () => ({
  useToast: () => ({
    setToast,
    clearToast: vi.fn(),
  }),
}))

vi.mock('@/composables/useMiniAppHost', async () => {
  return {
    closeActiveMiniApp: vi.fn(() => Promise.resolve()),
    isMiniAppActive: miniAppActiveState,
    MiniAppHost: class {
      destroy = hostDestroy
      isMainWebview = vi.fn()
    },
  }
})

vi.mock('@/lib/mini-app-confirmation', () => ({
  requestUserConfirmation: vi.fn(() => Promise.resolve(true)),
  selectLightningAsset: vi.fn(() => Promise.resolve('NIM')),
}))

vi.mock('@/lib/app-version', () => ({ getBundleVersion: () => Promise.resolve('2.24.1') }))

// The app's English messages, as at startup: a dialog string missing from en.po would show its {placeholders}.
beforeAll(async () => {
  const language = 'en'
  i18n.setLocaleMessage(language, (await import(`../i18n/${language}.po`)).default)
})

vi.mock('@/lib/site-metadata', () => ({
  fetchPageDescription,
  getFaviconUrl,
  fetchBestIcon,
  getGoogleFaviconUrl: (url: string) => `https://t2.gstatic.com/faviconV2?url=${encodeURIComponent(url)}`,
}))

vi.mock('@/lib/analytics', () => ({
  trackDAppClosed,
  trackFeatureOpened,
  trackDAppOpened,
}))

vi.mock('@/lib', () => ({
  get isDev() {
    return isDevState.value
  },
  isTestnet: false,
}))
const { closeModal, dialogConfirm, listForOrigin, removeForOrigin } = vi.hoisted(() => ({
  closeModal: vi.fn(() => Promise.resolve()),
  dialogConfirm: vi.fn(),
  listForOrigin: vi.fn((): string[] => []),
  removeForOrigin: vi.fn(),
}))
const widgetsState = await vi.hoisted(async () => (await import('vue')).reactive({ active: true }))
vi.mock('@/stores/mini-app-widgets', () => ({ useMiniAppWidgets: () => ({
  get active() {
    return widgetsState.active
  },
  noteLaunch: vi.fn(),
  listForOrigin,
  removeForOrigin,
}) }))
vi.mock('capacitor-extended-dialog', () => ({ ExtendedDialog: { confirm: dialogConfirm } }))

vi.mock('@/stores/conn', () => ({
  useConn: () => ({
    query: vi.fn(() => Promise.resolve(undefined)),
    run: vi.fn(() => Promise.resolve()),
  }),
}))

vi.mock('@/composables/useModal', () => ({
  Modal: {},
  useModal: () => ({
    showModal: vi.fn(() => Promise.resolve()),
    closeModal,
    closeAllModals: vi.fn(() => Promise.resolve()),
  }),
}))

const IonSearchbarStub = defineComponent({
  props: {
    modelValue: {
      type: String,
      default: '',
    },
  },
  emits: ['update:modelValue', 'keydown.enter'],
  template: '<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" @keydown.enter="$emit(\'keydown.enter\')">',
})

const IonBackButtonStub = defineComponent({
  inheritAttrs: false,
  emits: ['click'],
  template: '<button v-bind="$attrs" @click="$emit(\'click\', $event)">Back</button>',
})

const SwipeToDeleteRowStub = defineComponent({
  inheritAttrs: false,
  props: {
    disabled: { type: Boolean, default: false },
    deleteLabel: { type: String, default: 'Delete' },
    deleteTestid: { type: String, default: undefined },
  },
  emits: ['delete', 'launch'],
  template: `
    <div>
      <button
        v-if="deleteTestid"
        type="button"
        :data-testid="deleteTestid"
        :aria-label="deleteLabel"
        @click="$emit('delete')"
      >Delete</button>
      <div @click="$emit('launch')"><slot /></div>
    </div>
  `,
})

function mountModal(component: Component = MiniAppsModal, props: Record<string, unknown> = {}) {
  return mount(component, {
    props,
    global: {
      plugins: [createPinia()],
      mocks: { $t: translate },
      stubs: {
        ModalTemplate: {
          props: { scrollY: { type: Boolean, default: true } },
          template: '<div data-testid="modal-template" :data-scroll-y="String(scrollY)"><slot name="leftButton" /><slot /></div>',
        },
        IonSearchbar: IonSearchbarStub,
        IonBackButton: IonBackButtonStub,
        IonButtons: { template: '<div><slot /></div>' },
        IonSkeletonText: {
          template: '<div class="skeleton" />',
        },
        AnimatePresence: {
          template: '<div><slot /></div>',
        },
        SwipeToDeleteRow: SwipeToDeleteRowStub,
        MiniAppWidgetGallery: true,
      },
    },
  })
}

function toUrlTestId(url: string) {
  return url.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase()
}

async function removeFromRecentlyViewed(wrapper: ReturnType<typeof mountModal>, url: string, name: string) {
  const { useMiniApps } = await import('@/stores/mini-apps')
  useMiniApps().addRecentlyViewed({ url, name, icon: '' })
  await flushPromises()
  await wrapper.find(`[data-testid="recent-dapp-delete-${toUrlTestId(url)}"]`).trigger('click')
  await flushPromises()
}

// Like Ionic: the highest priority runs first, and each handler can pass on to the next.
function getHardwareBackHandler() {
  const handlers: Array<{ priority: number, handler: (processNextHandler: () => void) => void }> = []
  document.dispatchEvent(new CustomEvent('ionBackButton', {
    detail: {
      register: (priority: number, handler: (processNextHandler: () => void) => void) => {
        handlers.push({ priority, handler })
      },
    },
  }))
  if (!handlers.length)
    return undefined
  handlers.sort((a, b) => b.priority - a.priority)
  return (processNextHandler: () => void) => {
    const run = (index: number): void => index < handlers.length ? handlers[index]!.handler(() => run(index + 1)) : processNextHandler()
    run(0)
  }
}

describe('mini apps modal', () => {
  beforeEach(() => {
    openingMiniAppUrl.value = null

    openWebView.mockReset()
    openWebView.mockImplementation(() => Promise.resolve({ id: 'main-webview' }))
    browserOpen.mockReset()
    browserOpen.mockImplementation(() => Promise.resolve())
    addListener.mockReset()
    addListener.mockImplementation(() => Promise.resolve({ remove: vi.fn() }))
    clearAllCookies.mockReset()
    clearAllCookies.mockImplementation(() => Promise.resolve())
    setToast.mockReset()
    loggerError.mockReset()
    loggerLog.mockReset()
    fetchBestIcon.mockReset()
    fetchBestIcon.mockImplementation(() => Promise.resolve(undefined))
    fetchPageDescription.mockReset()
    fetchPageDescription.mockImplementation(() => Promise.resolve(undefined))
    getFaviconUrl.mockReset()
    getFaviconUrl.mockImplementation((url: string) => `https://icons.example/${encodeURIComponent(url)}`)
    hostDestroy.mockReset()
    hostDestroy.mockImplementation(() => Promise.resolve())
    screenOrientationUnlock.mockReset()
    screenOrientationUnlock.mockImplementation(() => Promise.resolve())
    screenOrientationLock.mockReset()
    screenOrientationLock.mockImplementation(() => Promise.resolve())
    trackDAppClosed.mockReset()
    dialogConfirm.mockReset()
    closeModal.mockClear()
    listForOrigin.mockReset()
    listForOrigin.mockReturnValue([])
    removeForOrigin.mockReset()
    widgetsState.active = true
    trackFeatureOpened.mockReset()
    trackDAppOpened.mockReset()
    isDevState.value = false
    miniAppActiveState.value = false
    capacitorHttpGet.mockReset()
    capacitorHttpGet.mockImplementation(options => Promise.resolve(
      options?.url.includes('miniappscompetition-submissions') ? competitionFeedResponse() : miniAppsResponse(),
    ))

    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ text: () => Promise.resolve('window.__provider = true') })))
  })

  it('keeps the Mini Apps modal open when hardware back closes an active Mini App', () => {
    miniAppActiveState.value = true
    const wrapper = mountModal()
    const processNextHandler = vi.fn()
    const hardwareBackHandler = getHardwareBackHandler()

    expect(hardwareBackHandler).toBeDefined()
    hardwareBackHandler!(processNextHandler)

    expect(processNextHandler).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('passes hardware back to Ionic modal dismissal from the Apps list', () => {
    const wrapper = mountModal()
    const processNextHandler = vi.fn()
    const hardwareBackHandler = getHardwareBackHandler()

    expect(hardwareBackHandler).toBeDefined()
    hardwareBackHandler!(processNextHandler)

    expect(processNextHandler).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('closes the action sheet before the Mini Apps modal on hardware back', async () => {
    const wrapper = mountModal()
    await flushPromises()
    const processNextHandler = vi.fn()
    const hardwareBackHandler = getHardwareBackHandler()

    await wrapper.find('[data-testid="dapp-menu-https-app-uniswap-org"]').trigger('click')
    expect(wrapper.findComponent(MiniAppActionsSheet).props('open')).toBe(true)

    hardwareBackHandler!(processNextHandler)
    await wrapper.vm.$nextTick()

    expect(wrapper.findComponent(MiniAppActionsSheet).props('open')).toBe(false)
    expect(processNextHandler).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('moves back one competition flow step on hardware back', async () => {
    const wrapper = mountModal()
    await flushPromises()
    const processNextHandler = vi.fn()
    const hardwareBackHandler = getHardwareBackHandler()

    await wrapper.find('[data-testid="competition-spotlight"]').trigger('click')
    await wrapper.find('[data-testid="competition-entry-0"]').trigger('click')
    await flushPromises()

    hardwareBackHandler!(processNextHandler)
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="mini-apps-flow-competition"]').attributes('aria-hidden')).toBe('false')

    hardwareBackHandler!(processNextHandler)
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="mini-apps-flow-apps"]').attributes('aria-hidden')).toBe('false')
    expect(processNextHandler).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('moves from Mini Apps to entries and detail, then returns one flow step at a time', async () => {
    const wrapper = mountModal()
    await flushPromises()

    const spotlight = wrapper.find('[data-testid="competition-spotlight"]')
    expect(spotlight.exists()).toBe(true)
    expect(spotlight.text()).toContain('Cycle 2')
    expect(spotlight.text()).toContain('1 entries')
    const appsStep = wrapper.find('[data-testid="mini-apps-flow-apps"]').element as HTMLElement
    appsStep.scrollTop = 96

    await spotlight.trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="mini-apps-flow-apps"]').attributes('aria-hidden')).toBe('true')
    expect(wrapper.find('[data-testid="mini-apps-flow-competition"]').attributes('aria-hidden')).toBe('false')
    expect(wrapper.find('[data-testid="competition-submission-count"]').text()).toBe('1')
    expect(trackFeatureOpened).toHaveBeenCalledWith(expect.objectContaining({
      featureName: 'mini_apps',
      source: 'competition_spotlight',
      channel: 'flow',
    }))

    const competitionScroller = wrapper.find('.competition-scroll').element as HTMLElement
    competitionScroller.scrollTop = 128
    await wrapper.find('[data-testid="competition-entry-0"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="mini-apps-flow-competition"]').attributes('aria-hidden')).toBe('true')
    expect(wrapper.find('[data-testid="mini-apps-flow-competition-detail"]').attributes('aria-hidden')).toBe('false')
    expect(wrapper.find('[data-testid="competition-detail"]').text()).toContain('Track shared expenses and settle in NIM.')

    await wrapper.find('[data-testid="competition-flow-back"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="mini-apps-flow-apps"]').attributes('aria-hidden')).toBe('true')
    expect(wrapper.find('[data-testid="mini-apps-flow-competition"]').attributes('aria-hidden')).toBe('false')
    expect(wrapper.find('[data-testid="mini-apps-flow-competition-detail"]').attributes('aria-hidden')).toBe('true')
    expect(competitionScroller.scrollTop).toBe(128)

    await wrapper.find('[data-testid="competition-flow-back"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="mini-apps-flow-apps"]').attributes('aria-hidden')).toBe('false')
    expect(wrapper.find('[data-testid="mini-apps-flow-competition"]').attributes('aria-hidden')).toBe('true')
    expect(appsStep.scrollTop).toBe(96)
  })

  it('registers every flow scroller with Ionic sheet gesture boundaries', async () => {
    const wrapper = mountModal()
    await flushPromises()

    expect(wrapper.find('[data-testid="modal-template"]').attributes('data-scroll-y')).toBe('false')
    expect(wrapper.find('[data-testid="mini-apps-flow-apps"]').classes()).toContain('ion-content-scroll-host')

    await wrapper.find('[data-testid="competition-spotlight"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('.competition-scroll').classes()).toContain('ion-content-scroll-host')

    await wrapper.find('[data-testid="competition-entry-0"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="competition-detail-scroll"]').classes()).toContain('ion-content-scroll-host')
  })

  it('does not transform the shared ancestor of the independent vertical scrollers', async () => {
    const wrapper = mountModal()
    await flushPromises()

    await wrapper.find('[data-testid="competition-spotlight"]').trigger('click')
    await wrapper.find('[data-testid="competition-entry-0"]').trigger('click')
    await flushPromises()

    const flowTrack = wrapper.find('.mini-apps-flow').element.firstElementChild as HTMLElement
    await vi.waitFor(() => {
      expect(flowTrack.style.transform).toBe('')
      expect(flowTrack.style.marginLeft).not.toBe('')
    })
  })

  it('opens competition links and launches the selected entry from its detail step', async () => {
    const wrapper = mountModal()
    await flushPromises()

    await wrapper.find('[data-testid="competition-spotlight"]').trigger('click')
    await wrapper.find('[data-testid="competition-entry-0"]').trigger('click')
    await flushPromises()

    await wrapper.findAll('button').find(button => button.text().includes('Source code'))!.trigger('click')
    expect(browserOpen).toHaveBeenCalledWith({
      url: 'https://github.com/example/roundtrip',
      toolbarColor: '#0582CA',
    })

    await wrapper.find('[data-testid="competition-open"]').trigger('click')
    await flushPromises()

    expect(openWebView).toHaveBeenCalledTimes(1)
    expect(trackDAppOpened).toHaveBeenCalledWith('https://roundtrip.example/', 'Roundtrip', 'competition')
  })

  it('advances to competition while the feed is loading', async () => {
    const competitionResponse = createDeferred<{ status: number, data: unknown }>()
    const defaultResponse = capacitorHttpGet.getMockImplementation()!
    capacitorHttpGet.mockImplementation(options => options?.url.includes('miniappscompetition-submissions')
      ? competitionResponse.promise
      : defaultResponse(options))
    const wrapper = mountModal()
    await flushPromises()

    await wrapper.find('[data-testid="competition-spotlight-loading"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="mini-apps-flow-competition"]').attributes('aria-hidden')).toBe('false')
    expect(wrapper.find('[data-testid="competition-loading"]').exists()).toBe(true)
    competitionResponse.resolve({ status: 200, data: { apps: [] } })
    await flushPromises()
  })

  it('keeps competition entries out of search and hides the spotlight for EVM', async () => {
    const wrapper = mountModal()
    await flushPromises()

    await wrapper.find('input').setValue('Roundtrip')
    await flushPromises()
    expect(wrapper.find('[data-testid="competition-spotlight"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="dapp-button-https-roundtrip-example"]').exists()).toBe(false)

    await wrapper.find('input').setValue('')
    await wrapper.findAll('[role="radio"]').find(item => item.text() === 'EVM')!.trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="competition-spotlight"]').exists()).toBe(false)
  })

  it('blocks repeated taps while first open is pending', async () => {
    const deferred = createDeferred<{ id: string }>()
    openWebView.mockImplementationOnce(() => deferred.promise)

    const wrapper = mountModal()
    await flushPromises()

    const targetButton = wrapper.find('[data-testid="dapp-button-https-app-uniswap-org"]')

    await targetButton.trigger('click')
    await flushPromises()
    await targetButton.trigger('click')
    await flushPromises()

    expect(openWebView).toHaveBeenCalledTimes(1)

    deferred.resolve({ id: 'main-webview' })
    await flushPromises()
  })

  it('locks all app rows while opening', async () => {
    const deferred = createDeferred<{ id: string }>()
    openWebView.mockImplementationOnce(() => deferred.promise)

    const wrapper = mountModal()
    await flushPromises()

    const allButtons = wrapper.findAll('[data-testid^="dapp-button-"], [data-testid^="featured-dapp-button-"]')

    await allButtons[0].trigger('click')
    await flushPromises()

    for (const button of allButtons) {
      expect(button.attributes('disabled')).toBeDefined()
    }

    deferred.resolve({ id: 'main-webview' })
    await flushPromises()
  })

  it('shows loading indicator in clicked dapp icon while opening', async () => {
    const deferred = createDeferred<{ id: string }>()
    openWebView.mockImplementationOnce(() => deferred.promise)

    const wrapper = mountModal()
    await flushPromises()

    const targetButton = wrapper.find('[data-testid="dapp-button-https-app-uniswap-org"]')

    await targetButton.trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="dapp-icon-loading-https-app-uniswap-org"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="dapp-icon-loading-https-polymarket-com"]').exists()).toBe(false)

    deferred.resolve({ id: 'main-webview' })
    await flushPromises()
  })

  it('unlocks and removes loading indicator when opening fails', async () => {
    openWebView.mockRejectedValueOnce(new Error('open failed'))

    const wrapper = mountModal()
    await flushPromises()

    const targetButton = wrapper.find('[data-testid="dapp-button-https-app-uniswap-org"]')

    await targetButton.trigger('click')
    await flushPromises()

    expect(openWebView).toHaveBeenCalledTimes(1)
    expect(hostDestroy).toHaveBeenCalledTimes(1)
    expect(targetButton.attributes('disabled')).toBeUndefined()
    expect(wrapper.find('[data-testid="dapp-icon-loading-https-app-uniswap-org"]').exists()).toBe(false)
  })

  it('shows local demo app in development mode', async () => {
    vi.resetModules()
    isDevState.value = true
    const { default: DevMiniAppsModal } = await import('./MiniAppsModal.vue')
    const wrapper = mountModal(DevMiniAppsModal)
    const demoUrl = `http://${__VITE_SERVER_IP__}:5174/`

    await flushPromises()

    expect(wrapper.find(`[data-testid="dapp-button-${toUrlTestId(demoUrl)}"]`).exists()).toBe(true)
  })

  it('falls back through the Google favicon, then to the fallback icon, when image loading fails', async () => {
    const wrapper = mountModal()
    await flushPromises()

    const uniswapIcon = wrapper.find('[data-testid="dapp-button-https-app-uniswap-org"] img')
    await uniswapIcon.trigger('error')
    expect((uniswapIcon.element as HTMLImageElement).src).toContain('t2.gstatic.com')

    await uniswapIcon.trigger('error')
    expect((uniswapIcon.element as HTMLImageElement).src).toContain('data:image/svg+xml')
  })

  it('shows the stored best icon on the searched URL row', async () => {
    fetchBestIcon.mockImplementation(() => Promise.resolve('https://searched.example/apple-touch-icon.png'))
    const wrapper = mountModal()
    await flushPromises()

    await useMiniApps().ensureBestIcon('https://searched.example/')
    await wrapper.find('input').setValue('searched.example')
    await flushPromises()

    const icon = wrapper.find('[data-testid="searched-dapp-button"] img')
    expect(icon.attributes('src')).toBe('https://searched.example/apple-touch-icon.png')
  })

  it('fetches the best icon for the final URL typed into search', async () => {
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private callback: IntersectionObserverCallback) {}
      observe(target: Element) {
        this.callback([{ isIntersecting: true, target } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
      }

      unobserve() {}
      disconnect() {}
    })
    onTestFinished(() => {
      vi.unstubAllGlobals()
    })
    fetchBestIcon.mockImplementation(url => Promise.resolve(url === 'https://searched.example/' ? 'https://searched.example/apple-touch-icon.png' : undefined))
    const wrapper = mountModal()
    await flushPromises()

    await wrapper.find('input').setValue('searched.e')
    await flushPromises()
    await wrapper.find('input').setValue('searched.example')
    await flushPromises()

    expect(fetchBestIcon).toHaveBeenCalledWith('https://searched.example/')
    const icon = wrapper.find('[data-testid="searched-dapp-button"] img')
    expect(icon.attributes('src')).toBe('https://searched.example/apple-touch-icon.png')
  })

  it('shows app url when description metadata is unavailable', async () => {
    const wrapper = mountModal()
    await flushPromises()

    const uniswapRow = wrapper.find('[data-testid="dapp-button-https-app-uniswap-org"]')
    expect(uniswapRow.exists()).toBe(true)
    expect(uniswapRow.text()).toContain('https://app.uniswap.org')
  })

  it('separates featured and non-featured apps into distinct sections', async () => {
    const wrapper = mountModal()
    await flushPromises()

    expect(wrapper.find('[data-testid="featured-dapp-button-https-evm-mini-wallet-vercel-app"]').exists()).toBe(true)

    expect(wrapper.find('[data-testid="dapp-button-https-app-uniswap-org"]').exists()).toBe(true)

    const headings = wrapper.findAll('p.text-lg.font-bold')
    const headingTexts = headings.map(h => h.text())
    expect(headingTexts).toContain('Featured Apps')
    expect(headingTexts).toContain('All Apps')
  })

  it('uses description from remote JSON when available', async () => {
    const wrapper = mountModal()
    await flushPromises()

    const featuredButton = wrapper.find('[data-testid="featured-dapp-button-https-evm-mini-wallet-vercel-app"]')
    expect(featuredButton.text()).toContain('Test wallet')
  })

  it('keeps emitting miniapp_opened when opening an app from the marketplace', async () => {
    const wrapper = mountModal()
    await flushPromises()

    await wrapper.find('[data-testid="featured-dapp-button-https-evm-mini-wallet-vercel-app"]').trigger('click')
    await flushPromises()

    expect(trackDAppOpened).toHaveBeenCalledWith('https://evm-mini-wallet.vercel.app/', 'EVM Mini Wallet', 'featured')
  })

  it('removes a recently-viewed entry when its delete option is clicked', async () => {
    const wrapper = mountModal()
    await flushPromises()

    const { useMiniApps } = await import('@/stores/mini-apps')
    const store = useMiniApps()
    store.addRecentlyViewed({ url: 'https://app.uniswap.org', name: 'Uniswap', icon: '' })
    await flushPromises()

    const recentTestId = toUrlTestId('https://app.uniswap.org')
    expect(wrapper.find(`[data-testid="recent-dapp-button-${recentTestId}"]`).exists()).toBe(true)

    await wrapper.find(`[data-testid="recent-dapp-delete-${recentTestId}"]`).trigger('click')
    await flushPromises()

    expect(wrapper.find(`[data-testid="recent-dapp-button-${recentTestId}"]`).exists()).toBe(false)
    expect(store.recentlyViewedDApps.find(d => d.url === 'https://app.uniswap.org')).toBeUndefined()
    expect(openWebView).not.toHaveBeenCalled()
  })

  it('still launches the mini-app when a recently-viewed row body is clicked', async () => {
    const wrapper = mountModal()
    await flushPromises()

    const { useMiniApps } = await import('@/stores/mini-apps')
    const store = useMiniApps()
    store.addRecentlyViewed({ url: 'https://app.uniswap.org', name: 'Uniswap', icon: '' })
    await flushPromises()

    const recentTestId = toUrlTestId('https://app.uniswap.org')
    await wrapper.find(`[data-testid="recent-dapp-button-${recentTestId}"]`).trigger('click')
    await flushPromises()

    expect(openWebView).toHaveBeenCalledTimes(1)
  })

  it('shows a retry after the catalog fetch fails and loads the list on retry', async () => {
    const defaultResponse = capacitorHttpGet.getMockImplementation()!
    capacitorHttpGet.mockImplementation(options => options?.url.includes('nimiq-mini-apps.json')
      ? Promise.reject(new Error('offline'))
      : defaultResponse(options))
    const wrapper = mountModal()
    await flushPromises()

    expect(wrapper.find('.skeleton').exists()).toBe(false)
    const error = wrapper.find('[data-testid="mini-apps-load-error"]')
    expect(error.exists()).toBe(true)

    capacitorHttpGet.mockImplementation(defaultResponse)
    await error.find('ion-button').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="mini-apps-load-error"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="featured-dapp-button-https-evm-mini-wallet-vercel-app"]').exists()).toBe(true)
  })

  it('builds the report url only for awesome-list apps', async () => {
    mountModal()
    await flushPromises()

    const { useMiniApps } = await import('@/stores/mini-apps')
    const store = useMiniApps()

    expect(store.getMiniAppReportUrl('https://evm-mini-wallet.vercel.app/')).toBe('https://nimpay.app/miniapps/evm/evm-mini-wallet/report')
    expect(store.getMiniAppReportUrl('https://evm-mini-wallet.vercel.app')).toBe('https://nimpay.app/miniapps/evm/evm-mini-wallet/report')
    expect(store.getMiniAppReportUrl('https://not-in-the-list.example/')).toBeUndefined()
  })

  it('renders the kebab menu trigger on an awesome-list row', async () => {
    const wrapper = mountModal()
    await flushPromises()

    expect(wrapper.find('[data-testid="featured-dapp-menu-https-evm-mini-wallet-vercel-app"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="dapp-menu-https-app-uniswap-org"]').exists()).toBe(true)
  })

  it('seeds selected user language, fiat, network and app version into the mini-app preShowScript', async () => {
    const { useApp, Fiat } = await import('@/stores/app')
    const wrapper = mountModal()
    await flushPromises()
    const app = useApp()
    app.language = 'es'
    app.selectedFiat = Fiat.EUR
    await flushPromises()

    await wrapper.find('[data-testid="dapp-button-https-app-uniswap-org"]').trigger('click')
    await flushPromises()

    expect(openWebView).toHaveBeenCalledTimes(1)
    const [[firstArg]] = openWebView.mock.calls as unknown as Array<[{ preShowScript: string }]>
    expect(firstArg.preShowScript).toContain('window.__NIMIQ_PAY__={"lang":"es","userFiat":"EUR","network":"mainnet","version":"2.24.1"}')
    expect(firstArg.preShowScript.startsWith('if(location.origin==="https://app.uniswap.org"){')).toBe(true)
  })

  it('opens the widget gallery from the Widgets button and goes back to Discover', async () => {
    const wrapper = mountModal()
    await flushPromises()

    await wrapper.find('[data-testid="mini-apps-widgets-button"]').trigger('click')
    expect(wrapper.find('[data-testid="mini-apps-flow-widgets"]').attributes('aria-hidden')).toBe('false')

    await wrapper.find('[data-testid="competition-flow-back"]').trigger('click')
    expect(wrapper.find('[data-testid="mini-apps-flow-apps"]').attributes('aria-hidden')).toBe('false')
    expect(wrapper.find('[data-testid="mini-apps-flow-widgets"]').attributes('aria-hidden')).toBe('true')
  })

  it('extends the Widgets button\'s hit area only downward, since the scroll section clips its top', async () => {
    const wrapper = mountModal()
    await flushPromises()
    const classes = wrapper.find('[data-testid="mini-apps-widgets-button"]').classes()
    expect(classes).toEqual(expect.arrayContaining(['before:top-0', 'before:-bottom-3']))
    expect(classes).not.toContain('before:-inset-y-1.5')
  })

  it('starts on the gallery when opened with initialStep "widgets"', () => {
    const wrapper = mountModal(MiniAppsModal, { initialStep: 'widgets' })

    expect(wrapper.find('[data-testid="mini-apps-flow-widgets"]').attributes('aria-hidden')).toBe('false')
    expect(wrapper.find('[data-testid="mini-apps-flow-apps"]').attributes('aria-hidden')).toBe('true')
  })

  it('asks before removing a Mini App\'s widgets with it, and keeps them when told to', async () => {
    listForOrigin.mockReturnValue(['swap'])
    const wrapper = mountModal()
    await flushPromises()

    dialogConfirm.mockResolvedValueOnce({ value: false })
    await removeFromRecentlyViewed(wrapper, 'https://swap.example', 'Swap')
    expect(listForOrigin).toHaveBeenCalledWith('https://swap.example')
    expect(dialogConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Remove its widgets too?', okButtonTitle: 'Remove widgets', cancelButtonTitle: 'Keep them' }))
    expect(removeForOrigin).not.toHaveBeenCalled()

    dialogConfirm.mockResolvedValueOnce({ value: true })
    await removeFromRecentlyViewed(wrapper, 'https://swap.example', 'Swap')
    expect(removeForOrigin).toHaveBeenCalledWith('https://swap.example')
  })

  it('asks in the app language, with the count of widgets', async () => {
    i18n.setLocaleMessage('de', {
      'Remove its widgets too?': 'Auch seine Widgets entfernen?',
      '{name} has a widget on Home. You can also remove it later from its menu. | {name} has {count} widgets on Home. You can also remove them later from each widget\'s menu.': '{name} hat ein Widget auf Home. | {name} hat {count} Widgets auf Home.',
      'Remove widgets': 'Widgets entfernen',
      'Keep them': 'Behalten',
    })
    onTestFinished(() => {
      i18n.locale = 'en'
    })
    listForOrigin.mockReturnValue(['swap', 'order'])
    const wrapper = mountModal()
    await flushPromises()
    // After mounting, which applies the stored language.
    i18n.locale = 'de'
    dialogConfirm.mockResolvedValueOnce({ value: false })
    await removeFromRecentlyViewed(wrapper, 'https://swap.example', 'Swap')
    expect(dialogConfirm).toHaveBeenCalledWith({ title: 'Auch seine Widgets entfernen?', message: 'Swap hat 2 Widgets auf Home.', okButtonTitle: 'Widgets entfernen', cancelButtonTitle: 'Behalten' })
  })

  it('asks about the widgets from the Remove from Recently Viewed menu action too', async () => {
    listForOrigin.mockReturnValue(['swap'])
    dialogConfirm.mockResolvedValueOnce({ value: true })
    const { useMiniApps } = await import('@/stores/mini-apps')
    const wrapper = mountModal()
    await flushPromises()
    useMiniApps().addRecentlyViewed({ url: 'https://swap.example', name: 'Swap', icon: '' })
    await flushPromises()

    await wrapper.find(`[data-testid="recent-dapp-menu-${toUrlTestId('https://swap.example')}"]`).trigger('click')
    wrapper.findComponent({ name: 'MiniAppActionsSheet' }).vm.$emit('remove')
    await flushPromises()

    expect(dialogConfirm).toHaveBeenCalledWith(expect.objectContaining({ message: 'Swap has a widget on Home. You can also remove it later from its menu.' }))
    expect(removeForOrigin).toHaveBeenCalledWith('https://swap.example')
  })

  it('closes the modal instead of going to Discover when the gallery was opened from Home', async () => {
    const wrapper = mountModal(MiniAppsModal, { initialStep: 'widgets' })
    await flushPromises()

    await wrapper.find('[data-testid="competition-flow-back"]').trigger('click')

    expect(closeModal).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="mini-apps-flow-widgets"]').attributes('aria-hidden')).toBe('false')
  })

  it('goes to Discover when the gallery asks to browse, so back from the gallery then returns there', async () => {
    const wrapper = mountModal(MiniAppsModal, { initialStep: 'widgets' })
    await flushPromises()

    wrapper.findComponent({ name: 'MiniAppWidgetGallery' }).vm.$emit('browse')
    await flushPromises()
    expect(wrapper.find('[data-testid="mini-apps-flow-apps"]').attributes('aria-hidden')).toBe('false')

    await wrapper.find('[data-testid="mini-apps-widgets-button"]').trigger('click')
    await wrapper.find('[data-testid="competition-flow-back"]').trigger('click')
    expect(closeModal).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="mini-apps-flow-apps"]').attributes('aria-hidden')).toBe('false')
  })

  it('shows no Widgets button while widgets are off, and opens on the apps when asked for the gallery', async () => {
    widgetsState.active = false
    const wrapper = mountModal(MiniAppsModal, { initialStep: 'widgets' })
    await flushPromises()

    expect(wrapper.find('[data-testid="mini-apps-widgets-button"]').exists()).toBe(false)
    expect(wrapper.findComponent({ name: 'MiniAppWidgetGallery' }).exists()).toBe(false)
    expect(wrapper.find('[data-testid="mini-apps-flow-apps"]').attributes('aria-hidden')).toBe('false')
    expect(wrapper.find('[data-testid="competition-flow-back"]').exists()).toBe(false)
  })

  it('leaves the gallery for the apps when widgets are switched off while it is open', async () => {
    const wrapper = mountModal(MiniAppsModal, { initialStep: 'widgets' })
    await flushPromises()

    widgetsState.active = false
    await flushPromises()

    expect(wrapper.find('[data-testid="mini-apps-flow-apps"]').attributes('aria-hidden')).toBe('false')
    expect(wrapper.findComponent({ name: 'MiniAppWidgetGallery' }).exists()).toBe(false)

    widgetsState.active = true
    await flushPromises()
    await wrapper.find('[data-testid="mini-apps-widgets-button"]').trigger('click')
    await wrapper.find('[data-testid="competition-flow-back"]').trigger('click')
    expect(closeModal).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="mini-apps-flow-apps"]').attributes('aria-hidden')).toBe('false')
  })

  it('asks nothing about widgets and keeps them when a Mini App leaves Recently Viewed while widgets are off', async () => {
    widgetsState.active = false
    listForOrigin.mockReturnValue(['swap'])
    const wrapper = mountModal()
    await flushPromises()

    await removeFromRecentlyViewed(wrapper, 'https://swap.example', 'Swap')

    expect(dialogConfirm).not.toHaveBeenCalled()
    expect(removeForOrigin).not.toHaveBeenCalled()
  })

  it('does not ask when the Mini App has no widgets on Home', async () => {
    const wrapper = mountModal()
    await flushPromises()

    await removeFromRecentlyViewed(wrapper, 'https://swap.example', 'Swap')

    expect(listForOrigin).toHaveBeenCalledWith('https://swap.example')
    expect(dialogConfirm).not.toHaveBeenCalled()
  })
})

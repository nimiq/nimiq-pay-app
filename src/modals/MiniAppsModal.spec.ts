import type { Component } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { defineComponent } from 'vue'
import MiniAppMenu from '@/components/MiniAppMenu.vue'
import { openingMiniAppUrl } from '@/lib/mini-app-launcher'
import { useMiniApps } from '@/stores/mini-apps'
import { useMyApps } from '@/stores/my-apps'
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

function translatePlural(value: string, count: number, params: Record<string, unknown> = {}) {
  const [one, other = one] = value.split(' | ')
  return translate(count === 1 ? one! : other, params)
}

function miniAppsResponse() {
  return {
    status: 200,
    data: {
      version: 1,
      apps: [
        ...[
          { name: 'EVM Mini Wallet', url: 'https://evm-mini-wallet.vercel.app/', type: 'evm', description: 'Test wallet', logo: '', source: null, developer: null, featured: true, slug: 'evm-mini-wallet' },
          { name: '1inch', url: 'https://1inch.com/', type: 'evm', description: '', logo: '', source: null, developer: null, featured: false, slug: '1inch' },
          { name: 'Uniswap', url: 'https://app.uniswap.org', type: 'evm', description: '', logo: '', source: null, developer: null, featured: false, slug: 'uniswap' },
          { name: 'Polymarket', url: 'https://polymarket.com', type: 'evm', description: '', logo: '', source: null, developer: null, featured: false, slug: 'polymarket' },
          { name: 'OpenSea', url: 'https://opensea.io', type: 'evm', description: '', logo: '', source: null, developer: null, featured: false, slug: 'opensea' },
          { name: 'Aave', url: 'https://app.aave.com', type: 'evm', description: '', logo: '', source: null, developer: null, featured: false, slug: 'aave' },
          { name: 'DappRadar', url: 'https://dappradar.com', type: 'evm', description: '', logo: '', source: null, developer: null, featured: false, slug: 'dappradar' },
        ].map(app => ({ ...app, id: `evm/${app.slug}`, category: 'On-chain services', availability: 'listed', submissions: [] })),
        {
          id: 'competition/cycle2/builder',
          slug: 'builder',
          name: 'Roundtrip',
          url: 'https://roundtrip.example/',
          type: null,
          availability: 'reachable',
          description: 'Split the trip. Settle in a tap.',
          category: 'Productivity',
          logo: 'https://assets.example/icon.png',
          source: 'https://github.com/example/roundtrip',
          developer: '@builder',
          featured: false,
          submissions: [{
            cycle: 'cycle2',
            name: 'Roundtrip',
            category: 'Productivity',
            tagline: 'Split the trip. Settle in a tap.',
            description: 'Track shared expenses and settle in NIM.',
            pricing: 'Free',
            url: 'https://roundtrip.example/',
            source: 'https://github.com/example/roundtrip',
            video: null,
            icon: 'https://assets.example/icon.png',
            thumbnail: 'https://assets.example/thumbnail.png',
            screenshots: [],
            login: 'builder',
            xAccount: 'roundtrip_app',
            teamName: null,
            teamMembers: [],
            submittedAt: '2026-07-10T12:36:19.329Z',
          }],
        },
      ],
    },
  }
}

const {
  addListener,
  browserOpen,
  capacitorHttpGet,
  clearAllCookies,
  closeModal,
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
  trackMyAppsMetric,
} = vi.hoisted(() => ({
  openWebView: vi.fn(() => Promise.resolve({ id: 'main-webview' })),
  browserOpen: vi.fn(() => Promise.resolve()),
  addListener: vi.fn(() => Promise.resolve({ remove: vi.fn() })),
  clearAllCookies: vi.fn(() => Promise.resolve()),
  closeModal: vi.fn(() => Promise.resolve()),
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
  trackMyAppsMetric: vi.fn(),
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
  registerPlugin: () => ({}),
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

vi.mock('@/lib/site-metadata', () => ({
  fetchPageDescription,
  getFaviconUrl,
  fetchBestIcon,
  getGoogleFaviconUrl: (url: string) => `https://t2.gstatic.com/faviconV2?url=${encodeURIComponent(url)}`,
}))

vi.mock('@/lib/analytics', () => ({
  trackDAppClosed,
  trackFeatureOpened,
  trackDAppLaunchFailed: vi.fn(),
  trackDAppOpened,
  trackMiniAppCatalogLoadFailed: vi.fn(),
  trackMyAppsMetric,
}))

vi.mock('@/lib', () => ({
  get isDev() {
    return isDevState.value
  },
  isTestnet: false,
}))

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

function mountModal(component: Component = MiniAppsModal, props: Record<string, unknown> = {}) {
  return mount(component, {
    props,
    global: {
      plugins: [createPinia()],
      mocks: { $t: translate, $tc: translatePlural },
      stubs: {
        IonContent: {
          props: { scrollY: { type: Boolean, default: true } },
          template: '<div data-testid="modal-template" :data-scroll-y="String(scrollY)"><slot /></div>',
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
        MiniAppLaunchSplash: true,
      },
    },
  })
}

async function showAllApps(wrapper: ReturnType<typeof mountModal>) {
  (wrapper.vm as unknown as { sort: string }).sort = 'name'
  await flushPromises()
}

function toUrlTestId(url: string) {
  return url.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase()
}

function getHardwareBackHandler() {
  let handler: ((processNextHandler: () => void) => void) | undefined
  document.dispatchEvent(new CustomEvent('ionBackButton', {
    detail: {
      register: (_priority: number, registeredHandler: typeof handler) => {
        handler = registeredHandler
      },
    },
  }))
  return handler
}

describe('mini apps modal', () => {
  beforeEach(() => {
    Element.prototype.animate = vi.fn()
    openingMiniAppUrl.value = null

    openWebView.mockReset()
    openWebView.mockImplementation(() => Promise.resolve({ id: 'main-webview' }))
    browserOpen.mockReset()
    browserOpen.mockImplementation(() => Promise.resolve())
    addListener.mockReset()
    addListener.mockImplementation(() => Promise.resolve({ remove: vi.fn() }))
    clearAllCookies.mockReset()
    clearAllCookies.mockImplementation(() => Promise.resolve())
    closeModal.mockClear()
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
    trackFeatureOpened.mockReset()
    trackDAppOpened.mockReset()
    trackMyAppsMetric.mockReset()
    isDevState.value = false
    miniAppActiveState.value = false
    capacitorHttpGet.mockReset()
    capacitorHttpGet.mockResolvedValue(miniAppsResponse())

    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ text: () => Promise.resolve('window.__provider = true') })))
  })

  it('keeps URL lookups and launches out of All My Apps search', async () => {
    const wrapper = mountModal()
    await flushPromises()
    await wrapper.get('[aria-label="All My Apps"]').trigger('click')
    expect(wrapper.find('.switch').exists()).toBe(false)
    await wrapper.get('input').setValue('unsaved.example')
    await wrapper.get('input').trigger('keydown.enter')
    await flushPromises()
    expect(wrapper.text()).toContain('No apps found.')
    expect(fetchPageDescription).not.toHaveBeenCalledWith('https://unsaved.example/')
    expect(openWebView).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('shows the catalog collections with the listings they name', async () => {
    const response = miniAppsResponse()
    Object.assign(response.data, { collections: [
      { id: 'grow', title: 'Grow your NIM', description: 'Staking and rewards', apps: ['competition/cycle2/builder', 'evm/1inch', 'evm/removed'] },
      { id: 'gone', title: 'Gone', description: 'No listed apps left', apps: ['evm/removed'] },
      { id: '', title: 'Broken', description: 'Invalid entry', apps: ['evm/1inch'] },
    ] })
    capacitorHttpGet.mockResolvedValueOnce(response)
    const wrapper = mountModal()
    await flushPromises()
    const collections = wrapper.findAll('.collection')
    expect(collections.map(item => item.get('strong').text())).toEqual(['Grow your NIM'])
    expect(collections[0]!.text()).toContain('2 apps · Staking and rewards')
    await collections[0]!.trigger('click')
    await flushPromises()
    expect(wrapper.findAllComponents({ name: 'MiniAppRow' }).map(row => row.props('dapp').name).sort()).toEqual(['1inch', 'Roundtrip'])
    wrapper.unmount()
  })

  it('shows the play-and-win games as cards on the Other tab only', async () => {
    const response = miniAppsResponse()
    const base = response.data.apps[1]!
    const game = { ...base, id: 'evm/game', slug: 'game', name: 'Game', url: 'https://game.example/', category: 'Games', logo: '' }
    Object.assign(response.data, {
      apps: [...response.data.apps, game, { ...game, id: 'evm/idle', slug: 'idle', name: 'Idle', url: 'https://idle.example/' }],
      collections: [{ id: 'play-and-win', title: 'Play and win', description: 'Skill games', apps: ['evm/game', 'evm/removed'] }],
    })
    capacitorHttpGet.mockResolvedValueOnce(response)
    const wrapper = mountModal()
    await flushPromises()
    const tab = (label: string) => wrapper.findAll('.tabs button').find(button => button.text() === label)!
    expect(wrapper.text()).not.toContain('Play & earn NIM')
    await tab('Pay').trigger('click')
    expect(wrapper.find('.wide').exists()).toBe(false)
    await tab('Other').trigger('click')
    expect(wrapper.text()).toContain('Play & earn NIM')
    expect(wrapper.findAll('.wide strong').map(name => name.text())).toEqual(['Game'])
    expect(wrapper.get('.wide > img').attributes('src')).toContain('game.example')
    await wrapper.get('.wide > img').trigger('click')
    expect(wrapper.get('.detail .identity strong').text()).toBe('Game')
    expect(openWebView).not.toHaveBeenCalled()
    getHardwareBackHandler()?.(vi.fn())
    await flushPromises()
    expect(wrapper.get('.wide .open').text()).toBe('Play')
    await wrapper.get('.wide .open').trigger('click')
    expect(wrapper.find('.detail').exists()).toBe(false)
    await flushPromises()
    expect(openWebView).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('shows details without launching and saves a search result to All My Apps', async () => {
    const wrapper = mountModal()
    await flushPromises()
    await wrapper.get('[aria-label="Search"]').trigger('click')
    await wrapper.get('input').setValue('Roundtrip')
    await flushPromises()
    expect(wrapper.text()).toContain('Top result')
    await wrapper.get('[data-testid="featured-dapp-button-https-roundtrip-example"]').trigger('click')
    expect(openWebView).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Track shared expenses')
    await wrapper.get('.detail .rail button').trigger('click')
    expect(wrapper.get('.detail').text()).not.toContain('Track shared expenses')
    getHardwareBackHandler()?.(vi.fn())
    await flushPromises()
    expect(wrapper.get('.detail').text()).toContain('Track shared expenses')
    await wrapper.get('.detail .info .link').trigger('click')
    expect(browserOpen).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://x.com/roundtrip_app' }))
    const save = wrapper.get('[data-testid="detail-heart"]')
    await save.trigger('click')
    expect(save.attributes('aria-pressed')).toBe('true')
    expect(wrapper.text()).toContain('Added to My Apps')
    await save.trigger('click')
    expect(save.attributes('aria-pressed')).toBe('false')
    expect(wrapper.text()).toContain('Removed from My Apps')
    await wrapper.get('.notice .action').trigger('click')
    expect(save.attributes('aria-pressed')).toBe('true')
    getHardwareBackHandler()?.(vi.fn())
    await flushPromises()
    expect(wrapper.find('[data-testid="detail-heart"]').exists()).toBe(false)
    getHardwareBackHandler()?.(vi.fn())
    await flushPromises()
    await wrapper.get('[aria-label="All My Apps"]').trigger('click')
    expect(wrapper.text()).toContain('Roundtrip')
    expect(wrapper.text()).not.toContain('Uniswap')
    wrapper.unmount()
  })

  it('reports catalog tabs and app details to PostHog', async () => {
    const wrapper = mountModal(MiniAppsModal, { view: 'discover', detailId: 'evm/1inch' })
    await flushPromises()
    expect(trackMyAppsMetric).toHaveBeenCalledWith({ event: 'detail_viewed', appId: 'evm/1inch' })
    expect(trackMyAppsMetric).toHaveBeenCalledWith({ event: 'catalog_view', tab: 'discover' })
    await wrapper.get('.detail .glass').trigger('click')
    await flushPromises()
    await wrapper.findAll('.tabs button').find(button => button.text() === 'Pay')!.trigger('click')
    expect(trackMyAppsMetric).toHaveBeenCalledWith({ event: 'catalog_view', tab: 'Pay' })
    wrapper.unmount()
  })

  it('switches catalog tabs with a horizontal swipe, but not on the tab bar', async () => {
    const wrapper = mountWithPayStats()
    await flushPromises()
    const tab = () => wrapper.get('.tabs [aria-pressed=true]').text()
    async function swipe(selector: string, from: number, to: number) {
      await wrapper.get(selector).trigger('touchstart', { touches: [{ clientX: from, clientY: 400 }] })
      await wrapper.get(selector).trigger('touchend', { changedTouches: [{ clientX: to, clientY: 410 }] })
      await flushPromises()
    }
    await swipe('.tabs', 300, 100)
    expect(tab()).toBe('Discover')
    await wrapper.get('.hero-title').trigger('pointerdown')
    await new Promise(resolve => setTimeout(resolve, 500))
    expect(wrapper.find('[role=dialog]').exists()).toBe(true)
    await swipe('.footer', 300, 100)
    expect(tab()).toBe('Discover')
    await wrapper.get('.menu-layer').trigger('click')
    await swipe('.footer', 300, 100)
    expect(tab()).toBe('Pay')
    await swipe('.list-bar', 100, 300)
    expect(tab()).toBe('Discover')
    await swipe('.footer', 100, 300)
    expect(tab()).toBe('Discover')
    wrapper.unmount()
  })

  it('moves the page with the finger during a tab swipe and puts it back after a short one', async () => {
    const wrapper = mountWithPayStats()
    await flushPromises()
    const body = wrapper.get<HTMLElement>('.catalog-body')
    const footer = wrapper.get('.footer')
    await footer.trigger('touchstart', { touches: [{ clientX: 300, clientY: 400 }] })
    await footer.trigger('touchmove', { touches: [{ clientX: 295, clientY: 340 }] })
    expect(body.element.style.transform).toBe('')
    await footer.trigger('touchmove', { touches: [{ clientX: 260, clientY: 402 }] })
    expect(body.element.style.transform).toBe('translate3d(-14px, 0, 0)')
    await footer.trigger('touchend', { changedTouches: [{ clientX: 260, clientY: 402 }] })
    expect(body.element.style.transform).toBe('')
    expect(body.element.animate).toHaveBeenLastCalledWith({ transform: ['translateX(-14px)', 'none'] }, expect.anything())
    expect(wrapper.get('.tabs [aria-pressed=true]').text()).toBe('Discover')
    await footer.trigger('touchstart', { touches: [{ clientX: 300, clientY: 400 }] })
    await footer.trigger('touchmove', { touches: [{ clientX: 260, clientY: 400 }] })
    await footer.trigger('touchstart', { touches: [{ clientX: 260, clientY: 400 }, { clientX: 100, clientY: 400 }] })
    expect(body.element.style.transform).toBe('')
    wrapper.unmount()
  })

  it('opens Other as the fifth tab from its Discover tile and swipes between Earn and Other', async () => {
    const response = miniAppsResponse()
    for (const app of response.data.apps.slice(1, 3))
      app.category = 'Games'
    capacitorHttpGet.mockResolvedValueOnce(response)
    const wrapper = mountModal(MiniAppsModal, { view: 'discover' })
    await flushPromises()
    expect(wrapper.findAll('.tabs button').map(button => button.text())).toEqual(['Discover', 'Pay', 'Save', 'Earn', 'Other'])
    const tab = () => wrapper.get('.tabs [aria-pressed=true]').text()
    async function swipe(from: number, to: number) {
      await wrapper.get('.list-bar').trigger('touchstart', { touches: [{ clientX: from, clientY: 400 }] })
      await wrapper.get('.list-bar').trigger('touchend', { changedTouches: [{ clientX: to, clientY: 410 }] })
      await flushPromises()
    }
    await wrapper.findAll('.tiles button').find(button => button.text().includes('Other apps'))!.trigger('click')
    await flushPromises()
    expect(tab()).toBe('Other')
    expect(wrapper.text()).toContain('All other apps')
    await swipe(300, 100)
    expect(tab()).toBe('Other')
    await swipe(100, 300)
    expect(tab()).toBe('Earn')
    await swipe(300, 100)
    expect(tab()).toBe('Other')
    getHardwareBackHandler()?.(vi.fn())
    expect(closeModal).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('opens the app menu on a long press of the hero instead of its details', async () => {
    const wrapper = mountWithPayStats()
    await flushPromises()
    const title = wrapper.get('.hero-title')
    const name = title.get('strong').text()
    await title.trigger('pointerdown')
    await new Promise(resolve => setTimeout(resolve, 500))
    await title.trigger('click')
    expect(wrapper.find('.detail').exists()).toBe(false)
    expect(wrapper.findComponent(MiniAppMenu).props()).toMatchObject({ app: { name }, details: true })
    const saved = wrapper.findComponent(MiniAppMenu).props('save') === 'remove'
    await wrapper.get('[data-testid="mini-app-toggle-action"]').trigger('click')
    await flushPromises()
    expect(useMyApps().saved.some(app => app.name === name)).toBe(!saved)
    wrapper.unmount()
  })

  it('names the category on the hero in Discover only', async () => {
    const wrapper = mountWithPayStats()
    await flushPromises()
    expect(wrapper.get('.hero .badge').text()).toBe('Pay')
    await wrapper.findAll('.tabs button').find(tab => tab.text() === 'Pay')!.trigger('click')
    expect(wrapper.find('.hero').exists()).toBe(true)
    expect(wrapper.find('.hero .badge').exists()).toBe(false)
    wrapper.unmount()
  })

  it('centers the type pill it selects', async () => {
    const wrapper = mountWithPayStats()
    await flushPromises()
    await wrapper.findAll('.tabs button').find(tab => tab.text() === 'Pay')!.trigger('click')
    const row = wrapper.get('.chips')
    const pill = row.findAll('button').at(-1)!
    Object.defineProperty(row.element, 'clientWidth', { value: 300 })
    Object.defineProperties(pill.element, { offsetLeft: { value: 400 }, offsetWidth: { value: 100 } })
    await pill.trigger('click')
    expect(pill.attributes('aria-pressed')).toBe('true')
    expect(row.element.scrollLeft).toBe(300)
    wrapper.unmount()
  })

  it('returns to the Discover sections from a sorted list', async () => {
    const wrapper = mountModal(MiniAppsModal, { view: 'all' })
    await flushPromises()
    expect(wrapper.find('.list-bar').exists()).toBe(true)
    await wrapper.get('.tabs button').trigger('click')
    expect(wrapper.find('.list-bar').exists()).toBe(false)
    expect(wrapper.text()).toContain('Browse by category')
    wrapper.unmount()
  })

  it('goes to the page of an app just added and reports the visit', async () => {
    const wrapper = mountModal()
    await flushPromises()
    await wrapper.get('[aria-label="Search"]').trigger('click')
    await wrapper.get('input').setValue('Roundtrip')
    await flushPromises()
    await wrapper.get('[data-testid="featured-dapp-button-https-roundtrip-example"]').trigger('click')
    await wrapper.get('[data-testid="detail-heart"]').trigger('click')
    await wrapper.get('.notice .action').trigger('click')
    expect(useMyApps().page).toBe(1)
    expect(trackMyAppsMetric).toHaveBeenLastCalledWith(expect.objectContaining({ event: 'viewed', entry: 'catalog' }))
    expect(closeModal).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('counts one saved Mini App in the singular in All My Apps', async () => {
    const wrapper = mountModal(MiniAppsModal, { view: 'saved' })
    await flushPromises()
    useMyApps().toggle('evm/1inch', 'detail')
    await flushPromises()
    expect(wrapper.text()).toContain('1 app in My Apps')
    useMyApps().toggle('evm/uniswap', 'detail')
    await flushPromises()
    expect(wrapper.text()).toContain('2 apps in My Apps')
    wrapper.unmount()
  })

  it('removes an app from My Apps through the All My Apps menu', async () => {
    const wrapper = mountModal(MiniAppsModal, { view: 'saved' })
    await flushPromises()
    const library = useMyApps()
    library.toggle('evm/1inch', 'detail')
    await flushPromises()
    const row = wrapper.findComponent({ name: 'MiniAppRow' })
    row.vm.$emit('menu', { app: { name: '1inch', url: row.props('dapp').url, icon: '' }, anchor: new DOMRect() })
    await flushPromises()
    expect(wrapper.findComponent(MiniAppMenu).props('save')).toBe('remove')
    await wrapper.get('[data-testid="mini-app-toggle-action"]').trigger('click')
    await flushPromises()
    expect(library.saved).toEqual([])
    expect(wrapper.text()).toContain('Undo')
    wrapper.unmount()
  })

  it('returns to the group list after See all from a detail opened by My Apps', async () => {
    const wrapper = mountModal(MiniAppsModal, { view: 'discover', detailId: 'evm/1inch' })
    await flushPromises()
    await wrapper.get('.detail .section-head button').trigger('click')
    await flushPromises()
    expect(wrapper.find('.detail').exists()).toBe(false)
    await wrapper.get('[data-testid="dapp-button-https-app-uniswap-org"]').trigger('click')
    expect(wrapper.get('.detail').text()).toContain('Uniswap')
    await wrapper.get('.detail .glass').trigger('click')
    await flushPromises()
    expect(wrapper.find('.detail').exists()).toBe(false)
    expect(wrapper.text()).toContain('Uniswap')
    wrapper.unmount()
  })

  it('counts and opens every app of a matching type, not only the search hits', async () => {
    const response = miniAppsResponse()
    for (const app of response.data.apps.slice(1, 3))
      app.category = 'Games'
    capacitorHttpGet.mockResolvedValueOnce(response)
    const wrapper = mountModal()
    await flushPromises()
    await wrapper.get('[aria-label="Search"]').trigger('click')
    await wrapper.get('input').setValue('games')
    await flushPromises()
    const row = wrapper.get('.type-row')
    expect(row.text()).toContain('2 apps')
    await row.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('1inch')
    expect(wrapper.text()).toContain('Uniswap')
    expect(wrapper.text()).not.toContain('Polymarket')
    wrapper.unmount()
  })

  function stubStats(apps: { id: string, scope: string, uniqueOpens7d?: number, opens7d?: number, activeSaves?: number }[]) {
    const stats = { version: 1, generatedAt: new Date().toISOString(), apps }
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('stats.json')
      ? Promise.resolve({ status: 200, json: () => Promise.resolve(stats), headers: new Headers() })
      : Promise.resolve({ text: () => Promise.resolve('window.__provider = true') })))
  }

  function mountWithPayStats() {
    const response = miniAppsResponse()
    response.data.apps[1].description = 'Better rates than Uniswap'
    for (const app of response.data.apps.slice(1, 3))
      app.category = 'Shopping & deals'
    capacitorHttpGet.mockResolvedValueOnce(response)
    stubStats([
      { id: 'evm/1inch', scope: 'evm/1inch', uniqueOpens7d: 100, opens7d: 100 },
      { id: 'evm/uniswap', scope: 'evm/uniswap', uniqueOpens7d: 10, opens7d: 10 },
    ])
    return mountModal()
  }

  it('returns from See all to Discover and keeps Trending on category pages after sorting', async () => {
    const wrapper = mountWithPayStats()
    await flushPromises()
    expect(wrapper.text()).toContain('Browse by category')
    const seeAll = wrapper.findAll('.section-head button').find(button => button.text() === 'See all')!
    await seeAll.trigger('click')
    expect(wrapper.text()).not.toContain('Browse by category')
    getHardwareBackHandler()?.(vi.fn())
    await flushPromises()
    expect(wrapper.text()).toContain('Browse by category')

    await wrapper.findAll('.tabs button').find(button => button.text() === 'Pay')!.trigger('click')
    expect(wrapper.text()).toContain('Trending in Pay')
    const select = wrapper.get('.list-bar select')
    await select.setValue('name')
    expect(wrapper.text()).not.toContain('Trending in Pay')
    await select.setValue('opens7d')
    expect(wrapper.text()).toContain('Trending in Pay')
    await select.setValue('name')
    await wrapper.findAll('.tabs button')[0]!.trigger('click')
    expect(wrapper.text()).toContain('Browse by category')

    await wrapper.get('[aria-label="All My Apps"]').trigger('click')
    getHardwareBackHandler()?.(vi.fn())
    await flushPromises()
    expect(wrapper.text()).toContain('Browse by category')
    wrapper.unmount()
  })

  function mountWithNewApps(categories = ['Shopping & deals', 'Shopping & deals']) {
    const response = miniAppsResponse()
    const [submission] = response.data.apps[7]!.submissions
    const submittedAt = new Date().toISOString()
    for (const [i, app] of response.data.apps.slice(1, 1 + categories.length).entries())
      Object.assign(app, { category: categories[i], submissions: [{ ...submission, submittedAt }] })
    capacitorHttpGet.mockResolvedValueOnce(response)
    return mountModal()
  }

  it('opens Recently added as its own page with heart counts, and returns to Discover', async () => {
    const wrapper = mountWithNewApps()
    await flushPromises()
    const rows = () => wrapper.findAllComponents({ name: 'MiniAppRow' })
    expect(rows().map(row => row.props('saves'))).toEqual([undefined, undefined])
    await wrapper.findAll('.section-head').find(head => head.text().includes('New this week'))!.get('button').trigger('click')
    expect(wrapper.get('.saved-head').text()).toContain('New this week')
    expect(wrapper.find('.hero').exists()).toBe(false)
    expect(rows().map(row => [row.props('dapp').name, row.props('saves')])).toEqual([['1inch', 0], ['Uniswap', 0]])
    getHardwareBackHandler()?.(vi.fn())
    await flushPromises()
    expect(wrapper.text()).toContain('Browse by category')
    expect(closeModal).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('leaves the Recently added page for the group tab from a detail See all', async () => {
    const wrapper = mountWithNewApps()
    await flushPromises()
    await wrapper.findAll('.section-head').find(head => head.text().includes('New this week'))!.get('button').trigger('click')
    wrapper.findComponent({ name: 'MiniAppRow' }).vm.$emit('details')
    await flushPromises()
    await wrapper.get('.detail .section-head button').trigger('click')
    await flushPromises()
    expect(wrapper.find('.saved-head').exists()).toBe(false)
    expect(wrapper.get('.tabs [aria-pressed=true]').text()).toBe('Pay')
    wrapper.unmount()
  })

  it('keeps the Recently added sort across group chips, including Other', async () => {
    const wrapper = mountWithNewApps(['Shopping & deals', 'Games'])
    await flushPromises()
    await wrapper.findAll('.section-head').find(head => head.text().includes('New this week'))!.get('button').trigger('click')
    const chips = () => wrapper.findAll('.chips button')
    expect(chips().map(chip => chip.text())).toEqual(['All', 'Pay', 'Save', 'Earn', 'Other'])
    await wrapper.get('.fresh-bar select').setValue('name')
    await chips().find(chip => chip.text() === 'Other')!.trigger('click')
    expect(wrapper.get('.fresh-bar').text()).toContain('1 app')
    expect(wrapper.findAllComponents({ name: 'MiniAppRow' }).map(row => row.props('dapp').name)).toEqual(['Uniswap'])
    expect((wrapper.get('.fresh-bar select').element as HTMLSelectElement).value).toBe('name')
    getHardwareBackHandler()?.(vi.fn())
    await flushPromises()
    expect(wrapper.text()).toContain('Browse by category')
    wrapper.unmount()
  })

  it('shows skeletons instead of empty Discover sections while the catalog loads', async () => {
    capacitorHttpGet.mockReturnValueOnce(new Promise(() => {}))
    const wrapper = mountModal()
    await flushPromises()
    expect(wrapper.findAll('.skeleton').length).toBeGreaterThan(5)
    expect(wrapper.text()).not.toContain('Browse by category')
    wrapper.unmount()
  })

  it('closes the catalog on back from the Pay tab', async () => {
    const wrapper = mountWithPayStats()
    await flushPromises()
    await wrapper.findAll('.tabs button').find(button => button.text() === 'Pay')!.trigger('click')
    getHardwareBackHandler()?.(vi.fn())
    expect(closeModal).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('lists the top 50 Pay apps with ranks from See all, and returns to the Pay tab', async () => {
    const response = miniAppsResponse()
    const base = response.data.apps[1]!
    const apps = Array.from({ length: 55 }, (_, i) => ({ ...base, id: `evm/pay-${i}`, slug: `pay-${i}`, name: `Pay ${String(i).padStart(2, '0')}`, url: `https://pay-${i}.example/`, category: 'Shopping & deals' }))
    const game = { ...base, id: 'evm/game', slug: 'game', name: 'Game', url: 'https://game.example/', category: 'Games' }
    capacitorHttpGet.mockResolvedValueOnce({ status: 200, data: { ...response.data, apps: [...apps, game] } })
    stubStats([
      ...apps.map((app, i) => ({ id: app.id, scope: app.id, uniqueOpens7d: 1000 - i * 10, activeSaves: 10 + i * 10 })),
      { id: 'evm/game', scope: 'evm/game', uniqueOpens7d: 5000, activeSaves: 5000 },
    ])
    const wrapper = mountModal()
    await flushPromises()
    await wrapper.findAll('.tabs button').find(button => button.text() === 'Pay')!.trigger('click')
    expect(wrapper.findAll('.rank')).toHaveLength(10)
    const head = wrapper.findAll('.section-head').find(item => item.text().includes('Trending in Pay'))!
    await head.get('button').trigger('click')
    const names = () => wrapper.findAllComponents({ name: 'MiniAppRow' }).map(row => row.props('dapp').name)
    expect(wrapper.get('.saved-head').text()).toBe('Trending in Pay')
    expect(wrapper.find('.chips').exists()).toBe(false)
    expect(wrapper.get('.fresh-bar').text()).toContain('50 apps')
    expect(names().slice(0, 2)).toEqual(['Pay 00', 'Pay 01'])
    expect(wrapper.find('.ranked').exists()).toBe(true)
    await wrapper.get('.fresh-bar select').setValue('activeSaves')
    expect(names()[0]).toBe('Pay 49')
    expect(wrapper.find('.ranked').exists()).toBe(true)
    await wrapper.get('.fresh-bar select').setValue('name')
    expect(names()[0]).toBe('Pay 00')
    expect(wrapper.find('.ranked').exists()).toBe(false)
    getHardwareBackHandler()?.(vi.fn())
    await flushPromises()
    expect(wrapper.get('.tabs [aria-pressed=true]').text()).toBe('Pay')
    expect(wrapper.findAll('.rank')).toHaveLength(10)
    expect(closeModal).not.toHaveBeenCalled()

    await wrapper.findAll('.tabs button')[0]!.trigger('click')
    await wrapper.findAll('.section-head').find(item => item.text().includes('Trending now'))!.get('button').trigger('click')
    expect(wrapper.get('.saved-head').text()).toBe('Trending now')
    expect(names().slice(0, 2)).toEqual(['Game', 'Pay 00'])
    const chip = (label: string) => wrapper.findAll('.chips button').find(button => button.text() === label)!
    await chip('Other').trigger('click')
    expect(names()).toEqual(['Game'])
    await chip('Pay').trigger('click')
    expect(names()).not.toContain('Game')
    expect(wrapper.get('.saved-head').text()).toBe('Trending now')
    getHardwareBackHandler()?.(vi.fn())
    await flushPromises()
    expect(wrapper.get('.tabs [aria-pressed=true]').text()).toBe('Discover')
    wrapper.unmount()
  })

  it('keeps search relevance order when a group is picked in the search switch', async () => {
    const wrapper = mountWithPayStats()
    await flushPromises()
    await wrapper.get('[aria-label="Search"]').trigger('click')
    await wrapper.get('input').setValue('Uniswap')
    await flushPromises()
    await wrapper.findAll('.switch button').find(button => button.text() === 'Pay')!.trigger('click')
    expect(wrapper.get('.top-result').text()).toContain('Uniswap')
    expect(wrapper.get('.top-result').text()).not.toContain('1inch')
    expect(wrapper.find('.list-bar').exists()).toBe(false)
    expect(trackMyAppsMetric).toHaveBeenCalledWith({ event: 'catalog_view', tab: 'Pay' })
    wrapper.unmount()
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
    await showAllApps(wrapper)
    const processNextHandler = vi.fn()
    const hardwareBackHandler = getHardwareBackHandler()
    await wrapper.find('[data-testid="dapp-button-https-app-uniswap-org"]').trigger('pointerdown')
    await new Promise(resolve => setTimeout(resolve, 500))
    expect(wrapper.findComponent(MiniAppMenu).props('app')).toMatchObject({ name: 'Uniswap' })

    hardwareBackHandler!(processNextHandler)
    await wrapper.vm.$nextTick()

    expect(wrapper.findComponent(MiniAppMenu).exists()).toBe(false)
    expect(processNextHandler).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('includes reachable entries in the app list and search, and hides untyped entries for EVM', async () => {
    const wrapper = mountModal()
    await flushPromises()
    await showAllApps(wrapper)

    expect(capacitorHttpGet).toHaveBeenCalledOnce()
    expect(wrapper.find('[data-testid="dapp-button-https-roundtrip-example"]').exists()).toBe(true)
    await wrapper.find('input').setValue('Roundtrip')
    await flushPromises()
    expect(wrapper.find('[data-testid="featured-dapp-button-https-roundtrip-example"]').exists()).toBe(true)

    await wrapper.find('input').setValue('')
    await wrapper.findAll('[role="radio"]').find(item => item.text() === 'EVM')!.trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="dapp-button-https-roundtrip-example"]').exists()).toBe(false)
  })

  it('blocks repeated taps while first open is pending', async () => {
    const deferred = createDeferred<{ id: string }>()
    openWebView.mockImplementationOnce(() => deferred.promise)

    const wrapper = mountModal()
    await flushPromises()
    await showAllApps(wrapper)

    const targetButton = wrapper.find('[data-testid="open-dapp-button-https-app-uniswap-org"]')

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
    await showAllApps(wrapper)

    const allButtons = wrapper.findAll('[data-testid^="open-dapp-button-"], [data-testid^="open-dapp-button-"]')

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
    await showAllApps(wrapper)

    const targetButton = wrapper.find('[data-testid="open-dapp-button-https-app-uniswap-org"]')

    await targetButton.trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="dapp-icon-loading-https-app-uniswap-org"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="dapp-icon-loading-https-polymarket-com"]').exists()).toBe(false)

    deferred.resolve({ id: 'main-webview' })
    await flushPromises()
  })

  it('spins the detail Open button while that Mini App opens', async () => {
    const deferred = createDeferred<{ id: string }>()
    openWebView.mockImplementationOnce(() => deferred.promise)
    const wrapper = mountModal()
    await flushPromises()
    await wrapper.get('[aria-label="Search"]').trigger('click')
    await wrapper.get('input').setValue('Roundtrip')
    await flushPromises()
    await wrapper.get('[data-testid="featured-dapp-button-https-roundtrip-example"]').trigger('click')
    const open = wrapper.get('.detail .actions .open')
    expect(open.find('.spinner').exists()).toBe(false)
    expect(open.get('span').classes()).not.toContain('opacity-0')

    await open.trigger('click')
    await flushPromises()

    expect(open.attributes('aria-busy')).toBe('true')
    expect(open.find('.spinner').exists()).toBe(true)
    expect(open.get('span').classes()).toContain('opacity-0')

    deferred.resolve({ id: 'main-webview' })
    await flushPromises()
  })

  it('flies the logo from the tapped row while the Mini App opens, and cancels on hardware back', async () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return this.tagName === 'IMG' ? new DOMRect(24, 300, 56, 56) : new DOMRect()
    })
    onTestFinished(() => void vi.mocked(Element.prototype.getBoundingClientRect).mockRestore())
    openWebView.mockReturnValue(new Promise(() => {}))
    const wrapper = mountModal()
    await flushPromises()
    await showAllApps(wrapper)
    const splash = () => wrapper.findComponent({ name: 'MiniAppLaunchSplash' }).props('modelValue')
    expect(splash()).toBeUndefined()
    await wrapper.get('[aria-label="Open Uniswap"]').trigger('click')
    expect(splash()).toMatchObject({ app: { name: 'Uniswap' }, icon: { x: 24, y: 300 } })
    expect(openingMiniAppUrl.value).toBe('https://app.uniswap.org/')
    await flushPromises()
    getHardwareBackHandler()?.(vi.fn())
    expect(openingMiniAppUrl.value).toBeNull()
    expect(closeModal).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('unlocks and removes loading indicator when opening fails', async () => {
    openWebView.mockRejectedValueOnce(new Error('open failed'))

    const wrapper = mountModal()
    await flushPromises()
    await showAllApps(wrapper)

    const targetButton = wrapper.find('[data-testid="open-dapp-button-https-app-uniswap-org"]')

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

    await showAllApps(wrapper)

    expect(wrapper.find(`[data-testid="dapp-button-${toUrlTestId(demoUrl)}"]`).exists()).toBe(true)
  })

  it('falls back through the Google favicon, then to the fallback icon, when image loading fails', async () => {
    const wrapper = mountModal()
    await flushPromises()
    await showAllApps(wrapper)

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
    await wrapper.get('input').trigger('keydown.enter')
    await flushPromises()
    expect(openWebView).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://searched.example/' }))
    wrapper.unmount()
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
    await showAllApps(wrapper)

    const uniswapRow = wrapper.find('[data-testid="dapp-button-https-app-uniswap-org"]')
    expect(uniswapRow.exists()).toBe(true)
    expect(uniswapRow.text()).toContain('https://app.uniswap.org')
  })

  it('uses description from remote JSON when available', async () => {
    const wrapper = mountModal()
    await flushPromises()
    await showAllApps(wrapper)

    const featuredButton = wrapper.find('[data-testid="dapp-button-https-evm-mini-wallet-vercel-app"]')
    expect(featuredButton.text()).toContain('Test wallet')
  })

  it('keeps emitting miniapp_opened when opening an app from the marketplace', async () => {
    const wrapper = mountModal()
    await flushPromises()
    await showAllApps(wrapper)

    await wrapper.find('[data-testid="open-dapp-button-https-evm-mini-wallet-vercel-app"]').trigger('click')
    await flushPromises()

    expect(trackDAppOpened).toHaveBeenCalledWith('https://evm-mini-wallet.vercel.app/', 'EVM Mini Wallet', 'featured')
  })

  it('starts search with recently opened and popular apps, and shows recent searches only after tapping the bar', async () => {
    const wrapper = mountModal(MiniAppsModal, { view: 'search' })
    await flushPromises()
    useMiniApps().addRecentlyViewed({ url: 'https://app.uniswap.org', name: 'Uniswap', icon: '' })
    useMiniApps().addRecentSearch('bridge')
    await flushPromises()
    const headings = () => wrapper.findAll('.search-label, .section-head h2').map(heading => heading.text())
    expect(headings()).toEqual(['Recently opened', 'Popular'])
    await wrapper.get('input').trigger('focusin')
    expect(headings()).toEqual(['Recently opened', 'Recent searches', 'Popular'])
    await wrapper.findAll('.search-head button')[1]!.trigger('click')
    expect(headings()).toEqual(['Recently opened', 'Try searching', 'Popular'])
    await wrapper.get('.search-head button').trigger('click')
    expect(headings()).toEqual(['Try searching', 'Popular'])
    expect(useMiniApps().recentlyViewedDApps).toEqual([])
    expect(openWebView).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('lists the four newest opened apps that are not in My Apps, per category', async () => {
    const response = miniAppsResponse()
    const shop = { ...response.data.apps[1]!, id: 'evm/shop', slug: 'shop', name: 'Shop', url: 'https://shop.example/nimiq', category: 'Shopping & deals' }
    capacitorHttpGet.mockResolvedValueOnce({ status: 200, data: { ...response.data, apps: [...response.data.apps, shop] } })
    const wrapper = mountModal(MiniAppsModal, { view: 'search' })
    await flushPromises()
    const names = () => wrapper.findAll('.recent span').map(name => name.text())
    expect(wrapper.text()).not.toContain('Recently opened')
    for (const [name, url] of Object.entries({ 'OpenSea': 'https://opensea.io', '1inch': 'https://1inch.com/', 'Typed': 'https://typed.example/', 'Shop': 'https://shop.example/nimiq', 'Aave': 'https://app.aave.com', 'Uniswap': 'https://app.uniswap.org' }))
      useMiniApps().addRecentlyViewed({ url, name, icon: '' })
    useMyApps().toggle('evm/uniswap', 'detail')
    await flushPromises()
    expect(names()).toEqual(['Aave', 'Shop', 'Typed', '1inch'])

    const tab = (label: string) => wrapper.findAll('.switch button').find(button => button.text() === label)!
    await tab('Save').trigger('click')
    expect(wrapper.text()).not.toContain('Recently opened')
    await tab('Pay').trigger('click')
    expect(names()).toEqual(['Shop'])
    await wrapper.get('.recent button').trigger('click')
    await flushPromises()
    expect(openWebView).toHaveBeenCalledOnce()
    expect(openWebView).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://shop.example/nimiq' }))
    expect(trackDAppOpened).toHaveBeenCalledWith('https://shop.example/nimiq', 'Shop', 'recent')
    wrapper.unmount()
  })

  it('matches recently opened apps stored with a full URL to their listing', async () => {
    const wrapper = mountModal(MiniAppsModal, { view: 'search' })
    await flushPromises()
    useMiniApps().recentlyViewedDApps = [
      { url: 'https://app.uniswap.org/', name: 'Uniswap', icon: '' },
      { url: 'https://app.aave.com/markets', name: 'Aave', icon: '' },
      { url: 'https://app.aave.com/', name: 'Aave', icon: '' },
    ]
    useMyApps().toggle('evm/uniswap', 'detail')
    await flushPromises()
    expect(wrapper.findAll('.recent span').map(name => name.text())).toEqual(['Aave'])
    wrapper.unmount()
  })

  it('offers the two most added apps per category, or eight of the picked one', async () => {
    const response = miniAppsResponse()
    const base = response.data.apps[1]!
    const apps = Object.entries({ 'Games': 'Game', 'Earning': 'Earn', 'Shopping & deals': 'Pay' }).flatMap(([category, name]) =>
      Array.from({ length: 9 }, (_, i) => ({ ...base, id: `evm/${name.toLowerCase()}-${i}`, slug: `${name.toLowerCase()}-${i}`, name: `${name} ${i}`, url: `https://${name.toLowerCase()}-${i}.example/`, category })))
    capacitorHttpGet.mockResolvedValueOnce({ status: 200, data: { ...response.data, apps } })
    stubStats(apps.map((app, i) => ({ id: app.id, scope: app.id, activeSaves: 1000 - (i % 9 === 8 ? -100 : i) * 10 })))
    const wrapper = mountModal(MiniAppsModal, { view: 'search' })
    await flushPromises()
    const covers = () => wrapper.findAll('.covers strong').map(name => name.text())
    expect(covers()).toEqual(['Pay 8', 'Pay 0', 'Earn 8', 'Earn 0', 'Game 8', 'Game 0'])
    await wrapper.findAll('.switch button').find(button => button.text() === 'Pay')!.trigger('click')
    expect(covers()).toEqual(['Pay 8', 'Pay 0', 'Pay 1', 'Pay 2', 'Pay 3', 'Pay 4', 'Pay 5', 'Pay 6'])
    expect(wrapper.find('.chips').exists()).toBe(false)
    await wrapper.get('.covers button').trigger('click')
    expect(wrapper.get('.detail').text()).toContain('Pay 8')
    expect(openWebView).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('searches only the picked category and offers the matches in the others', async () => {
    const wrapper = mountWithPayStats()
    await flushPromises()
    await wrapper.get('[aria-label="Search"]').trigger('click')
    const pick = (name: string) => wrapper.findAll('.switch button').find(button => button.text() === name)!.trigger('click')
    const names = () => wrapper.findAllComponents({ name: 'MiniAppRow' }).map(row => row.props('dapp').name)
    await pick('Pay')
    await wrapper.get('input').setValue('Uniswap')
    await flushPromises()
    expect(wrapper.get('.switch [aria-pressed=true]').text()).toBe('Pay')
    expect(names()).toEqual(['Uniswap', '1inch'])
    await wrapper.get('input').setValue('Polymarket')
    await flushPromises()
    expect(names()).toEqual([])
    expect(wrapper.get('.elsewhere').text()).toContain('No Pay apps for “Polymarket”')
    expect(wrapper.get('.elsewhere').text()).toContain('1 app matches in other categories.')
    await wrapper.get('.elsewhere button').trigger('click')
    expect(wrapper.get('.switch [aria-pressed=true]').text()).toBe('All')
    expect(names()).toEqual(['Polymarket'])
    await pick('Pay')
    await wrapper.get('input').setValue('zzzzzz')
    await flushPromises()
    expect(wrapper.find('.elsewhere').exists()).toBe(false)
    expect(wrapper.text()).toContain('No apps found.')
    wrapper.unmount()
  })

  it('opens the top result on Enter and remembers the search', async () => {
    const wrapper = mountModal()
    await flushPromises()
    await wrapper.get('header.catalog-bar button[aria-label="Search"]').trigger('click')
    await wrapper.get('input').trigger('focusin')
    await wrapper.get('input').setValue('Uniswap')
    await wrapper.get('input').trigger('keydown.enter')
    await flushPromises()
    expect(wrapper.get('.detail').text()).toContain('Uniswap')
    expect(openWebView).not.toHaveBeenCalled()
    getHardwareBackHandler()?.(vi.fn())
    await wrapper.get('input').setValue('')
    await flushPromises()
    expect(wrapper.text()).toContain('Recent searches')
    expect(wrapper.find('.chips').text()).toContain('Uniswap')
    wrapper.unmount()
  })

  it('leaves the collection when Enter is pressed before the search text updates', async () => {
    const response = miniAppsResponse()
    capacitorHttpGet.mockResolvedValueOnce({ status: 200, data: { ...response.data, collections: [{ id: 'lending', title: 'Lending', description: '', apps: ['evm/aave'] }] } })
    const wrapper = mountModal()
    await flushPromises()
    await wrapper.get('.collection').trigger('click')
    const input = wrapper.get<HTMLInputElement>('input')
    input.element.value = 'Uniswap'
    await input.trigger('keydown.enter')
    await flushPromises()
    expect(wrapper.get('.identity strong').text()).toBe('Uniswap')
    wrapper.unmount()
  })

  it('shows a retry after the catalog fetch fails and loads the list on retry', async () => {
    capacitorHttpGet.mockRejectedValueOnce(new Error('offline'))
    const wrapper = mountModal()
    await flushPromises()

    expect(wrapper.find('.skeleton').exists()).toBe(false)
    const error = wrapper.find('[data-testid="mini-apps-load-error"]')
    expect(error.exists()).toBe(true)

    await error.find('ion-button').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="mini-apps-load-error"]').exists()).toBe(false)
    await showAllApps(wrapper)
    expect(wrapper.find('[data-testid="dapp-button-https-evm-mini-wallet-vercel-app"]').exists()).toBe(true)
  })

  it('builds the nimpay.app report url for awesome-list apps and the abuse form for others', async () => {
    mountModal()
    await flushPromises()

    const { useMiniApps } = await import('@/stores/mini-apps')
    const store = useMiniApps()

    expect(store.getMiniAppReportUrl('https://evm-mini-wallet.vercel.app/')).toBe('https://nimpay.app/miniapps/evm/evm-mini-wallet/report')
    expect(store.getMiniAppReportUrl('https://evm-mini-wallet.vercel.app')).toBe('https://nimpay.app/miniapps/evm/evm-mini-wallet/report')
    expect(store.getMiniAppReportUrl('https://not-in-the-list.example/')).toBe('https://github.com/nimiq/awesome/issues/new?template=report-abuse.yml&listing_type=Mini+app&target=https%3A%2F%2Fnot-in-the-list.example%2F')
  })

  it('seeds selected user language, fiat, network and app version into the mini-app preShowScript', async () => {
    const { useApp, Fiat } = await import('@/stores/app')
    const wrapper = mountModal()
    await flushPromises()
    await showAllApps(wrapper)
    const app = useApp()
    app.language = 'es'
    app.selectedFiat = Fiat.EUR
    await flushPromises()

    await wrapper.find('[data-testid="open-dapp-button-https-app-uniswap-org"]').trigger('click')
    await flushPromises()

    expect(openWebView).toHaveBeenCalledTimes(1)
    const [[firstArg]] = openWebView.mock.calls as unknown as Array<[{ preShowScript: string }]>
    expect(firstArg.preShowScript).toContain('window.__NIMIQ_PAY__={"lang":"es","userFiat":"EUR","network":"mainnet","version":"2.24.1"}')
    expect(firstArg.preShowScript.startsWith('if(location.origin==="https://app.uniswap.org"){')).toBe(true)
  })
})

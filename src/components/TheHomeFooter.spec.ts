import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, reactive, ref } from 'vue'

const showAnimations = ref(false)
const isNimiqAsset = ref(true)
const myApps = reactive({
  enabled: true,
  appTiles: [] as Array<{ id: string, appUrl: string, name: string }>,
  iconFor: (appUrl: string) => `${appUrl}icon.png`,
})
const featuredDApps = ref<Array<{ name: string, url: string, icon: string }>>([])
const nonFeaturedDApps = ref<Array<{ name: string, url: string, icon: string }>>([])
const recentlyViewedDApps = ref<Array<{ name: string, url: string, icon: string }>>([])
const knownIcons = ref<Record<string, string>>({})

const showModal = vi.fn()
const initializeFlow = vi.fn()

vi.mock('@ionic/vue', () => ({
  IonButton: defineComponent({
    template: '<button><slot /></button>',
  }),
}))

vi.mock('motion-v', () => ({
  motion: {
    div: defineComponent({
      template: '<div><slot /></div>',
    }),
  },
}))

vi.mock('pinia', () => ({
  storeToRefs: (store: unknown) => store,
}))

vi.mock('@/components/AssetSwitcher.vue', () => ({
  default: defineComponent({
    template: '<div class="asset-switcher" />',
  }),
}))

vi.mock('@/composables/useDevice', () => ({
  useDevice: () => ({
    isIOS: false,
  }),
}))

vi.mock('@/composables/useModal', () => ({
  Modal: {
    MiniApps: 'MiniApps',
  },
  useModal: () => ({
    showModal,
  }),
}))

vi.mock('@/lib', () => ({
  isMiniAppsEnabled: true,
}))

vi.mock('@/lib/flows', () => ({
  initializeFlow,
}))

vi.mock('@/lib/flows/steps.types', () => ({
  FlowName: {
    Payment: 'payment',
  },
}))

vi.mock('@/stores/app', () => ({
  useApp: () => ({
    showAnimations,
    isNimiqAsset,
  }),
}))

vi.mock('@/stores/mini-apps', () => ({
  useMiniApps: () => ({
    featuredDApps,
    nonFeaturedDApps,
    recentlyViewedDApps,
    iconForUrl: (url: string) => knownIcons.value[url.replace(/\/$/, '')],
  }),
  stripTrailingSlash: (url: string) => url.replace(/\/$/, ''),
}))

vi.mock('@/stores/my-apps', () => ({
  useMyApps: () => myApps,
}))

enableAutoUnmount(afterEach)

async function mountFooter(page = 0) {
  const { default: TheHomeFooter } = await import('./TheHomeFooter.vue')
  const wrapper = mount(TheHomeFooter, {
    props: {
      'isPaymentDisabled': false,
      page,
      'onUpdate:page': (next: number) => wrapper.setProps({ page: next }),
    },
    global: {
      mocks: {
        $t: (value: string) => value,
      },
    },
  })
  return wrapper
}

function app(name: string) {
  return { id: `app https://${name}.app/`, appUrl: `https://${name}.app/`, name }
}

describe('theHomeFooter', () => {
  beforeEach(() => {
    showAnimations.value = false
    isNimiqAsset.value = true
    myApps.enabled = true
    myApps.appTiles = [app('swap'), app('alpha'), app('beta'), app('zeta')]
    featuredDApps.value = [{ name: 'Featured', url: 'https://featured.app', icon: 'featured.png' }]
    nonFeaturedDApps.value = [
      { name: 'Zeta', url: 'https://zeta.app', icon: 'zeta.png' },
      { name: 'Alpha', url: 'https://alpha.app', icon: 'alpha.png' },
      { name: 'Beta', url: 'https://beta.app', icon: 'beta.png' },
    ]
    recentlyViewedDApps.value = [
      { name: 'Zeta', url: 'https://zeta.app', icon: 'zeta.png' },
      { name: 'Beta', url: 'https://beta.app', icon: 'beta.png' },
    ]
    knownIcons.value = {}
    showModal.mockReset()
    initializeFlow.mockReset()
  })

  it('stacks the first three kept apps', async () => {
    const wrapper = await mountFooter()
    expect(wrapper.findAll('img').map(img => img.attributes('src'))).toEqual(['https://swap.app/icon.png', 'https://alpha.app/icon.png', 'https://beta.app/icon.png'])
    expect(wrapper.find('[data-testid="footer-catalog-glyph"]').exists()).toBe(false)

    myApps.appTiles = [app('swap')]
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="my-apps-stack"]').element.firstElementChild!.getAttribute('data-testid')).toBe('footer-catalog-glyph')
    expect(wrapper.findAll('img').map(img => img.attributes('src'))).toEqual(['https://swap.app/icon.png'])

    myApps.appTiles = []
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="footer-catalog-glyph"]').exists()).toBe(true)
    expect(wrapper.findAll('img')).toHaveLength(0)
  })

  it('goes to My Apps from Home and back from My Apps', async () => {
    const wrapper = await mountFooter()
    await wrapper.get('[aria-label="My Apps"]').trigger('click')
    expect(wrapper.props('page')).toBe(1)

    await wrapper.setProps({ page: 2 })
    await wrapper.get('[aria-label="Back to Home"]').trigger('click')
    expect(wrapper.props('page')).toBe(0)
    expect(wrapper.find('[aria-label="My Apps"]').exists()).toBe(true)
    expect(showModal).not.toHaveBeenCalled()
  })

  it('falls back through the Google favicon, then to the globe icon, when a footer image fails to load', async () => {
    const { MINI_APP_FALLBACK_ICON } = await import('@/lib/mini-app-icons')
    const { getGoogleFaviconUrl } = await import('@/lib/site-metadata')
    const wrapper = await mountFooter()

    const img = wrapper.find('img')
    await img.trigger('error')
    expect(img.attributes('src')).toBe(getGoogleFaviconUrl('https://swap.app/'))

    await img.trigger('error')
    expect(img.attributes('src')).toBe(MINI_APP_FALLBACK_ICON)
  })

  it('passes the analytics source when opening the payment flow', async () => {
    const wrapper = await mountFooter()

    await wrapper.findAll('button').find(button => button.text() === 'Pay')!.trigger('click')

    expect(initializeFlow).toHaveBeenCalledWith('payment', {
      isFullscreen: true,
      analyticsSource: 'footer_pay_button',
    })
  })

  describe('while My Apps is off', () => {
    const icons = (wrapper: Awaited<ReturnType<typeof mountFooter>>) => wrapper.findAll('img').map(img => img.attributes('src'))

    beforeEach(() => {
      myApps.enabled = false
    })

    it('opens the catalog instead of My Apps, and becomes the My Apps button once it is on', async () => {
      const wrapper = await mountFooter()
      expect(wrapper.find('[aria-label="My Apps"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="my-apps-stack"]').exists()).toBe(false)

      await wrapper.get('[aria-label="Mini Apps"]').trigger('click')
      expect(showModal).toHaveBeenCalledExactlyOnceWith('MiniApps', { analytics: { featureName: 'mini_apps', source: 'footer' } })
      expect(wrapper.props('page')).toBe(0)

      myApps.enabled = true
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[aria-label="Mini Apps"]').exists()).toBe(false)
      expect(icons(wrapper)).toEqual(['https://swap.app/icon.png', 'https://alpha.app/icon.png', 'https://beta.app/icon.png'])
    })

    it('leads with the one most recent Mini App, then featured, then the others by name', async () => {
      expect(icons(await mountFooter())).toEqual(['zeta.png', 'featured.png', 'alpha.png'])

      recentlyViewedDApps.value = []
      expect(icons(await mountFooter())).toEqual(['featured.png', 'alpha.png', 'beta.png'])
    })

    it('prefers the catalog\'s icon over the one stored with a recent Mini App', async () => {
      featuredDApps.value = []
      nonFeaturedDApps.value = []
      recentlyViewedDApps.value = [{ name: 'Beta', url: 'https://beta.app', icon: 'https://t2.gstatic.com/faviconV2?url=beta.app' }]
      knownIcons.value = { 'https://beta.app': 'awesome-beta.png' }

      expect(icons(await mountFooter())).toEqual(['awesome-beta.png'])
    })
  })
})

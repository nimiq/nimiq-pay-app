import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, reactive, ref } from 'vue'

const showAnimations = ref(false)
const isNimiqAsset = ref(true)
const myApps = reactive({
  appTiles: [] as Array<{ id: string, appUrl: string, name: string }>,
  iconFor: (appUrl: string) => `${appUrl}icon.png`,
})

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
    myApps.appTiles = [app('swap'), app('alpha'), app('beta'), app('zeta')]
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
})

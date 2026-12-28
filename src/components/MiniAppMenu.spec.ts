import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { miniAppOpenDeeplink } from '@/lib/mini-app-deeplink'
import MiniAppMenu from './MiniAppMenu.vue'

const { browserOpen, shareShare } = vi.hoisted(() => ({
  browserOpen: vi.fn(() => Promise.resolve()),
  shareShare: vi.fn(() => Promise.resolve()),
}))

vi.mock('@capacitor/browser', () => ({ Browser: { open: browserOpen } }))
vi.mock('@capacitor/share', () => ({ Share: { share: shareShare } }))
vi.mock('@/stores/mini-apps', () => ({
  useMiniApps: () => ({ getMiniAppReportUrl: (url: string) => `report:${url}` }),
}))

const app = { name: 'EVM Mini Wallet', url: 'https://evm-mini-wallet.vercel.app/', icon: '' }
const anchor = new DOMRect()

function mountMenu(props: InstanceType<typeof MiniAppMenu>['$props'], slots = {}) {
  return mount(MiniAppMenu, { props, slots, global: { mocks: { $t: (key: string) => key } } })
}

describe('miniAppMenu', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    browserOpen.mockClear()
    shareShare.mockClear()
  })

  it('shares the open-deeplink and closes', async () => {
    const wrapper = mountMenu({ app, anchor })
    await wrapper.get('[data-testid="mini-app-share-action"]').trigger('click')
    await flushPromises()
    expect(shareShare).toHaveBeenCalledWith({
      title: 'EVM Mini Wallet',
      text: 'Check out EVM Mini Wallet! You can try this Mini App in Nimiq Pay.',
      url: miniAppOpenDeeplink('https://evm-mini-wallet.vercel.app/'),
    })
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('opens the report page for the app and closes', async () => {
    const wrapper = mountMenu({ app, anchor })
    await wrapper.get('[data-testid="mini-app-report-action"]').trigger('click')
    expect(browserOpen).toHaveBeenCalledWith({ url: `report:${app.url}`, toolbarColor: '#0582CA' })
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('offers Add for an app outside My Apps and Remove for a saved one', async () => {
    const outside = mountMenu({ app, anchor, save: 'add' })
    expect(outside.get('[data-testid="mini-app-toggle-action"]').text()).toBe('Add')
    const saved = mountMenu({ app, anchor, save: 'remove' })
    expect(saved.get('[data-testid="mini-app-toggle-action"]').text()).toBe('Remove')
    await saved.get('[data-testid="mini-app-toggle-action"]').trigger('click')
    expect(saved.emitted('toggle')).toHaveLength(1)
  })

  it('hides the save action for apps that are not in the catalog', () => {
    const wrapper = mountMenu({ app, anchor })
    expect(wrapper.find('[data-testid="mini-app-toggle-action"]').exists()).toBe(false)
    expect(wrapper.find('.info').exists()).toBe(false)
  })

  it('renders custom actions for entries that are not apps', () => {
    const wrapper = mountMenu({ title: 'Mini App Catalog', anchor }, { actions: '<button class="action">Widgets</button>' })
    expect(wrapper.text()).toContain('Mini App Catalog')
    expect(wrapper.find('[data-testid="mini-app-share-action"]').exists()).toBe(false)
    expect(wrapper.get('.actions').text()).toBe('Widgets')
  })
})

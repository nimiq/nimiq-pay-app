import type { RowDApp } from '@/stores/mini-apps'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it, vi } from 'vitest'
import MiniAppRow from './MiniAppRow.vue'

vi.mock('@/stores/mini-apps', () => ({
  useMiniApps: () => ({ ensureBestIcon: vi.fn() }),
}))

interface RowProps {
  dapp: RowDApp
  saves?: number
  saved?: boolean
  disabled?: boolean
  buttonTestid?: string
  subtitleTestid?: string
}

function mountRow(props: RowProps) {
  return mount(MiniAppRow, {
    props,
    global: {
      stubs: {
        IonSkeletonText: { template: '<div class="skeleton" />' },
      },
    },
  })
}

const awesomeApp = { url: 'https://evm-mini-wallet.vercel.app/', name: 'EVM Mini Wallet', icon: '' }
const otherApp = { url: 'https://example.com/', name: 'Example', icon: '' }

describe('miniAppRow', () => {
  async function longPress(wrapper: ReturnType<typeof mountRow>) {
    await flushPromises()
    await wrapper.find('[data-testid="row"]').trigger('pointerdown')
    await new Promise(resolve => setTimeout(resolve, 500))
    await wrapper.find('[data-testid="row"]').trigger('click')
  }

  it('opens the menu on long press instead of the row tap', async () => {
    const wrapper = mountRow({ dapp: otherApp, buttonTestid: 'row' })
    await longPress(wrapper)

    expect(wrapper.emitted('menu')?.[0]).toEqual([{
      app: { name: 'Example', url: 'https://example.com/', icon: '' },
      anchor: expect.objectContaining({ top: expect.any(Number) }),
    }])
    expect(wrapper.emitted('open')).toBeUndefined()
  })

  it('does not open the menu on a long press while disabled', async () => {
    const wrapper = mountRow({ dapp: awesomeApp, disabled: true, buttonTestid: 'row' })
    await longPress(wrapper)
    expect(wrapper.emitted('menu')).toBeUndefined()
  })

  it('emits open when the row body is clicked', async () => {
    const wrapper = mountRow({ dapp: awesomeApp, buttonTestid: 'row' })
    await wrapper.find('[data-testid="row"]').trigger('click')
    expect(wrapper.emitted('open')).toHaveLength(1)
  })

  it('shows the heart count, counting the user\'s own heart before stats include it', () => {
    setActivePinia(createPinia())
    const subtitle = (props: Partial<RowProps>) => mountRow({ dapp: otherApp, subtitleTestid: 'subtitle', ...props }).find('[data-testid="subtitle"]')
    expect(subtitle({}).text()).toBe('https://example.com/')
    expect(subtitle({ saves: 0 }).text()).toContain('0 ·')
    expect(subtitle({ saves: 0, saved: true }).text()).toContain('1 ·')
    expect(subtitle({ saves: 0, saved: true }).find('.text-\\[\\#ff6b3d\\]').exists()).toBe(true)
    expect(subtitle({ saves: 1200, saved: true }).text()).toContain('1.2K ·')
  })
})

import type { RowDApp } from '@/stores/mini-apps'
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import MiniAppRow from './MiniAppRow.vue'

const REPORT_URL = 'https://nimpay.app/miniapps/evm/evm-mini-wallet/report'

vi.mock('@/stores/mini-apps', () => ({
  useMiniApps: () => ({
    getMiniAppReportUrl: (url: string) => (url.includes('evm-mini-wallet') ? REPORT_URL : undefined),
  }),
}))

interface RowProps {
  dapp: RowDApp
  removable?: boolean
  tappable?: boolean
  disabled?: boolean
  buttonTestid?: string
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
      reportUrl: undefined,
      removable: false,
    }])
    expect(wrapper.emitted('open')).toBeUndefined()
  })

  it('passes the report url and removable flag to the menu', async () => {
    const wrapper = mountRow({ dapp: awesomeApp, removable: true, buttonTestid: 'row' })
    await longPress(wrapper)

    expect(wrapper.emitted('menu')?.[0]).toEqual([{
      app: { name: 'EVM Mini Wallet', url: 'https://evm-mini-wallet.vercel.app/', icon: '' },
      reportUrl: REPORT_URL,
      removable: true,
    }])
  })

  it('does not open the menu on a long press while disabled', async () => {
    const wrapper = mountRow({ dapp: awesomeApp, disabled: true, buttonTestid: 'row' })
    await longPress(wrapper)
    expect(wrapper.emitted('menu')).toBeUndefined()
  })

  it('emits open when tappable and the row body is clicked', async () => {
    const wrapper = mountRow({ dapp: awesomeApp, buttonTestid: 'row' })
    await wrapper.find('[data-testid="row"]').trigger('click')
    expect(wrapper.emitted('open')).toHaveLength(1)
  })

  it('does not emit open when not tappable (parent owns the tap)', async () => {
    const wrapper = mountRow({ dapp: awesomeApp, tappable: false, buttonTestid: 'row' })
    await wrapper.find('[data-testid="row"]').trigger('click')
    expect(wrapper.emitted('open')).toBeUndefined()
  })
})

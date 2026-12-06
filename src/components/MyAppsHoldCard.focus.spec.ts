import type { Tile } from '@/lib/my-apps-reconcile'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'

vi.mock('@/stores/my-apps', () => ({ useMyApps: () => ({ tiles: [], nameFor: () => '', iconFor: () => '' }) }))
vi.mock('@/stores/mini-app-widgets', () => ({ useMiniAppWidgets: () => ({ active: true, views: [] }) }))
vi.mock('@/stores/app', () => ({ useApp: () => ({ showAnimations: false }) }))
vi.mock('pinia', () => ({ storeToRefs: <T>(store: T) => store }))
vi.mock('@/i18n/i18n-setup', () => ({ i18n: { t: (message: string) => message } }))

const { default: MyAppsHoldCard } = await import('./MyAppsHoldCard.vue')

const tile: Tile = { kind: 'app', id: 'app https://y.example/', appUrl: 'https://y.example/', name: 'Yonder', p: 0, r: 2, c: 0, w: 1, h: 1 }

describe('myAppsHoldCard with motion', () => {
  it('takes the focus when it opens and gives it back when it closes', async () => {
    const trigger = document.createElement('button')
    document.body.append(trigger)
    trigger.focus()
    const shown = ref(true)
    const props = { tile, anchor: { top: 100, bottom: 195, left: 150, right: 240 }, bounds: { top: 40, bottom: 800, left: 0, right: 390 } }
    const wrapper = mount(defineComponent(() => () => shown.value ? h(MyAppsHoldCard, props) : null), {
      global: { mocks: { $t: (message: string) => message } },
      attachTo: document.body,
    })
    await nextTick()
    const card = wrapper.get('[data-testid="my-apps-hold-card"]').element
    expect(document.activeElement).toBe(card)
    expect(card.getAttribute('style')).toContain('top: 205px')
    shown.value = false
    await nextTick()
    expect(document.activeElement).toBe(trigger)
    wrapper.unmount()
    trigger.remove()
  })
})

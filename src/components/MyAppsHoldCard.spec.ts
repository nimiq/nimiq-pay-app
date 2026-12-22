import type { WidgetFile } from '@/lib/mini-app-widgets'
import type { Tile } from '@/lib/my-apps-reconcile'
import type { WidgetView } from '@/stores/mini-app-widgets'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { MINI_APP_FALLBACK_ICON } from '@/lib/mini-app-icons'
import { getGoogleFaviconUrl } from '@/lib/site-metadata'

const { myApps, reducedMotion, showAnimations, widgets } = await vi.hoisted(async () => {
  const { reactive, ref } = await import('vue')
  return {
    myApps: reactive({
      tiles: [] as Tile[],
      nameFor: (appUrl: string) => `name of ${appUrl}`,
      iconFor: (appUrl: string) => `${appUrl}logo.png`,
    }),
    widgets: reactive({ active: true, views: [] as WidgetView[] }),
    showAnimations: ref(false),
    reducedMotion: ref(false),
  }
})

vi.mock('@/stores/my-apps', () => ({ useMyApps: () => myApps }))
vi.mock('@/stores/mini-app-widgets', () => ({ useMiniAppWidgets: () => widgets }))
vi.mock('@/stores/app', () => ({ useApp: () => ({ showAnimations }) }))
vi.mock('pinia', () => ({ storeToRefs: <T>(store: T) => store }))
vi.mock('@/i18n/i18n-setup', () => ({ i18n: { t: (message: string, values: Record<string, unknown> = {}) => message.replace(/\{(\w+)\}/g, (_, key) => String(values[key])) } }))
vi.mock('motion-v', () => ({
  motion: {
    div: defineComponent({ template: '<div><slot /></div>' }),
    span: defineComponent({ template: '<span><slot /></span>' }),
  },
  useReducedMotion: () => reducedMotion,
}))

const { default: MyAppsHoldCard } = await import('./MyAppsHoldCard.vue')
const { motion } = await import('motion-v')

enableAutoUnmount(afterEach)

const X = 'https://x.example/'
const catalog: Tile = { kind: 'catalog', id: 'catalog', p: 0, r: 0, c: 0, w: 4, h: 2 }
const alice: Tile = { kind: 'app', id: `app ${X}`, appUrl: X, name: 'Alice', p: 0, r: 2, c: 1, w: 2, h: 2, widget: { scope: X, widgetId: 'main' } }
const more: Tile = { kind: 'widget', id: `widget ${X}#more`, appUrl: X, widget: { scope: X, widgetId: 'more' }, p: 0, r: 4, c: 0, w: 4, h: 1 }
const icon: Tile = { kind: 'app', id: 'app https://y.example/', appUrl: 'https://y.example/', name: 'Yonder', p: 0, r: 2, c: 0, w: 1, h: 1 }
const file: WidgetFile = { widgets: [{ id: 'main' } as WidgetFile['widgets'][number]] }
const anchor = { top: 100, bottom: 195, left: 150, right: 240 } as DOMRect
const bounds = { top: 40, bottom: 800, left: 0, right: 390 } as DOMRect

function view(widgetId: string, extra: Partial<WidgetView> = {}): WidgetView {
  return { key: `${X}#${widgetId}`, scope: X, widgetId, appName: 'Alice', appIcon: '', size: '2x2', sizes: ['2x2'], value: { text: 'Hi' }, tone: 'neutral', rows: [], launchTitle: 'Alice', analyticsName: 'x.example', ...extra }
}

function render(tile: Tile, widgetFile: WidgetFile | null = file, pulseWidgets?: boolean) {
  return mount(MyAppsHoldCard, {
    props: { tile, anchor, bounds, widgetFile: widgetFile ?? undefined, pulseWidgets },
    global: { mocks: { $t: (message: string, values: Record<string, unknown> = {}) => message.replace(/\{(\w+)\}/g, (_, key) => String(values[key])) } },
  })
}

function actions(wrapper: ReturnType<typeof render>) {
  return wrapper.findAll('[data-testid="hold-card-action"]').map(button => button.text())
}

beforeEach(() => {
  myApps.tiles = [catalog, alice, more, icon]
  Object.assign(widgets, { active: true, views: [] })
  showAnimations.value = false
  reducedMotion.value = false
})

describe('myAppsHoldCard', () => {
  it('shows Share, Widgets and Remove for an app with widgets', async () => {
    for (const tile of [icon, alice, more]) {
      const wrapper = render(tile)
      expect(actions(wrapper)).toEqual(['Share', 'Widgets', 'Remove'])
      for (const button of wrapper.findAll('[data-testid="hold-card-action"]'))
        await button.trigger('click')
      expect(Object.keys(wrapper.emitted())).toEqual(expect.arrayContaining(['share', 'widgets', 'remove']))
    }
    const wrapper = render(icon)
    expect(wrapper.get('[data-testid="hold-card-name"]').text()).toBe('Yonder')
    expect(wrapper.get('[data-testid="hold-card-logo"]').attributes('src')).toBe('https://y.example/logo.png')
    await wrapper.get('[aria-label="About Yonder"]').trigger('click')
    expect(wrapper.emitted('info')).toHaveLength(1)
    expect(render(more).get('[data-testid="hold-card-name"]').text()).toBe(`name of ${X}`)
  })

  it('leaves every action a plain button without the pulse', () => {
    showAnimations.value = true
    for (const [tile, widgetFile] of [[icon, file], [alice, file], [catalog, null]] as const) {
      const wrapper = render(tile, widgetFile)
      expect(wrapper.findAll('[data-testid="hold-card-action"]')).toHaveLength(tile === catalog ? 2 : 3)
      for (const action of wrapper.findAll('[data-testid="hold-card-action"]')) {
        expect(action.element.tagName).toBe('BUTTON')
        expect(action.attributes('data-pulse')).toBeUndefined()
        expect(action.element.children).toHaveLength(2)
        expect(action.classes()).toEqual(expect.arrayContaining(action.text() === 'Remove' ? ['text-cherry', 'active:bg-cherry/[0.06]'] : ['text-space', 'active:bg-space/[0.04]']))
        expect(action.classes()).not.toEqual(expect.arrayContaining(['relative']))
        expect(action.classes()).not.toContain('bg-sky/10')
      }
      expect(wrapper.find('[data-pulse]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="hold-card-pulse"]').exists()).toBe(false)
    }
  })

  it('lights Widgets for Try it, with a ring inside it that pulses only while motion is on', () => {
    const actionsOf = (wrapper: ReturnType<typeof render>) => wrapper.findAll('[data-testid="hold-card-action"]')
    const rings = (wrapper: ReturnType<typeof render>) => actionsOf(wrapper).map(action => action.findAll('[data-testid="hold-card-pulse"]').length)
    showAnimations.value = true
    const wrapper = render(icon, file, true)
    const [share, widgetsAction, remove] = actionsOf(wrapper)
    expect(rings(wrapper)).toEqual([0, 1, 0])
    expect([share, widgetsAction, remove].map(action => action!.attributes('data-pulse'))).toEqual([undefined, 'true', undefined])
    expect(widgetsAction!.classes()).toEqual(expect.arrayContaining(['bg-sky/10', 'text-sky', 'focus-visible:ring-2', 'focus-visible:ring-inset', 'focus-visible:ring-sky']))
    expect(widgetsAction!.classes()).not.toContain('text-space')
    expect(widgetsAction!.attributes('style')).toBeUndefined()
    const ring = widgetsAction!.get('[data-testid="hold-card-pulse"]')
    expect(ring.attributes('aria-hidden')).toBe('true')
    expect(ring.attributes('tabindex')).toBeUndefined()
    expect(ring.classes()).toEqual(expect.arrayContaining(['pointer-events-none', 'absolute', 'inset-0', 'rounded-xl']))
    const pulse = wrapper.getComponent(motion.span)
    expect(pulse.vm.$attrs.animate).toEqual({ boxShadow: expect.any(Array) })
    expect(pulse.vm.$attrs.transition).toMatchObject({ duration: 1.5, repeat: Infinity })

    for (const still of [() => reducedMotion.value = true, () => showAnimations.value = false]) {
      reducedMotion.value = false
      showAnimations.value = true
      still()
      const calm = render(icon, file, true)
      const lit = actionsOf(calm)[1]!
      expect(lit.attributes('data-pulse')).toBe('true')
      expect(lit.classes()).toEqual(expect.arrayContaining(['bg-sky/10', 'text-sky']))
      expect(rings(calm)).toEqual([0, 0, 0])
      expect(lit.element.children).toHaveLength(2)
    }
  })

  it('hides Widgets while widgets are off', () => {
    widgets.active = false
    expect(actions(render(icon))).toEqual(['Share', 'Remove'])
    widgets.active = true
    expect(actions(render(icon, null))).toEqual(['Share', 'Remove'])
    expect(actions(render(icon, { widgets: [] }))).toEqual(['Share', 'Remove'])
  })

  it('shows Open and Widgets and no Remove for the catalog', async () => {
    const wrapper = render(catalog, null)
    expect(actions(wrapper)).toEqual(['Open', 'Widgets'])
    expect(wrapper.get('[data-testid="hold-card-name"]').text()).toBe('Mini App Catalog')
    await wrapper.findAll('[data-testid="hold-card-action"]')[0]!.trigger('click')
    await wrapper.get('[aria-label="About the Mini App Catalog"]').trigger('click')
    expect(Object.keys(wrapper.emitted())).toEqual(expect.arrayContaining(['open', 'info']))
    expect(wrapper.emitted('remove')).toBeUndefined()
  })

  it('shows Waiting for you when a widget awaits approval', async () => {
    const named = view('main', { pendingAppName: 'Alice Shop' })
    const asking = view('more', { pendingPermissions: true })
    widgets.views = [view('main'), view('more')]
    expect(render(alice).find('[data-testid="hold-card-waiting"]').exists()).toBe(false)

    widgets.views = [named, asking]
    for (const tile of [icon, catalog])
      expect(render(tile).find('[data-testid="hold-card-waiting"]').exists()).toBe(false)
    const wrapper = render(more)
    const waiting = wrapper.get('[data-testid="hold-card-waiting"]')
    expect(waiting.text()).toContain('Waiting for you')
    const [name, permissions] = waiting.findAll('button')
    expect(name!.text()).toBe('Use the new name: Alice Shop')
    expect(permissions!.text()).toBe('Allow sending your addresses')
    expect(waiting.element.compareDocumentPosition(wrapper.findAll('[data-testid="hold-card-action"]')[0]!.element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    await name!.trigger('click')
    await permissions!.trigger('click')
    expect(wrapper.emitted('useNewName')).toEqual([[named]])
    expect(wrapper.emitted('usePermissions')).toEqual([[asking]])
  })

  it('asks first for the held widget, then for the app\'s other widgets', () => {
    widgets.views = [view('main', { pendingPermissions: true }), view('more', { pendingPermissions: true })]
    const wrapper = render(more)
    wrapper.get('[data-testid="hold-card-waiting"] button').trigger('click')
    expect(wrapper.emitted('usePermissions')).toEqual([[widgets.views[1]]])
  })

  it('sits below its tile, centred on it, inside the page', () => {
    const card = render(icon).get('[data-testid="my-apps-hold-card"]')
    expect(card.attributes('style')).toContain('top: 205px; left: 12px; width: 366px;')
    expect(card.attributes('style')).toContain('z-index')
    expect(card.attributes('role')).toBe('dialog')
    expect(card.attributes('aria-label')).toBe('Actions for Yonder')
  })

  it('falls back to the Mini App icon when its logo fails', async () => {
    const logo = render(icon).get('[data-testid="hold-card-logo"]')
    expect(logo.attributes('src')).toBe('https://y.example/logo.png')
    await logo.trigger('error')
    expect(logo.attributes('src')).toBe(getGoogleFaviconUrl('https://y.example/'))
    await logo.trigger('error')
    expect(logo.attributes('src')).toBe(MINI_APP_FALLBACK_ICON)
  })
})

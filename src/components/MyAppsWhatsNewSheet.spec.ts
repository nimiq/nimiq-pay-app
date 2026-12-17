import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { DialogRoot } from 'reka-ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import LoadingSpinner from '@/components/icons/loading-spinner.vue'

const { reducedMotion, showAnimations, backHandlers } = await vi.hoisted(async () => {
  const { ref } = await import('vue')
  return { reducedMotion: ref(false), showAnimations: ref(true), backHandlers: [] as Array<{ priority: number, handler: (next: () => void) => void }> }
})

vi.mock('@ionic/vue', async original => ({
  ...await original<object>(),
  useBackButton: (priority: number, handler: (next: () => void) => void) => {
    backHandlers.push({ priority, handler })
    return { unregister: vi.fn() }
  },
}))
vi.mock('@capacitor/haptics', () => ({ Haptics: { impact: vi.fn(() => Promise.resolve()) }, ImpactStyle: { Light: 'LIGHT' } }))
vi.mock('@/stores/app', () => ({ useApp: () => ({ showAnimations }) }))
vi.mock('pinia', () => ({ storeToRefs: <T>(store: T) => store }))
vi.mock('motion-v', () => ({
  AnimatePresence: defineComponent({ template: '<slot />' }),
  motion: { div: defineComponent({ template: '<div><slot /></div>' }) },
  useReducedMotion: () => reducedMotion,
}))

const { default: MyAppsWhatsNewSheet } = await import('./MyAppsWhatsNewSheet.vue')

enableAutoUnmount(afterEach)

const BODY = 'A widget shows live info right on your page, like a price, a balance or a savings goal. Press and hold an app and tap Widgets to pick a size, or drag a corner.'
const Portal = defineComponent({ props: { to: { type: String, required: true } }, template: '<div data-testid="portal" :data-to="to"><slot /></div>' })

function render(props: { open?: boolean, looking?: boolean } = {}) {
  return mount(MyAppsWhatsNewSheet, {
    props: { open: true, looking: false, ...props },
    global: { mocks: { $t: (message: string) => message }, stubs: { DialogPortal: Portal } },
    attachTo: document.body,
  })
}

function inner(button: { element: Element }) {
  return button.element.shadowRoot?.querySelector('button')
}

beforeEach(() => {
  reducedMotion.value = false
  showAnimations.value = true
  backHandlers.length = 0
})

describe('myAppsWhatsNewSheet', () => {
  it('shows the copy and the two buttons', () => {
    const wrapper = render()
    const sheet = wrapper.get('[data-testid="whats-new-sheet"]')
    for (const text of ['New in My Apps', 'Your apps can be widgets now', BODY])
      expect(sheet.text()).toContain(text)
    expect(wrapper.get('[data-testid="whats-new-later"]').text()).toBe('Later')
    expect(wrapper.get('[data-testid="whats-new-try"]').text()).toBe('Try it')
    expect(wrapper.find('[data-testid="portal"][data-to="ion-app"] [data-testid="whats-new-sheet"]').exists()).toBe(true)
  })

  it('emits later from the Later button', async () => {
    const wrapper = render()
    await wrapper.get('[data-testid="whats-new-later"]').trigger('click')
    expect(wrapper.emitted('later')).toHaveLength(1)
    expect(wrapper.emitted('try')).toBeUndefined()
  })

  it('emits try from the Try it button', async () => {
    const wrapper = render()
    await wrapper.get('[data-testid="whats-new-try"]').trigger('click')
    expect(wrapper.emitted('try')).toHaveLength(1)
    expect(wrapper.emitted('later')).toBeUndefined()
  })

  it('treats closing the sheet as Later', async () => {
    const wrapper = render()
    wrapper.getComponent(DialogRoot).vm.$emit('update:open', false)
    expect(wrapper.emitted('later')).toHaveLength(1)

    const next = vi.fn()
    expect(backHandlers.at(-1)!.priority).toBe(110)
    backHandlers.at(-1)!.handler(next)
    expect(wrapper.emitted('later')).toHaveLength(2)
    expect(next).not.toHaveBeenCalled()

    await wrapper.setProps({ open: false })
    backHandlers.at(-1)!.handler(next)
    expect(next).toHaveBeenCalledOnce()
    expect(wrapper.emitted('later')).toHaveLength(2)
  })

  it('locks itself while looking', async () => {
    const wrapper = render({ looking: true })
    const later = wrapper.get('[data-testid="whats-new-later"]')
    const tryIt = wrapper.get('[data-testid="whats-new-try"]')
    expect((later.element as HTMLIonButtonElement).disabled).toBe(true)
    expect((tryIt.element as HTMLIonButtonElement).disabled).toBe(true)
    await vi.waitFor(() => {
      expect(inner(later)?.hasAttribute('disabled')).toBe(true)
      expect(inner(tryIt)?.hasAttribute('disabled')).toBe(true)
      expect(inner(tryIt)?.getAttribute('aria-busy')).toBe('true')
      expect(inner(tryIt)?.getAttribute('aria-label')).toBe('Try it')
    })
    expect(tryIt.findComponent(LoadingSpinner).exists()).toBe(true)

    await later.trigger('click')
    await tryIt.trigger('click')
    wrapper.getComponent(DialogRoot).vm.$emit('update:open', false)
    const next = vi.fn()
    backHandlers.at(-1)!.handler(next)
    expect(wrapper.emitted('later')).toBeUndefined()
    expect(wrapper.emitted('try')).toBeUndefined()
    expect(next).not.toHaveBeenCalled()

    await wrapper.setProps({ looking: false })
    expect((later.element as HTMLIonButtonElement).disabled).toBe(false)
    expect((tryIt.element as HTMLIonButtonElement).disabled).toBe(false)
    await vi.waitFor(() => {
      expect(inner(tryIt)?.hasAttribute('disabled')).toBe(false)
      expect(inner(tryIt)?.getAttribute('aria-busy')).toBe('false')
    })
    expect(inner(tryIt)?.getAttribute('aria-label')).toBe('Try it')
    expect(tryIt.findComponent(LoadingSpinner).exists()).toBe(false)
  })

  it('stays open for a tap on a toast', async () => {
    const wrapper = render()
    await new Promise(resolve => setTimeout(resolve))
    const toast = document.body.appendChild(document.createElement('ion-toast'))
    const action = toast.appendChild(document.createElement('button'))
    action.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await flushPromises()
    expect(wrapper.emitted('later')).toBeUndefined()

    toast.remove()
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await flushPromises()
    expect(wrapper.emitted('later')).toHaveLength(1)
  })

  it('answers nothing once it is closed', async () => {
    const wrapper = render()
    const later = wrapper.get('[data-testid="whats-new-later"]')
    const tryIt = wrapper.get('[data-testid="whats-new-try"]')
    const root = wrapper.getComponent(DialogRoot)
    await wrapper.setProps({ open: false })
    await later.trigger('click')
    await tryIt.trigger('click')
    root.vm.$emit('update:open', false)
    expect(wrapper.emitted('later')).toBeUndefined()
    expect(wrapper.emitted('try')).toBeUndefined()
  })

  it('shows a still frame without motion', () => {
    const art = (wrapper: ReturnType<typeof render>) => wrapper.get('[data-testid="whats-new-art"]')
    expect(art(render()).attributes('data-static')).toBeUndefined()

    reducedMotion.value = true
    expect(art(render()).attributes('data-static')).toBeDefined()

    reducedMotion.value = false
    showAnimations.value = false
    expect(art(render()).attributes('data-static')).toBeDefined()
  })

  it('may grow past 74 % of a short screen up to below the top inset', () => {
    const sheet = render().get('[data-testid="whats-new-sheet"]')
    expect(sheet.attributes('style')).toContain('max-height: min(max(74dvh, 34rem), calc(100dvh - var(--ion-modal-offset-top, var(--ion-safe-area-top)) - 1rem));')
  })

  it('hides the illustration from screen readers', () => {
    expect(render().get('[data-testid="whats-new-art"]').attributes('aria-hidden')).toBe('true')
  })
})

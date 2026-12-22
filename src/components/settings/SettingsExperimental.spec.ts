import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'

const preferences = vi.hoisted(() => ({ values: new Map<string, string>() }))
const widgetsSwitchedOff = await vi.hoisted(async () => (await import('vue')).ref(false))
const trackWidgetsSetting = vi.hoisted(() => vi.fn())

vi.mock('@ionic/vue', () => {
  const passthrough = (tag: string) => defineComponent({
    template: `<${tag}><slot /></${tag}>`,
  })

  return {
    IonItem: passthrough('div'),
    IonList: passthrough('div'),
    IonToggle: defineComponent({
      props: { checked: Boolean, disabled: Boolean },
      emits: ['ionChange'],
      template: '<label><input type="checkbox" class="toggle" :checked="checked" :disabled="disabled" @click="$emit(\'ionChange\', { detail: { checked: $event.target.checked }, target: $event.target })"><slot /></label>',
    }),
  }
})

vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: vi.fn(async ({ key }: { key: string }) => ({ value: preferences.values.get(key) ?? null })),
    set: vi.fn(async ({ key, value }: { key: string, value: string }) => {
      preferences.values.set(key, value)
    }),
    remove: vi.fn(async ({ key }: { key: string }) => {
      preferences.values.delete(key)
    }),
  },
}))
vi.mock('motion-v', () => ({ useReducedMotion: () => ref(false) }))
vi.mock('@/i18n/i18n-setup', () => ({ guessUserLanguage: () => 'en' }))
vi.mock('@/composables/useLogger', () => ({ useLogger: () => ({ log: vi.fn(), warn: vi.fn(), error: vi.fn() }) }))
vi.mock('@/stores/conn', () => ({ useConn: () => ({ query: vi.fn(async () => undefined), run: vi.fn(async () => undefined) }) }))
vi.mock('@/stores/feature-flags', () => ({ useFeatureFlags: () => ({ widgetsSwitchedOff }) }))
vi.mock('@/lib/analytics', () => ({ trackWidgetsSetting }))

async function mountExperimental() {
  const { default: SettingsExperimental } = await import('./SettingsExperimental.vue')
  const wrapper = mount(SettingsExperimental, { global: { mocks: { $t: (value: string) => value } } })
  await flushPromises()
  return wrapper
}

describe('settingsExperimental', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    preferences.values.clear()
    widgetsSwitchedOff.value = false
    trackWidgetsSetting.mockClear()
  })

  it('has My Apps off by default, and saves the toggle on the device', async () => {
    const { useApp } = await import('@/stores/app')
    const app = useApp()
    const wrapper = await mountExperimental()
    const toggle = wrapper.find<HTMLInputElement>('input.toggle')

    expect(app.widgetsEnabled).toBe(false)
    expect(toggle.element.checked).toBe(false)
    expect(wrapper.find('label').text()).toBe('My Apps')
    expect(wrapper.text()).toContain('A page beside Home for the Mini Apps you keep, with live widgets. This feature is still being tested and may change.')

    await toggle.trigger('click')
    await flushPromises()

    expect(app.widgetsEnabled).toBe(true)
    expect(trackWidgetsSetting).toHaveBeenCalledExactlyOnceWith(true)
    expect(preferences.values.get('miniAppWidgetsEnabled')).toBe('true')

    setActivePinia(createPinia())
    const restarted = useApp()
    await flushPromises()
    expect(restarted.widgetsEnabled).toBe(true)
  })

  it('shows the toggle disabled, as the user left it, while My Apps is paused for everyone', async () => {
    preferences.values.set('miniAppWidgetsEnabled', 'true')
    widgetsSwitchedOff.value = true
    const wrapper = await mountExperimental()
    const toggle = wrapper.find<HTMLInputElement>('input.toggle')

    expect(toggle.element.disabled).toBe(true)
    expect(toggle.element.checked).toBe(true)
    expect(wrapper.text()).toContain('My Apps is paused for now.')

    widgetsSwitchedOff.value = false
    await flushPromises()
    expect(toggle.element.disabled).toBe(false)
    expect(wrapper.text()).not.toContain('My Apps is paused for now.')
  })
})

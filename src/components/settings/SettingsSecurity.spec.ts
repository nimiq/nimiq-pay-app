import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'

const isBiometricEnabled = ref(false)
const allowAnyPhoneUnlock = ref(false)
const canAllowAnyPhoneUnlock = ref(true)
const isBiometricSupported = ref(true)
let dismiss = Promise.withResolvers<void>()
const showModal = vi.fn(async () => ({ onDidDismiss: () => dismiss.promise }))

vi.mock('@ionic/vue', () => {
  const passthrough = (tag: string) => defineComponent({
    template: `<${tag}><slot /></${tag}>`,
  })

  return {
    IonItem: passthrough('div'),
    IonLabel: passthrough('span'),
    IonList: passthrough('div'),
    IonToggle: defineComponent({
      props: { checked: Boolean },
      emits: ['ionChange'],
      template: '<input type="checkbox" class="toggle" :checked="checked" @click="$emit(\'ionChange\', { detail: { checked: $event.target.checked }, target: $event.target })">',
    }),
  }
})

vi.mock('@/composables/useBiometric', () => ({
  useBiometric: () => ({
    isBiometricSupported,
    isBiometricEnabled,
    allowAnyPhoneUnlock,
    canAllowAnyPhoneUnlock,
    updateBiometryInfo: vi.fn(),
  }),
}))

vi.mock('@/composables/useModal', () => ({
  Modal: { EnableBiometric: 'EnableBiometric' },
  useModal: () => ({ showModal }),
}))

vi.mock('@/lib/flows', () => ({ initializeFlow: vi.fn() }))

async function mountSecurity() {
  const { default: SettingsSecurity } = await import('./SettingsSecurity.vue')
  return mount(SettingsSecurity, { global: { mocks: { $t: (value: string) => value } } })
}

describe('settingsSecurity', () => {
  beforeEach(() => {
    isBiometricEnabled.value = false
    allowAnyPhoneUnlock.value = false
    canAllowAnyPhoneUnlock.value = true
    isBiometricSupported.value = true
    dismiss = Promise.withResolvers<void>()
    showModal.mockClear()
  })

  it('turns the biometric toggle back off when the enable modal is dismissed without enabling', async () => {
    const wrapper = await mountSecurity()
    const toggle = wrapper.find<HTMLInputElement>('input.toggle')

    await toggle.trigger('click')
    expect(toggle.element.checked).toBe(true)
    expect(showModal).toHaveBeenCalledExactlyOnceWith('EnableBiometric', { isOnTop: true, componentProps: { enableAnyPhoneUnlock: false } })

    dismiss.resolve()
    await flushPromises()

    expect(toggle.element.checked).toBe(false)
  })

  it('keeps the biometric toggle on when the enable modal enabled biometrics', async () => {
    const wrapper = await mountSecurity()
    const toggle = wrapper.find<HTMLInputElement>('input.toggle')

    await toggle.trigger('click')
    isBiometricEnabled.value = true
    dismiss.resolve()
    await flushPromises()

    expect(toggle.element.checked).toBe(true)
  })

  it('asks for the PIN before allowing any phone unlock and turns the toggle back off when cancelled', async () => {
    const wrapper = await mountSecurity()
    const toggle = wrapper.findAll<HTMLInputElement>('input.toggle')[1]!

    await toggle.trigger('click')
    expect(showModal).toHaveBeenCalledExactlyOnceWith('EnableBiometric', { isOnTop: true, componentProps: { enableAnyPhoneUnlock: true } })

    dismiss.resolve()
    await flushPromises()

    expect(toggle.element.checked).toBe(false)
    expect(allowAnyPhoneUnlock.value).toBe(false)
  })

  it('turns any phone unlock off without asking for the PIN and keeps strong biometrics on', async () => {
    isBiometricEnabled.value = true
    allowAnyPhoneUnlock.value = true
    const wrapper = await mountSecurity()
    const toggle = wrapper.findAll<HTMLInputElement>('input.toggle')[1]!

    await toggle.trigger('click')

    expect(showModal).not.toHaveBeenCalled()
    expect(allowAnyPhoneUnlock.value).toBe(false)
    expect(isBiometricEnabled.value).toBe(true)
  })

  it('turns biometrics off with any phone unlock when the phone has no strong biometry', async () => {
    isBiometricEnabled.value = true
    allowAnyPhoneUnlock.value = true
    const wrapper = await mountSecurity()
    isBiometricSupported.value = false

    await wrapper.findAll<HTMLInputElement>('input.toggle')[1]!.trigger('click')

    expect(allowAnyPhoneUnlock.value).toBe(false)
    expect(isBiometricEnabled.value).toBe(false)
  })

  it('turns any phone unlock off together with biometrics', async () => {
    isBiometricEnabled.value = true
    allowAnyPhoneUnlock.value = true
    const wrapper = await mountSecurity()

    await wrapper.findAll<HTMLInputElement>('input.toggle')[0]!.trigger('click')

    expect(isBiometricEnabled.value).toBe(false)
    expect(allowAnyPhoneUnlock.value).toBe(false)
  })

  it('hides the any phone unlock toggle when the phone cannot offer it', async () => {
    canAllowAnyPhoneUnlock.value = false
    const wrapper = await mountSecurity()

    expect(wrapper.findAll('input.toggle')).toHaveLength(1)
  })
})

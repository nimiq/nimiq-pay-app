import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'

const isBiometricEnabled = ref(false)
const isBiometricSupported = ref(true)
const canUseFaceUnlock = ref(false)
const allowFaceUnlock = ref(false)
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
    canUseFaceUnlock,
    allowFaceUnlock,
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
    isBiometricSupported.value = true
    canUseFaceUnlock.value = false
    allowFaceUnlock.value = false
    dismiss = Promise.withResolvers<void>()
    showModal.mockClear()
  })

  it('turns the biometric toggle back off when the enable modal is dismissed without enabling', async () => {
    const wrapper = await mountSecurity()
    const toggle = wrapper.find<HTMLInputElement>('input.toggle')

    await toggle.trigger('click')
    expect(toggle.element.checked).toBe(true)
    expect(showModal).toHaveBeenCalledExactlyOnceWith('EnableBiometric', { isOnTop: true })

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

  it('hides the face unlock toggle and its warning where face unlock cannot be used', async () => {
    const wrapper = await mountSecurity()

    expect(wrapper.findAll('input.toggle')).toHaveLength(1)
    expect(wrapper.text()).not.toContain('easier to fool')
  })

  it('asks for the app PIN before allowing face unlock and the screen lock', async () => {
    canUseFaceUnlock.value = true
    const wrapper = await mountSecurity()
    const toggle = wrapper.findAll<HTMLInputElement>('input.toggle')[1]

    await toggle.trigger('click')
    expect(showModal).toHaveBeenCalledExactlyOnceWith('EnableBiometric', { isOnTop: true })
    expect(allowFaceUnlock.value).toBe(true)

    isBiometricEnabled.value = true
    dismiss.resolve()
    await flushPromises()

    expect(allowFaceUnlock.value).toBe(true)
    expect(toggle.element.checked).toBe(true)
  })

  it('does not allow face unlock when the PIN step is cancelled', async () => {
    canUseFaceUnlock.value = true
    isBiometricEnabled.value = true
    const wrapper = await mountSecurity()
    const toggle = wrapper.findAll<HTMLInputElement>('input.toggle')[1]

    await toggle.trigger('click')
    dismiss.resolve()
    await flushPromises()

    expect(allowFaceUnlock.value).toBe(false)
    expect(isBiometricEnabled.value).toBe(true)
    expect(toggle.element.checked).toBe(false)
  })

  it('keeps biometric unlock on when face unlock is turned off and a fingerprint is available', async () => {
    canUseFaceUnlock.value = true
    allowFaceUnlock.value = true
    isBiometricEnabled.value = true
    const wrapper = await mountSecurity()

    await wrapper.findAll<HTMLInputElement>('input.toggle')[1].trigger('click')

    expect(allowFaceUnlock.value).toBe(false)
    expect(isBiometricEnabled.value).toBe(true)
    expect(showModal).not.toHaveBeenCalled()
  })

  it('turns biometric unlock off when face unlock was the only way', async () => {
    canUseFaceUnlock.value = true
    allowFaceUnlock.value = true
    isBiometricEnabled.value = true
    const wrapper = await mountSecurity()

    isBiometricSupported.value = false
    await wrapper.findAll<HTMLInputElement>('input.toggle')[1].trigger('click')

    expect(allowFaceUnlock.value).toBe(false)
    expect(isBiometricEnabled.value).toBe(false)
  })
})

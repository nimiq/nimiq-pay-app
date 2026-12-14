import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'

const isBiometricEnabled = ref(false)
const allowAnyPhoneUnlock = ref(false)
const setPinToSecureStorage = vi.fn(async (): Promise<{ success: boolean, error?: string }> => ({ success: true }))
const closeModal = vi.fn()

vi.mock('@/components/ModalTemplate.vue', () => ({
  default: defineComponent({ template: '<div><slot /></div>' }),
}))

vi.mock('@/components/PinInput.vue', () => ({
  default: defineComponent({
    emits: ['done'],
    template: '<button class="pin" @click="$emit(\'done\', \'1234\')" />',
  }),
}))

vi.mock('@/composables/useBiometric', () => ({
  useBiometric: () => ({ isBiometricEnabled, allowAnyPhoneUnlock, setPinToSecureStorage }),
}))

vi.mock('@/composables/useModal', () => ({ useModal: () => ({ closeModal }) }))

vi.mock('@/composables/useToast', () => ({ useToast: () => ({ setToast: vi.fn() }) }))

vi.mock('@/i18n/i18n-setup', () => ({ i18n: { t: (key: string) => key } }))

vi.mock('@/lib/crypto', () => ({ sha256Hex: (value: string) => value }))

vi.mock('pinia', () => ({ storeToRefs: (store: object) => store }))

vi.mock('@/stores/app', () => ({ useApp: () => ({ pinHash: ref('1234') }) }))

async function submitPin(props: { enableAnyPhoneUnlock?: boolean } = {}) {
  const { default: EnableBiometricModal } = await import('./EnableBiometricModal.vue')
  const wrapper = mount(EnableBiometricModal, { props, global: { mocks: { $t: (key: string) => key } } })
  await wrapper.find('button.pin').trigger('click')
  await flushPromises()
}

describe('enableBiometricModal', () => {
  beforeEach(() => {
    isBiometricEnabled.value = false
    allowAnyPhoneUnlock.value = false
    setPinToSecureStorage.mockClear()
    closeModal.mockClear()
  })

  it('allows any phone unlock only after the PIN check and the new prompt pass', async () => {
    await submitPin({ enableAnyPhoneUnlock: true })

    expect(setPinToSecureStorage).toHaveBeenCalledExactlyOnceWith('1234', true)
    expect(allowAnyPhoneUnlock.value).toBe(true)
    expect(isBiometricEnabled.value).toBe(true)
    expect(closeModal).toHaveBeenCalledOnce()
  })

  it('keeps any phone unlock off when the prompt fails', async () => {
    setPinToSecureStorage.mockResolvedValueOnce({ success: false, error: 'Authentication failed' })

    await submitPin({ enableAnyPhoneUnlock: true })

    expect(allowAnyPhoneUnlock.value).toBe(false)
    expect(isBiometricEnabled.value).toBe(false)
    expect(closeModal).not.toHaveBeenCalled()
  })

  it('enables plain biometrics with strong biometry only, even if any phone unlock was left on', async () => {
    allowAnyPhoneUnlock.value = true

    await submitPin()

    expect(setPinToSecureStorage).toHaveBeenCalledExactlyOnceWith('1234', false)
    expect(allowAnyPhoneUnlock.value).toBe(false)
    expect(isBiometricEnabled.value).toBe(true)
  })
})

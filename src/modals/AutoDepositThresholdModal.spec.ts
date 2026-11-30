import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'

const closeModal = vi.fn()
const htlcThreshold = ref(0)

vi.mock('@ionic/vue', () => {
  const passthrough = (tag: string) => defineComponent({
    inheritAttrs: false,
    setup(_, { slots, attrs }) {
      return () => h(tag, attrs, slots.default?.())
    },
  })

  return {
    IonButton: passthrough('button'),
    IonButtons: passthrough('div'),
    IonHeader: passthrough('header'),
    IonIcon: passthrough('span'),
    IonToolbar: passthrough('div'),
  }
})

vi.mock('ionicons/icons', () => ({ close: 'close-icon' }))

vi.mock('@/composables/useModal', () => ({ useModal: () => ({ closeModal }) }))

vi.mock('@/stores/app', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/app')>()
  return {
    ...actual,
    useApp: () => ({ htlcThreshold, selectedFiat: ref('USD') }),
  }
})

async function mountModal() {
  const { default: AutoDepositThresholdModal } = await import('./AutoDepositThresholdModal.vue')
  const wrapper = mount(AutoDepositThresholdModal, { global: { mocks: { $t: (key: string) => key } } })
  await nextTick()
  return wrapper
}

describe('autoDepositThresholdModal', () => {
  enableAutoUnmount(afterEach)

  it.each([
    ['above the NIM supply', 22e14],
    ['too large for plain notation', 1e27],
  ])('shows and saves the NIM supply when the stored threshold is %s', async (_, stored) => {
    htlcThreshold.value = stored
    const wrapper = await mountModal()

    expect((wrapper.find('input').element as HTMLInputElement).value).toBe('21000000000')

    await wrapper.find('button.w-11\\/12').trigger('click')

    expect(htlcThreshold.value).toBe(21e14)
  })
})

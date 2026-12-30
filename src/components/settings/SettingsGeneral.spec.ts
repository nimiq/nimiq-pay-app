import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'

const trackCurrencyChanged = vi.fn()
const selectedFiat = ref('USD')

vi.mock('pinia', async importOriginal => ({
  ...await importOriginal<typeof import('pinia')>(),
  storeToRefs: <T extends object>(store: T) => store,
}))

vi.mock('@ionic/vue', () => {
  const passthrough = defineComponent({ template: '<div><slot /></div>' })
  return {
    IonItem: passthrough,
    IonList: passthrough,
    IonSelect: defineComponent({ props: ['label', 'value'], emits: ['ionChange'], template: '<div><slot /></div>' }),
    IonSelectOption: passthrough,
    IonToggle: passthrough,
  }
})

vi.mock('@/composables/useNotifications', () => ({ useNotifications: () => ({}) }))
vi.mock('@/i18n/i18n-setup', () => ({ LANGUAGE_LABELS: {}, SUPPORTED_LANGUAGES: [], setLanguage: vi.fn() }))
vi.mock('@/lib/analytics', () => ({ trackCurrencyChanged }))
vi.mock('@/lib/flows/steps.types', () => ({ stepEmits: [] }))
vi.mock('@/stores/app', () => ({
  DECIMALS: { NIM: 5 },
  Fiat: { USD: 'USD', EUR: 'EUR' },
  PushNotificationsStatus: { GRANTED: 'granted' },
  useApp: () => ({
    language: ref('en'),
    selectedFiat,
    pushNotificationsStatus: ref('granted'),
    showAnimations: ref(true),
    decimalsAmount: ref(0),
    showHiddenTransactions: ref(false),
  }),
}))

it('changes the currency and tracks it once', async () => {
  const { IonSelect } = await import('@ionic/vue')
  const { default: SettingsGeneral } = await import('./SettingsGeneral.vue')
  const wrapper = mount(SettingsGeneral, { global: { mocks: { $t: (value: string) => value } } })
  const currencySelect = wrapper.findAllComponents(IonSelect).find(select => select.props('label') === 'Currency')!

  currencySelect.vm.$emit('ionChange', { detail: { value: 'EUR' } })

  expect(selectedFiat.value).toBe('EUR')
  expect(trackCurrencyChanged).toHaveBeenCalledExactlyOnceWith()
})

import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import MiniAppsCompetitionView from './MiniAppsCompetitionView.vue'

const state = vi.hoisted(() => ({
  httpGet: vi.fn(),
  preferences: new Map<string, string>(),
}))

vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'web' },
  CapacitorHttp: { get: state.httpGet },
}))

vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: vi.fn(async ({ key }: { key: string }) => ({ value: state.preferences.get(key) ?? null })),
    set: vi.fn(async ({ key, value }: { key: string, value: string }) => { state.preferences.set(key, value) }),
    remove: vi.fn(async ({ key }: { key: string }) => { state.preferences.delete(key) }),
  },
}))

vi.mock('@/lib', () => ({ isTestnet: false }))

vi.mock('@/lib/site-metadata', () => ({
  getFaviconUrl: (url: string) => `https://icons.example/${encodeURIComponent(url)}`,
  getGoogleFaviconUrl: (url: string) => `https://google.example/${encodeURIComponent(url)}`,
}))

vi.mock('@/stores/conn', () => ({
  useConn: () => ({ query: vi.fn(() => Promise.resolve(undefined)), run: vi.fn(() => Promise.resolve()) }),
}))

const IonButtonStub = defineComponent({
  inheritAttrs: false,
  props: { disabled: { type: Boolean, default: false } },
  emits: ['click'],
  template: '<button :disabled="disabled" v-bind="$attrs" @click="$emit(\'click\')"><slot /></button>',
})

const IonSearchbarStub = defineComponent({
  inheritAttrs: false,
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  template: '<input v-bind="$attrs" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)">',
})

function translate(value: string, params: Record<string, unknown> = {}) {
  return Object.entries(params).reduce((text, [key, replacement]) => text.replace(`{${key}}`, String(replacement)), value)
}

function remoteApp(overrides: Record<string, unknown> = {}) {
  return {
    cycle: 'cycle1',
    name: 'Roundtrip',
    category: 'Productivity',
    tagline: 'Split the trip. Settle in a tap.',
    description: 'Track shared expenses and settle in NIM.',
    pricing: 'Free',
    url: 'https://roundtrip.example/',
    source: 'https://github.com/example/roundtrip',
    video: 'https://youtu.be/example',
    icon: 'https://assets.example/icon.png',
    thumbnail: 'https://assets.example/thumbnail.png',
    screenshots: ['https://assets.example/one.png', 'https://assets.example/two.png'],
    login: 'builder',
    teamName: 'Roundtrip Team',
    teamMembers: ['Ada'],
    submittedAt: '2026-07-10T12:36:19.329Z',
    ...overrides,
  }
}

function response(submissions: ReturnType<typeof remoteApp>[]) {
  return {
    status: 200,
    data: {
      version: 1,
      apps: submissions.map((app, index) => ({
        id: `competition/${app.cycle}/builder-${index}`,
        slug: `builder-${index}`,
        name: app.name,
        type: null,
        availability: 'reachable',
        category: app.category,
        description: app.tagline,
        url: app.url,
        logo: app.icon,
        source: app.source,
        developer: `@${app.login}`,
        featured: false,
        submissions: [app],
      })),
    },
  }
}

function mountView() {
  return mount(MiniAppsCompetitionView, {
    global: {
      plugins: [createPinia()],
      mocks: { $t: translate },
      stubs: {
        IonButton: IonButtonStub,
        IonSearchbar: IonSearchbarStub,
      },
    },
  })
}

describe('competition view', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    state.httpGet.mockReset()
    state.preferences.clear()
  })

  it('defaults to newest cycle and switches cycles without reordering entries', async () => {
    state.httpGet.mockResolvedValue(response([
      remoteApp({ cycle: 'cycle1', name: 'Older', url: 'https://older.example/' }),
      remoteApp({ cycle: 'cycle2', name: 'First New', url: 'https://first.example/' }),
      remoteApp({ cycle: 'cycle2', name: 'Second New', url: 'https://second.example/' }),
    ]))
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.text().match(/Mini Apps Competition/g)).toHaveLength(1)
    expect(wrapper.text()).not.toContain('Cycle Programme')
    expect(wrapper.text()).toContain('Submissions')
    expect(wrapper.find('[data-testid="competition-submission-count"]').text()).toBe('2')
    expect(wrapper.text()).toContain('First New')
    expect(wrapper.text()).toContain('Second New')
    expect(wrapper.text()).not.toContain('Older')
    expect(wrapper.findAll('[data-testid^="competition-entry-"]').map(item => item.text())).toEqual([
      expect.stringContaining('First New'),
      expect.stringContaining('Second New'),
    ])

    await wrapper.findAll('[role="tab"]').find(tab => tab.text() === 'Cycle 1')!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Older')
    expect(wrapper.text()).not.toContain('First New')
  })

  it('emits the selected entry without replacing the list or changing its scroll position', async () => {
    state.httpGet.mockResolvedValue(response([remoteApp()]))
    const wrapper = mountView()
    await flushPromises()
    const scroller = wrapper.find('.competition-scroll').element as HTMLElement
    scroller.scrollTop = 128

    expect(wrapper.find('[role="tablist"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Entry 01')
    expect(wrapper.find('[data-testid="competition-entry-0"]').text()).not.toContain('Free')
    await wrapper.find('[data-testid="competition-entry-0"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="competition-entry-0"]').exists()).toBe(true)
    expect(wrapper.emitted('select')?.[0]?.[0]).toMatchObject({
      name: 'Roundtrip',
      url: 'https://roundtrip.example/',
    })
    expect(scroller.scrollTop).toBe(128)
  })

  it.each([
    ['name', 'runner'],
    ['tagline', 'race'],
    ['description', 'arcade'],
    ['category', 'games'],
    ['team name', 'speed team'],
    ['team member', 'grace'],
  ])('searches submissions by %s in the selected cycle', async (_field, query) => {
    state.httpGet.mockResolvedValue(response([
      remoteApp({ name: 'Roundtrip', url: 'https://roundtrip.example/' }),
      remoteApp({
        name: 'Nimiq Runner',
        tagline: 'Race across Nimiq City.',
        description: 'A fast arcade challenge.',
        category: 'Games',
        teamName: 'Speed Team',
        teamMembers: ['Grace'],
        url: 'https://runner.example/',
      }),
    ]))
    const wrapper = mountView()
    await flushPromises()

    await wrapper.find('[data-testid="competition-search"]').setValue(query)

    expect(wrapper.find('[data-testid="competition-submission-count"]').text()).toBe('1')
    expect(wrapper.find('[data-testid="competition-results-status"]').text()).toBe('Matching submissions: 1')
    expect(wrapper.text()).toContain('Nimiq Runner')
    expect(wrapper.text()).not.toContain('Roundtrip')
  })

  it('filters submissions by category in the selected cycle', async () => {
    state.httpGet.mockResolvedValue(response([
      remoteApp({ name: 'Roundtrip', category: 'Productivity', url: 'https://roundtrip.example/' }),
      remoteApp({ name: 'Nimiq Runner', category: 'Games', url: 'https://runner.example/' }),
    ]))
    const wrapper = mountView()
    await flushPromises()

    const gamesFilter = wrapper.findAll('[data-testid^="competition-category-"]')
      .find(filter => filter.text() === 'Games')
    expect(gamesFilter).toBeDefined()
    expect(wrapper.find('[role="radiogroup"]').exists()).toBe(false)
    expect(gamesFilter!.attributes('aria-pressed')).toBe('false')
    await gamesFilter!.trigger('click')

    expect(gamesFilter!.attributes('aria-pressed')).toBe('true')
    expect(wrapper.find('[data-testid="competition-submission-count"]').text()).toBe('1')
    expect(wrapper.text()).toContain('Nimiq Runner')
    expect(wrapper.text()).not.toContain('Roundtrip')
  })

  it('combines search with the selected category', async () => {
    state.httpGet.mockResolvedValue(response([
      remoteApp({ name: 'Nimiq Ledger', category: 'Productivity', url: 'https://ledger.example/' }),
      remoteApp({ name: 'Nimiq Runner', category: 'Games', url: 'https://runner.example/' }),
      remoteApp({ name: 'Roundtrip', category: 'Productivity', url: 'https://roundtrip.example/' }),
    ]))
    const wrapper = mountView()
    await flushPromises()

    const productivityFilter = wrapper.findAll('[data-testid^="competition-category-"]')
      .find(filter => filter.text() === 'Productivity')
    await productivityFilter!.trigger('click')
    await wrapper.find('[data-testid="competition-search"]').setValue('nimiq')

    expect(wrapper.find('[data-testid="competition-submission-count"]').text()).toBe('1')
    expect(wrapper.text()).toContain('Nimiq Ledger')
    expect(wrapper.text()).not.toContain('Nimiq Runner')
    expect(wrapper.text()).not.toContain('Roundtrip')
  })

  it('clears search and category when switching cycles', async () => {
    state.httpGet.mockResolvedValue(response([
      remoteApp({ cycle: 'cycle1', name: 'Older Utility', category: 'Productivity', url: 'https://utility.example/' }),
      remoteApp({ cycle: 'cycle1', name: 'Older Game', category: 'Games', url: 'https://game.example/' }),
      remoteApp({ cycle: 'cycle2', name: 'Nimiq Runner', category: 'Games', url: 'https://runner.example/' }),
    ]))
    const wrapper = mountView()
    await flushPromises()

    const gamesFilter = wrapper.findAll('[data-testid^="competition-category-"]')
      .find(filter => filter.text() === 'Games')
    await gamesFilter!.trigger('click')
    await wrapper.find('[data-testid="competition-search"]').setValue('runner')
    await wrapper.findAll('[role="tab"]').find(tab => tab.text() === 'Cycle 1')!.trigger('click')

    expect(wrapper.find<HTMLInputElement>('[data-testid="competition-search"]').element.value).toBe('')
    expect(wrapper.find('[data-testid="competition-submission-count"]').text()).toBe('2')
    expect(wrapper.text()).toContain('Older Utility')
    expect(wrapper.text()).toContain('Older Game')
  })

  it('shows a matching-results empty state when filters exclude every submission', async () => {
    state.httpGet.mockResolvedValue(response([remoteApp()]))
    const wrapper = mountView()
    await flushPromises()

    await wrapper.find('[data-testid="competition-search"]').setValue('missing')

    expect(wrapper.find('[data-testid="competition-submission-count"]').text()).toBe('0')
    expect(wrapper.text()).toContain('No matching submissions')
    expect(wrapper.text()).not.toContain('No entries in this cycle yet')
  })

  it('excludes matching submissions from other cycles', async () => {
    state.httpGet.mockResolvedValue(response([
      remoteApp({ cycle: 'cycle1', name: 'Race Archive', url: 'https://archive.example/' }),
      remoteApp({ cycle: 'cycle2', name: 'Current App', url: 'https://current.example/' }),
    ]))
    const wrapper = mountView()
    await flushPromises()

    await wrapper.find('[data-testid="competition-search"]').setValue('race')

    expect(wrapper.find('[data-testid="competition-submission-count"]').text()).toBe('0')
    expect(wrapper.text()).not.toContain('Race Archive')
  })

  it('shows retry after initial failure and recovers', async () => {
    state.httpGet
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(response([remoteApp()]))
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.find('[data-testid="competition-error"]').exists()).toBe(true)
    await wrapper.find('[data-testid="competition-error"] button').trigger('click')
    await flushPromises()

    expect(state.httpGet).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="competition-entry-0"]').exists()).toBe(true)
  })
})

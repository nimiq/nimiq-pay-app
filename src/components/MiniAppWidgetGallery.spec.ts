import type { WidgetDefinition } from '@/lib/mini-app-widgets'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { WIDGET_LIMITS } from '@/lib/mini-app-widgets'

const { confirm, flags, recents, setToast, store, trackWidgetAdded, translate } = await vi.hoisted(async () => {
  const { reactive, ref } = await import('vue')
  const german: Record<string, string> = { Small: 'Klein', Large: 'Groß' }
  const unreachable = reactive(new Set<string>())
  return {
    translate: (message: string, params: Record<string, unknown> = {}) => Object.entries(params).reduce((text, [key, value]) => text.replace(`{${key}}`, () => String(value)), german[message] ?? message),
    flags: { refreshBlockedWidgetOrigins: vi.fn() },
    recents: ref<Array<{ url: string, name: string, icon: string }>>([]),
    confirm: vi.fn(),
    setToast: vi.fn(),
    trackWidgetAdded: vi.fn(),
    store: {
      addRefusal: vi.fn((): string | undefined => undefined),
      catalogScopes: vi.fn((): string[] => []),
      consentFor: vi.fn(() => ({ widgetName: 'Swap status', permissions: ['addresses'] })),
      loadPreviewImages: vi.fn(),
      clearPreviewImages: vi.fn(),
      galleryFiles: reactive(new Map()),
      unreachable,
      isGalleryUnreachable: (scope: string) => unreachable.has(scope),
      retryGallery: vi.fn(async (scopes: string[]) => scopes.forEach(scope => unreachable.delete(scope))),
      galleryScopesFor: vi.fn((origins: string[]) => origins.flatMap(origin => origin === 'https://swap.example' ? [`${origin}/`, `${origin}/app/`] : [`${origin}/`])),
      loadGallery: vi.fn(),
      isOnHome: vi.fn(() => false),
      add: vi.fn((): string | undefined => undefined),
      previewView: vi.fn((scope: string, definition: { id: string, sizes: string[] }) => ({ key: `${scope}#${definition.id}`, scope, widgetId: definition.id, appName: 'Swap', appAddress: scope === 'https://swap.example/' ? 'swap.example' : undefined, appIcon: '', size: definition.sizes[0], sizes: definition.sizes, value: { text: 'Start a swap' }, tone: 'neutral', rows: [], url: scope })),
    },
  }
})

vi.mock('@/stores/mini-app-widgets', () => ({ useMiniAppWidgets: () => store }))
vi.mock('@/stores/feature-flags', () => ({ useFeatureFlags: () => flags }))
vi.mock('@/stores/mini-apps', () => ({ useMiniApps: () => ({ recentlyViewedDApps: recents }) }))
vi.mock('@/stores/app', () => ({ useApp: () => ({ language: 'en' }) }))
vi.mock('@/composables/useToast', () => ({ useToast: () => ({ setToast }) }))
vi.mock('@/lib/mini-app-confirmation', () => ({ requestUserConfirmation: confirm }))
vi.mock('@/lib/analytics', () => ({ trackWidgetAdded }))
vi.mock('@/i18n/i18n-setup', () => ({ i18n: { t: translate } }))

const { default: MiniAppWidgetGallery } = await import('./MiniAppWidgetGallery.vue')

const DEFINITION: WidgetDefinition = { id: 'swap', name: 'Swap status', description: 'Follows your swap.', sizes: ['large', 'small', 'icon'], content: { value: { text: 'Start a swap' }, tone: 'neutral', rows: [] }, translations: {} }

function render(active = true, attachTo?: HTMLElement) {
  return mount(MiniAppWidgetGallery, { props: { active }, attachTo, global: { mocks: { $t: translate } } })
}

beforeEach(() => {
  vi.clearAllMocks()
  recents.value = [{ url: 'https://swap.example', name: 'Swap', icon: '' }, { url: 'https://none.example', name: 'None', icon: '' }]
  store.galleryFiles.clear()
  store.unreachable.clear()
  store.isOnHome.mockReturnValue(false)
  store.add.mockReturnValue(undefined)
})

describe('miniAppWidgetGallery', () => {
  it('loads the widget files of Recently Viewed Mini Apps, subfolders included, once it is active', async () => {
    const wrapper = render(false)
    await flushPromises()
    expect(store.loadGallery).not.toHaveBeenCalled()
    await wrapper.setProps({ active: true })
    await flushPromises()
    expect(store.galleryScopesFor).toHaveBeenCalledWith(['https://swap.example', 'https://none.example'])
    expect(store.loadGallery).toHaveBeenCalledTimes(1)
    expect(store.loadGallery).toHaveBeenCalledWith(['https://swap.example/', 'https://swap.example/app/', 'https://none.example/'])
  })

  it('loads again only when the sites it lists change, not when the same list is built again', async () => {
    render()
    await flushPromises()
    recents.value = [...recents.value]
    await flushPromises()
    expect(store.loadGallery).toHaveBeenCalledTimes(1)
    recents.value = [...recents.value, { url: 'https://new.example', name: 'New', icon: '' }]
    await flushPromises()
    expect(store.loadGallery).toHaveBeenLastCalledWith(expect.arrayContaining(['https://new.example/']))
  })

  it('reads the block list each time it opens', async () => {
    render()
    expect(flags.refreshBlockedWidgetOrigins).toHaveBeenCalledTimes(1)
    const wrapper = render(false)
    await wrapper.setProps({ active: true })
    await wrapper.setProps({ active: false })
    await wrapper.setProps({ active: true })
    expect(flags.refreshBlockedWidgetOrigins).toHaveBeenCalledTimes(3)
  })

  it('previews each declared widget with its sizes in the user\'s language, and hides apps without a file', async () => {
    store.galleryFiles.set('https://swap.example/', { widgets: [DEFINITION] })
    store.galleryFiles.set('https://none.example/', null)
    const wrapper = render()
    await flushPromises()
    expect(wrapper.text()).toContain('Swap status')
    expect(wrapper.text()).toContain('Follows your swap.')
    expect(wrapper.text()).toContain('Icon · Klein · Groß')
    expect(wrapper.find('[data-testid="gallery-app-https://none.example/"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="mini-app-widget-large"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Mini Apps with widgets appear here once you\'ve opened them.')
  })

  it('shows a Mini App\'s address under its name', async () => {
    store.galleryFiles.set('https://swap.example/', { widgets: [DEFINITION] })
    const wrapper = render()
    await flushPromises()
    expect(wrapper.find('[data-testid="gallery-address-https://swap.example/"]').text()).toBe('swap.example')
    expect(wrapper.findAll('[data-testid^="gallery-address-"]')).toHaveLength(1)
  })

  it('says that a Mini App\'s widgets may contact its site, only when it lists any', async () => {
    store.galleryFiles.set('https://swap.example/', { widgets: [DEFINITION] })
    const listed = render()
    await flushPromises()
    expect(listed.find('[data-testid="gallery-contact-notice"]').text()).toContain('contact their site')

    store.galleryFiles.set('https://swap.example/', null)
    const empty = render()
    await flushPromises()
    expect(empty.find('[data-testid="gallery-contact-notice"]').exists()).toBe(false)
  })

  it('asks before adding a widget that wants permissions, says so on its row, and adds nothing on no', async () => {
    store.galleryFiles.set('https://swap.example/', { widgets: [{ ...DEFINITION, permissions: ['addresses'] }] })
    const wrapper = render()
    await flushPromises()
    expect(wrapper.find('[data-testid="gallery-permissions-swap"]').text()).toContain('your addresses')
    confirm.mockResolvedValue(false)
    await wrapper.find('[data-testid="gallery-add-swap"]').trigger('click')
    await flushPromises()
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ type: 'widget', permissions: ['addresses'] }))
    expect(store.add).not.toHaveBeenCalled()
    confirm.mockResolvedValue(true)
    await wrapper.find('[data-testid="gallery-add-swap"]').trigger('click')
    await flushPromises()
    expect(store.add).toHaveBeenCalledWith('https://swap.example/', expect.anything(), ['addresses'], 'gallery')
  })

  it('opens one sheet when Add is tapped twice', async () => {
    store.galleryFiles.set('https://swap.example/', { widgets: [{ ...DEFINITION, permissions: ['addresses'] }] })
    const wrapper = render()
    await flushPromises()
    confirm.mockClear()
    confirm.mockReturnValue(new Promise(() => {}))
    await wrapper.find('[data-testid="gallery-add-swap"]').trigger('click')
    await wrapper.find('[data-testid="gallery-add-swap"]').trigger('click')
    await flushPromises()
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  it('forgets preview images when the gallery goes away without closing first', async () => {
    const wrapper = render()
    await flushPromises()
    store.clearPreviewImages.mockClear()
    wrapper.unmount()
    expect(store.clearPreviewImages).toHaveBeenCalled()
  })

  it('starts no preview downloads once closed, when the files arrive late', async () => {
    let done = () => {}
    store.loadGallery.mockReturnValueOnce(new Promise<void>((resolve) => {
      done = resolve
    }) as never)
    store.loadPreviewImages.mockClear()
    const wrapper = render()
    await flushPromises()
    await wrapper.setProps({ active: false })
    done()
    await flushPromises()
    expect(store.loadPreviewImages).not.toHaveBeenCalled()
  })

  it('loads preview images when open and forgets them when closed', async () => {
    const wrapper = render()
    await flushPromises()
    expect(store.loadPreviewImages).toHaveBeenCalled()
    await wrapper.setProps({ active: false })
    await flushPromises()
    expect(store.clearPreviewImages).toHaveBeenCalled()
  })

  it('asks the catalog\'s sites only when the user taps to look, and then lists what they offer', async () => {
    store.catalogScopes.mockReturnValue(['https://catalog.example/'])
    const wrapper = render()
    await flushPromises()
    expect(store.loadGallery).not.toHaveBeenCalledWith(expect.arrayContaining(['https://catalog.example/']))
    await wrapper.find('[data-testid="gallery-find-more"]').trigger('click')
    await flushPromises()
    expect(store.loadGallery).toHaveBeenLastCalledWith(expect.arrayContaining(['https://catalog.example/']))
    expect(wrapper.find('[data-testid="gallery-find-more"]').exists()).toBe(false)
    store.galleryFiles.set('https://catalog.example/', { widgets: [DEFINITION] })
    await flushPromises()
    expect(wrapper.find('[data-testid="gallery-app-https://catalog.example/"]').exists()).toBe(true)
  })

  it('offers no search when the catalog has nothing more', async () => {
    store.catalogScopes.mockReturnValue([])
    const wrapper = render()
    await flushPromises()
    expect(wrapper.find('[data-testid="gallery-find-more"]').exists()).toBe(false)
  })

  it('offers Browse Mini Apps when no opened Mini App lists widgets', async () => {
    store.galleryFiles.set('https://swap.example/', null)
    const wrapper = render()
    await flushPromises()
    await wrapper.find('[data-testid="gallery-browse"]').trigger('click')
    expect(wrapper.emitted('browse')).toHaveLength(1)
  })

  it('hides Browse Mini Apps while files load and once a Mini App lists widgets', async () => {
    store.galleryFiles.set('https://swap.example/', 'loading')
    const wrapper = render()
    await flushPromises()
    expect(wrapper.find('[data-testid="gallery-browse"]').exists()).toBe(false)
    store.galleryFiles.set('https://swap.example/', { widgets: [DEFINITION] })
    await flushPromises()
    expect(wrapper.find('[data-testid="gallery-browse"]').exists()).toBe(false)
  })

  it('shows a placeholder while a file loads', async () => {
    store.galleryFiles.set('https://swap.example/', 'loading')
    const wrapper = render()
    await flushPromises()
    expect(wrapper.find('[data-testid="gallery-loading"]').exists()).toBe(true)
  })

  it('shows each file as it arrives with one loading placeholder while others load', async () => {
    store.galleryFiles.set('https://swap.example/', { widgets: [DEFINITION] })
    store.galleryFiles.set('https://swap.example/app/', 'loading')
    store.galleryFiles.set('https://none.example/', 'loading')
    const wrapper = render()
    await flushPromises()
    expect(wrapper.find('[data-testid="gallery-app-https://swap.example/"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-testid="gallery-loading"]')).toHaveLength(1)
  })

  it('hides a scope whose file declares no widgets', async () => {
    store.galleryFiles.set('https://swap.example/', { widgets: [] })
    const wrapper = render()
    await flushPromises()
    expect(wrapper.find('[data-testid="gallery-app-https://swap.example/"]').exists()).toBe(false)
  })

  it('shows neither a section nor a placeholder for a scope whose load failed', async () => {
    store.galleryFiles.set('https://swap.example/', { widgets: [DEFINITION] })
    const wrapper = render()
    await flushPromises()
    expect(wrapper.find('[data-testid="gallery-app-https://none.example/"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="gallery-app-https://swap.example/app/"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="gallery-loading"]').exists()).toBe(false)
  })

  it('adds a widget', async () => {
    store.galleryFiles.set('https://swap.example/', { widgets: [DEFINITION] })
    const wrapper = render()
    await flushPromises()
    await wrapper.find('[data-testid="gallery-add-swap"]').trigger('click')
    expect(store.add).toHaveBeenCalledWith('https://swap.example/', DEFINITION, [], 'gallery')
    expect(setToast).not.toHaveBeenCalled()
  })

  it.each([
    ['disabled', 'Widgets are paused for now.'],
    ['cannot_serve', 'Widgets of this Mini App are not available'],
    ['blocked', 'Widgets of this Mini App are not available'],
    ['unreadable', 'Home widgets cannot be changed right now. Please try again later.'],
    ['home_full', `Home holds at most ${WIDGET_LIMITS.widgetsOnHome} widgets`],
    ['mini_app_limit', `A Mini App can have at most ${WIDGET_LIMITS.widgetsPerMiniApp} widgets on Home`],
  ])('says why Home refused a widget: %s', async (refusal, message) => {
    store.galleryFiles.set('https://swap.example/', { widgets: [DEFINITION] })
    store.add.mockReturnValue(refusal)
    const wrapper = render()
    await flushPromises()
    await wrapper.find('[data-testid="gallery-add-swap"]').trigger('click')
    await flushPromises()
    expect(setToast).toHaveBeenCalledExactlyOnceWith({ type: 'error', message })
  })

  it('adds as the gallery, which the store counts, and adds nothing the user declined', async () => {
    store.galleryFiles.set('https://swap.example/app/', { widgets: [DEFINITION, { ...DEFINITION, id: 'wants', permissions: ['addresses'] }] })
    recents.value = [{ url: 'https://swap.example', name: 'Swap', icon: '' }]
    const wrapper = render()
    await flushPromises()
    await wrapper.find('[data-testid="gallery-add-swap"]').trigger('click')
    expect(store.add).toHaveBeenCalledExactlyOnceWith('https://swap.example/app/', DEFINITION, [], 'gallery')
    confirm.mockResolvedValue(false)
    await wrapper.find('[data-testid="gallery-add-wants"]').trigger('click')
    await flushPromises()
    expect(store.add).toHaveBeenCalledTimes(1)
    expect(trackWidgetAdded).not.toHaveBeenCalled()
  })

  it('marks widgets already on Home', async () => {
    store.galleryFiles.set('https://swap.example/', { widgets: [DEFINITION] })
    store.isOnHome.mockReturnValue(true)
    const wrapper = render()
    await flushPromises()
    const button = wrapper.find('[data-testid="gallery-add-swap"]')
    expect(button.text()).toBe('On Home')
    expect(button.attributes('disabled')).toBeDefined()
  })

  it('loads a section icon without cookies, and shows the generic icon when the site does not allow that', async () => {
    store.galleryFiles.set('https://swap.example/', { widgets: [DEFINITION] })
    const wrapper = render()
    await flushPromises()
    const icon = wrapper.find('[data-testid="gallery-app-https://swap.example/"] img')
    expect(icon.attributes('crossorigin')).toBe('anonymous')
    await icon.trigger('error')
    expect(icon.attributes('src')).toMatch(/^data:image\/svg\+xml/)
  })

  it('says when Mini Apps could not be reached, and asks them again at once on Try again, keeping focus in the gallery', async () => {
    store.galleryFiles.set('https://swap.example/', { widgets: [DEFINITION] })
    store.unreachable.add('https://none.example/')
    const wrapper = render(true, document.body)
    await flushPromises()
    expect(wrapper.find('[role="status"] [data-testid="gallery-unreachable"]').text()).toContain('Some Mini Apps couldn\'t be reached. Try again later.')
    expect(wrapper.find('[data-testid="gallery-retry"]').classes()).toContain('min-h-11')
    store.loadGallery.mockClear()
    store.loadPreviewImages.mockClear()
    await wrapper.find('[data-testid="gallery-retry"]').trigger('click')
    await flushPromises()
    const scopes = ['https://swap.example/', 'https://swap.example/app/', 'https://none.example/']
    expect(store.retryGallery).toHaveBeenCalledExactlyOnceWith(scopes)
    expect(store.loadPreviewImages).toHaveBeenCalledExactlyOnceWith(scopes)
    expect(wrapper.find('[data-testid="gallery-unreachable"]').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.find('[data-testid="gallery-heading"]').element)
    wrapper.unmount()
  })

  it('says nothing about sites it was not asked to show', async () => {
    store.unreachable.add('https://elsewhere.example/')
    const wrapper = render()
    await flushPromises()
    expect(wrapper.find('[data-testid="gallery-unreachable"]').exists()).toBe(false)
  })

  it('says when looking further found no other Mini App with widgets', async () => {
    store.catalogScopes.mockReturnValue(['https://catalog.example/'])
    store.galleryFiles.set('https://swap.example/', { widgets: [DEFINITION] })
    const wrapper = render()
    await flushPromises()
    const status = wrapper.find('[role="status"]').element
    expect(wrapper.text()).not.toContain('No other Mini Apps offer widgets yet')
    await wrapper.find('[data-testid="gallery-find-more"]').trigger('click')
    store.galleryFiles.set('https://catalog.example/', 'loading')
    await flushPromises()
    expect(wrapper.text()).not.toContain('No other Mini Apps offer widgets yet')
    store.galleryFiles.set('https://catalog.example/', null)
    await flushPromises()
    expect(wrapper.find('[data-testid="gallery-none-found"]').text()).toBe('No other Mini Apps offer widgets yet')
    expect(wrapper.find('[role="status"]').element).toBe(status)
    expect(status.contains(wrapper.find('[data-testid="gallery-none-found"]').element)).toBe(true)
    store.galleryFiles.set('https://catalog.example/', { widgets: [DEFINITION] })
    await flushPromises()
    expect(wrapper.find('[data-testid="gallery-none-found"]').exists()).toBe(false)
  })

  it('says a site could not be reached rather than that none offers widgets', async () => {
    store.catalogScopes.mockReturnValue(['https://catalog.example/'])
    const wrapper = render()
    await flushPromises()
    await wrapper.find('[data-testid="gallery-find-more"]').trigger('click')
    store.unreachable.add('https://catalog.example/')
    await flushPromises()
    expect(wrapper.find('[data-testid="gallery-unreachable"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="gallery-none-found"]').exists()).toBe(false)
  })

  it('names the widget on its Add button, and shows previews as pictures', async () => {
    store.galleryFiles.set('https://swap.example/', { widgets: [DEFINITION] })
    const wrapper = render()
    await flushPromises()
    expect(wrapper.find('[data-testid="gallery-add-swap"]').attributes('aria-label')).toBe('Add Swap status to Home')
    expect(wrapper.find('[data-testid="gallery-add-swap"]').text()).toBe('Add')
    expect(wrapper.find('[data-testid="mini-app-widget-large"]').attributes('role')).toBe('img')
  })

  it('lets right-to-left Mini App text set its own direction', async () => {
    store.galleryFiles.set('https://swap.example/', { widgets: [DEFINITION] })
    const wrapper = render()
    await flushPromises()
    const section = wrapper.find('[data-testid="gallery-app-https://swap.example/"]')
    for (const text of ['Swap', 'swap.example', 'Swap status', 'Follows your swap.'])
      expect(section.findAll('p').filter(p => p.text() === text).map(p => p.attributes('dir'))).toEqual(['auto'])
  })
})

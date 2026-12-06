import type { CompetitionMiniApp } from '@/stores/competition-mini-apps'
import type { DApp } from '@/stores/mini-apps'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { getGoogleFaviconUrl } from '@/lib/site-metadata'
import MyAppsCatalogTile from './MyAppsCatalogTile.vue'

const { competition, kept, miniApps, myApps, reducedMotion, showAnimations } = await vi.hoisted(async () => {
  const { reactive, ref } = await import('vue')
  const kept = reactive(new Set<string>())
  return {
    kept,
    showAnimations: ref(true),
    reducedMotion: ref(false),
    miniApps: reactive({ featuredDApps: [] as DApp[], nonFeaturedDApps: [] as DApp[] }),
    myApps: reactive({
      ready: true,
      isKept: (url: string) => kept.has(url),
      keep: vi.fn<(app: { url: string, name: string }, source: 'keep_toast' | 'catalog_tile') => { page: number }>(),
    }),
    competition: reactive({ apps: [] as CompetitionMiniApp[], isLoading: false, hasLoaded: false, load: vi.fn(() => Promise.resolve()) }),
  }
})

vi.mock('pinia', () => ({ storeToRefs: <T>(store: T) => store }))
vi.mock('@/stores/app', () => ({ useApp: () => ({ showAnimations }) }))
vi.mock('@/stores/mini-apps', () => ({ stripTrailingSlash: (url: string) => url.replace(/\/$/, ''), useMiniApps: () => miniApps }))
vi.mock('@/stores/my-apps', () => ({ useMyApps: () => myApps }))
vi.mock('@/stores/competition-mini-apps', () => ({ useCompetitionMiniApps: () => competition }))
vi.mock('motion-v', async () => {
  const { defineComponent } = await import('vue')
  return {
    motion: { div: defineComponent({ template: '<div><slot /></div>' }), span: defineComponent({ template: '<span><slot /></span>' }) },
    useReducedMotion: () => reducedMotion,
  }
})

const translate = (message: string, values: Record<string, unknown> = {}) => message.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key]))

enableAutoUnmount(afterEach)

function dapp(name: string, extra: Partial<DApp> = {}): DApp {
  const url = `https://${name.toLowerCase()}.example`
  return { name, url, icon: `${url}/logo.png`, featured: false, ...extra }
}

function cover(app: DApp, thumbnail?: string): CompetitionMiniApp {
  return { cycle: 'cycle3', name: app.name, category: 'Payments', tagline: '', description: '', url: `${app.url}/`, icon: `${app.url}/icon.png`, thumbnail, screenshots: [], teamMembers: [] }
}

function render(props: { w: number, h: number, live?: boolean, rotates?: boolean, featured?: string }) {
  return mount(MyAppsCatalogTile, { props, global: { mocks: { $t: translate } }, attachTo: document.body })
}

const addLabel = (wrapper: ReturnType<typeof render>) => wrapper.find('[data-testid="catalog-add"]').attributes('aria-label')
const shownName = (wrapper: ReturnType<typeof render>) => wrapper.get('[data-testid="catalog-slide"][data-current]').get('[data-testid="catalog-name"]').text()

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  kept.clear()
  showAnimations.value = true
  reducedMotion.value = false
  Object.assign(myApps, { ready: true })
  Object.assign(miniApps, { featuredDApps: [dapp('Shop', { featured: true })], nonFeaturedDApps: [dapp('Abapay'), dapp('Cinema'), dapp('Darts')] })
  Object.assign(competition, { apps: [], isLoading: false, hasLoaded: false })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('myAppsCatalogTile', () => {
  it('draws the icon at 1x1 and the arrow card at 2x1 and 4x1', async () => {
    const icon = render({ w: 1, h: 1, live: true, rotates: true })
    expect(icon.text()).toBe('Catalog')
    expect(icon.find('[data-testid="catalog-featured"]').exists()).toBe(false)
    await icon.get('button').trigger('click')
    expect(icon.emitted('open')).toHaveLength(1)

    const narrow = render({ w: 2, h: 1, live: true, rotates: true })
    expect(narrow.text()).toBe('CatalogAdd apps')
    expect(narrow.find('[data-testid="catalog-arrow"]').exists()).toBe(true)
    expect(narrow.find('[data-testid="catalog-featured"]').exists()).toBe(false)
    expect(narrow.get('[data-testid="catalog-open"]').attributes('aria-label')).toBe('Mini App Catalog')
    await narrow.get('[data-testid="catalog-open"]').trigger('click')
    expect(narrow.emitted('open')).toHaveLength(1)

    const banner = render({ w: 4, h: 1, live: true, rotates: true })
    expect(banner.text()).toBe('Mini App CatalogAdd apps to pay, save and earn')
    expect(banner.find('[data-testid="catalog-arrow"]').exists()).toBe(true)
    expect(banner.find('[data-testid="catalog-featured"]').exists()).toBe(false)
    expect(banner.find('[data-testid="catalog-add"]').exists()).toBe(false)
  })

  it('shows the featured app with Add from two rows', async () => {
    const square = render({ w: 2, h: 2, live: true })
    expect(square.text()).toContain('Catalog')
    expect(square.find('[data-testid="catalog-arrow"]').exists()).toBe(true)
    expect(shownName(square)).toBe('Shop')
    expect(addLabel(square)).toBe('Add Shop to My Apps')
    expect(square.get('[data-testid="catalog-add"]').text()).toBe('')
    expect(square.find('[data-testid="catalog-badge"]').exists()).toBe(false)
    expect(square.findAll('[data-testid="catalog-dot"]')).toHaveLength(4)

    const wide = render({ w: 4, h: 2, live: true })
    expect(wide.text()).toContain('Mini App Catalog')
    expect(wide.get('[data-testid="catalog-add"]').text()).toBe('Add')
    expect(wide.get('[data-testid="catalog-badge"]').text()).toBe('Featured')
    expect(wide.find('[data-testid="catalog-description"]').exists()).toBe(false)

    miniApps.featuredDApps = [dapp('Shop', { featured: true, description: 'Gift cards and top-ups' })]
    const tall = render({ w: 4, h: 3, live: true })
    expect(tall.get('[data-testid="catalog-description"]').text()).toBe('Gift cards and top-ups')
    expect(tall.get('[data-testid="catalog-slides"]').attributes('aria-hidden')).toBe('true')
    await tall.get('[data-testid="catalog-add"]').trigger('click')
    expect(tall.emitted('open')).toBeUndefined()
  })

  it('does not rotate under reduced motion or while held', async () => {
    const wrapper = render({ w: 4, h: 2, live: true, rotates: true })
    expect(addLabel(wrapper)).toBe('Add Shop to My Apps')
    vi.advanceTimersByTime(6000)
    await nextTick()
    expect(addLabel(wrapper)).toBe('Add Abapay to My Apps')
    expect(wrapper.emitted('update:featured')).toEqual([['https://abapay.example']])

    await wrapper.setProps({ rotates: false })
    vi.advanceTimersByTime(18_000)
    await nextTick()
    expect(addLabel(wrapper)).toBe('Add Abapay to My Apps')

    await wrapper.setProps({ rotates: true })
    reducedMotion.value = true
    await nextTick()
    vi.advanceTimersByTime(18_000)
    await nextTick()
    expect(addLabel(wrapper)).toBe('Add Abapay to My Apps')

    reducedMotion.value = false
    showAnimations.value = false
    await nextTick()
    vi.advanceTimersByTime(18_000)
    await nextTick()
    expect(addLabel(wrapper)).toBe('Add Abapay to My Apps')

    showAnimations.value = true
    await nextTick()
    vi.advanceTimersByTime(6000)
    await nextTick()
    expect(addLabel(wrapper)).toBe('Add Cinema to My Apps')
  })

  it('keeps the featured app and offers View', async () => {
    myApps.keep.mockImplementation(({ url }) => {
      kept.add(url)
      return { page: 0 }
    })
    const wrapper = render({ w: 4, h: 2, live: true, rotates: true })
    await wrapper.get('[data-testid="catalog-add"]').trigger('click')
    expect(myApps.keep).toHaveBeenCalledExactlyOnceWith({ url: 'https://shop.example', name: 'Shop' }, 'catalog_tile')
    expect(wrapper.emitted('open')).toBeUndefined()
    expect(wrapper.emitted('update:featured')).toEqual([['https://shop.example']])
    expect(shownName(wrapper)).toBe('Shop')
    expect(wrapper.find('[data-testid="catalog-add"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="catalog-added"]').text()).toBe('Added')

    vi.advanceTimersByTime(1699)
    await nextTick()
    expect(shownName(wrapper)).toBe('Shop')
    vi.advanceTimersByTime(1)
    await nextTick()
    expect(shownName(wrapper)).toBe('Abapay')
    expect(addLabel(wrapper)).toBe('Add Abapay to My Apps')
    vi.advanceTimersByTime(5999)
    await nextTick()
    expect(shownName(wrapper)).toBe('Abapay')
    vi.advanceTimersByTime(1)
    await nextTick()
    expect(shownName(wrapper)).toBe('Cinema')
  })

  it('keeps an added app in its place until the tile stops turning', async () => {
    myApps.keep.mockImplementation(({ url }) => {
      kept.add(url)
      return { page: 0 }
    })
    const wrapper = render({ w: 4, h: 2, live: true, rotates: true })
    const activeDot = () => wrapper.findAll('[data-testid="catalog-dot"]').findIndex(dot => dot.attributes('data-current') !== undefined)
    await wrapper.get('[data-testid="catalog-add"]').trigger('click')
    vi.advanceTimersByTime(1700)
    await nextTick()
    const seen: string[] = []
    for (let turn = 0; turn < 3; turn++) {
      vi.advanceTimersByTime(6000)
      await nextTick()
      seen.push(shownName(wrapper))
    }
    expect(seen).toEqual(['Cinema', 'Darts', 'Shop'])
    expect(wrapper.get('[data-testid="catalog-added"]').text()).toBe('Added')
    expect(activeDot()).toBe(0)

    await wrapper.setProps({ rotates: false })
    await wrapper.setProps({ rotates: true })
    expect(shownName(wrapper)).toBe('Shop')
    expect(activeDot()).toBe(3)
    vi.advanceTimersByTime(6000)
    await nextTick()
    expect(shownName(wrapper)).toBe('Abapay')
  })

  it('puts apps the user does not keep first', async () => {
    miniApps.featuredDApps = [dapp('Swap', { featured: true }), dapp('Shop', { featured: true })]
    miniApps.nonFeaturedDApps = [dapp('Abapay'), dapp('Books'), dapp('Cinema'), dapp('Darts'), dapp('Eggs')]
    kept.add('https://swap.example')
    kept.add('https://books.example')
    const wrapper = render({ w: 4, h: 2, live: true, rotates: true })
    expect(wrapper.findAll('[data-testid="catalog-dot"]')).toHaveLength(5)
    const seen: string[] = []
    for (let turn = 0; turn < 6; turn++) {
      seen.push(shownName(wrapper))
      vi.advanceTimersByTime(6000)
      await nextTick()
    }
    expect(seen).toEqual(['Shop', 'Abapay', 'Cinema', 'Darts', 'Eggs', 'Shop'])

    for (const app of [...miniApps.featuredDApps, ...miniApps.nonFeaturedDApps])
      kept.add(app.url)
    const allKept = render({ w: 4, h: 2, live: true, rotates: true })
    expect(shownName(allKept)).toBe('Swap')
    expect(allKept.findAll('[data-testid="catalog-dot"]')).toHaveLength(5)
    expect(allKept.find('[data-testid="catalog-add"]').exists()).toBe(false)
    expect(allKept.get('[data-testid="catalog-added"]').text()).toBe('Added')
  })

  it('shows a kept app as added, with a heart only when narrow, and a tap on it opens the catalog', async () => {
    kept.add('https://shop.example')
    miniApps.nonFeaturedDApps = []
    const wrapper = render({ w: 2, h: 2, live: true, rotates: true })
    expect(shownName(wrapper)).toBe('Shop')
    expect(wrapper.find('[data-testid="catalog-add"]').exists()).toBe(false)
    const added = wrapper.get('[data-testid="catalog-added"]')
    expect(added.element.matches('button, [role], [tabindex], [aria-label], [aria-disabled]')).toBe(false)
    expect(added.find('button').exists()).toBe(false)
    expect(added.get('.sr-only').text()).toBe('Added')
    await added.trigger('click')
    expect(wrapper.emitted('open')).toHaveLength(1)
    expect(myApps.keep).not.toHaveBeenCalled()

    const wide = render({ w: 4, h: 2, live: true, rotates: true })
    expect(wide.get('[data-testid="catalog-added"]').text()).toBe('Added')
    expect(wide.find('[data-testid="catalog-added"] .sr-only').exists()).toBe(false)
  })

  it('moves keyboard focus to the card when Add turns into Added', async () => {
    myApps.keep.mockImplementation(({ url }) => {
      kept.add(url)
      return { page: 0 }
    })
    const wrapper = render({ w: 4, h: 2, live: true, rotates: true })
    const add = wrapper.get<HTMLButtonElement>('[data-testid="catalog-add"]')
    add.element.focus()
    await add.trigger('click')
    expect(wrapper.find('[data-testid="catalog-add"]').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('[data-testid="catalog-open"]').element)
    expect(wrapper.emitted('open')).toBeUndefined()
  })

  it('keeps exactly one current dot when the added app is sorted past the first five', async () => {
    myApps.keep.mockImplementation(({ url }) => {
      kept.add(url)
      return { page: 0 }
    })
    miniApps.nonFeaturedDApps = [dapp('Abapay'), dapp('Books'), dapp('Cinema'), dapp('Darts'), dapp('Eggs')]
    const wrapper = render({ w: 4, h: 2, live: true, rotates: true })
    const dots = () => wrapper.findAll('[data-testid="catalog-dot"]')
    const currentDots = () => dots().filter(dot => dot.attributes('data-current') !== undefined)
    expect(dots()).toHaveLength(5)
    await wrapper.get('[data-testid="catalog-add"]').trigger('click')
    await wrapper.setProps({ rotates: false })
    expect(shownName(wrapper)).toBe('Shop')
    expect(dots()).toHaveLength(6)
    expect(currentDots()).toHaveLength(1)
    expect(dots().at(-1)!.attributes('data-current')).toBeDefined()

    await wrapper.setProps({ rotates: true })
    vi.advanceTimersByTime(1700)
    await nextTick()
    expect(shownName(wrapper)).toBe('Abapay')
    expect(dots()).toHaveLength(5)
    expect(currentDots()).toHaveLength(1)
  })

  it('offers no Add before My Apps is ready, nor in a preview', async () => {
    myApps.ready = false
    expect(render({ w: 4, h: 2, live: true }).find('[data-testid="catalog-add"]').exists()).toBe(false)
    myApps.ready = true
    const preview = render({ w: 4, h: 2 })
    expect(preview.find('[data-testid="catalog-add"]').exists()).toBe(false)
    expect(preview.get('[data-testid="catalog-featured"]').text()).toContain('Add')
    expect(shownName(preview)).toBe('Shop')
  })

  it('draws a preview or a copy without timers, at the app it is given', async () => {
    const preview = render({ w: 4, h: 2, rotates: true, featured: 'https://cinema.example' })
    expect(shownName(preview)).toBe('Cinema')
    expect(preview.findAll('[data-testid="catalog-slide"]')).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(18_000)
    await nextTick()
    expect(shownName(preview)).toBe('Cinema')
    expect(competition.load).not.toHaveBeenCalled()
  })

  it('draws the plain card while the catalog has no apps, and one app without dots or turns', async () => {
    miniApps.featuredDApps = []
    miniApps.nonFeaturedDApps = []
    const empty = render({ w: 4, h: 2, live: true, rotates: true })
    expect(empty.find('[data-testid="catalog-featured"]').exists()).toBe(false)
    expect(empty.text()).toBe('Mini App CatalogAdd apps to pay, save and earn')
    expect(empty.find('[data-testid="catalog-arrow"]').exists()).toBe(true)

    miniApps.nonFeaturedDApps = [dapp('Abapay')]
    await nextTick()
    expect(shownName(empty)).toBe('Abapay')
    expect(empty.findAll('[data-testid="catalog-dot"]')).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('draws a cover from the competition feed, or the logo, and falls back when either fails', async () => {
    const [shop, abapay] = [miniApps.featuredDApps[0]!, miniApps.nonFeaturedDApps[0]!]
    competition.apps = [cover(shop, 'https://feed.example/shop.png'), cover(abapay)]
    const wrapper = render({ w: 4, h: 2, live: true, rotates: true })
    const slides = wrapper.findAll('[data-testid="catalog-slide"]')
    expect(slides).toHaveLength(4)
    const coverImage = slides[0]!.get('[data-testid="catalog-cover"]')
    expect(coverImage.attributes()).toMatchObject({ src: 'https://feed.example/shop.png', loading: 'lazy', referrerpolicy: 'no-referrer', alt: '' })
    expect(coverImage.classes()).toContain('object-cover')
    expect(slides[1]!.find('[data-testid="catalog-cover"]').exists()).toBe(false)
    const logo = slides[1]!.get<HTMLImageElement>('[data-testid="catalog-logo"]')
    expect(logo.attributes('src')).toBe('https://abapay.example/logo.png')

    await coverImage.trigger('error')
    expect(slides[0]!.find('[data-testid="catalog-cover"]').exists()).toBe(false)
    expect(slides[0]!.get('[data-testid="catalog-logo"]').attributes('src')).toBe('https://shop.example/logo.png')

    await logo.trigger('error')
    expect(logo.element.src).toBe(getGoogleFaviconUrl('https://abapay.example'))
  })

  it('keeps every app mounted while it turns, so no cover is asked for again', async () => {
    competition.apps = miniApps.nonFeaturedDApps.map(app => cover(app, `${app.url}/cover.png`))
    const wrapper = render({ w: 4, h: 2, live: true, rotates: true })
    const before = wrapper.findAll('img').map(image => image.element)
    for (let turn = 0; turn < 4; turn++) {
      vi.advanceTimersByTime(6000)
      await nextTick()
    }
    expect(wrapper.findAll('img').map(image => image.element)).toEqual(before)
  })

  it('loads the competition feed once it is on screen, unless it has loaded', async () => {
    const wrapper = render({ w: 4, h: 2, live: true, rotates: false })
    expect(competition.load).not.toHaveBeenCalled()
    await wrapper.setProps({ rotates: true })
    expect(competition.load).toHaveBeenCalledOnce()
    competition.isLoading = true
    await wrapper.setProps({ rotates: false })
    await wrapper.setProps({ rotates: true })
    expect(competition.load).toHaveBeenCalledOnce()

    competition.load.mockClear()
    Object.assign(competition, { isLoading: false, hasLoaded: false, apps: [cover(miniApps.featuredDApps[0]!, 'https://feed.example/shop.png')] })
    render({ w: 4, h: 1, live: true, rotates: true })
    render({ w: 4, h: 2, rotates: true })
    await flushPromises()
    expect(competition.load).not.toHaveBeenCalled()
    render({ w: 4, h: 2, live: true, rotates: true })
    expect(competition.load).toHaveBeenCalledOnce()

    competition.load.mockClear()
    competition.hasLoaded = true
    render({ w: 4, h: 2, live: true, rotates: true })
    await flushPromises()
    expect(competition.load).not.toHaveBeenCalled()
  })

  it('stops turning while the keyboard is on it, so Add keeps its app', async () => {
    const wrapper = render({ w: 4, h: 2, live: true, rotates: true })
    const add = wrapper.get<HTMLButtonElement>('[data-testid="catalog-add"]')
    add.element.focus()
    await nextTick()
    vi.advanceTimersByTime(18_000)
    await nextTick()
    expect(addLabel(wrapper)).toBe('Add Shop to My Apps')
    expect(document.activeElement).toBe(add.element)
    add.element.blur()
    await nextTick()
    vi.advanceTimersByTime(6000)
    await nextTick()
    expect(addLabel(wrapper)).toBe('Add Abapay to My Apps')
  })
})

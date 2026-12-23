import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  httpGet: vi.fn(),
  preferences: new Map<string, string>(),
  trackMiniAppCatalogLoadFailed: vi.fn(),
}))

vi.mock('@/lib/analytics', () => ({ trackMiniAppCatalogLoadFailed: state.trackMiniAppCatalogLoadFailed }))

vi.mock('@capacitor/core', () => ({
  CapacitorHttp: { get: state.httpGet },
}))

vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: vi.fn(async ({ key }: { key: string }) => ({ value: state.preferences.get(key) ?? null })),
    set: vi.fn(async ({ key, value }: { key: string, value: string }) => { state.preferences.set(key, value) }),
    remove: vi.fn(async ({ key }: { key: string }) => { state.preferences.delete(key) }),
  },
}))

vi.mock('@/lib/site-metadata', () => ({
  getFaviconUrl: (url: string) => `https://icons.example/${encodeURIComponent(url)}`,
}))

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
    screenshots: ['https://assets.example/one.png', 'not-a-url', 'https://assets.example/two.png'],
    login: 'builder',
    xAccount: 'roundtrip',
    teamName: 'Roundtrip Team',
    teamMembers: ['Ada', '', 123],
    submittedAt: '2026-07-10T12:36:19.329Z',
    ...overrides,
  }
}

const entry = {
  id: 'competition/cycle1/builder',
  slug: 'builder',
  name: 'Roundtrip',
  type: null,
  availability: 'reachable',
  url: 'https://roundtrip.example/',
  category: 'Productivity',
  description: 'Split the trip.',
  logo: 'https://assets.example/icon.png',
  developer: '@builder',
  source: null,
  featured: false,
}

function response(submissions: unknown[]) {
  return { status: 200, data: { version: 1, apps: [{ ...entry, submissions }] } }
}

function submissionNames(store: { listings: { submissions: { name: string }[] }[] }) {
  return store.listings.flatMap(app => app.submissions.map(submission => submission.name))
}

function cache(name: string) {
  state.preferences.set('miniAppsCatalogV1', JSON.stringify(response([remoteApp({ name })]).data))
}

describe('unified Mini Apps catalog', () => {
  beforeEach(() => {
    state.httpGet.mockReset()
    state.trackMiniAppCatalogLoadFailed.mockReset()
    state.preferences.clear()
    setActivePinia(createPinia())
    vi.resetModules()
  })

  it('maps every supported feed field and sanitizes optional values', async () => {
    state.httpGet.mockResolvedValue(response([remoteApp()]))
    const { useMiniAppCatalog } = await import('./mini-app-catalog')
    const store = useMiniAppCatalog()

    await store.load()

    expect(store.listings[0]?.submissions).toEqual([{
      cycle: 'cycle1',
      name: 'Roundtrip',
      category: 'Productivity',
      tagline: 'Split the trip. Settle in a tap.',
      description: 'Track shared expenses and settle in NIM.',
      url: 'https://roundtrip.example/',
      thumbnail: 'https://assets.example/thumbnail.png',
      screenshots: ['https://assets.example/one.png', 'https://assets.example/two.png'],
      githubLogin: 'builder',
      xAccount: 'roundtrip',
      submittedAt: '2026-07-10T12:36:19.329Z',
    }])
  })

  it('keeps valid entries and drops malformed entries', async () => {
    state.httpGet.mockResolvedValue(response([
      remoteApp(),
      remoteApp({ name: '', url: 'javascript:alert(1)' }),
      null,
    ]))
    const { useMiniAppCatalog } = await import('./mini-app-catalog')
    const store = useMiniAppCatalog()

    await store.load()

    expect(submissionNames(store)).toEqual(['Roundtrip'])
  })

  it('drops entries whose Mini App URL is cleartext http', async () => {
    state.httpGet.mockResolvedValue(response([
      remoteApp(),
      remoteApp({ name: 'Cleartext', url: 'http://cleartext.example/' }),
    ]))
    const { useMiniAppCatalog } = await import('./mini-app-catalog')
    const store = useMiniAppCatalog()

    await store.load()

    expect(submissionNames(store)).toEqual(['Roundtrip'])
  })

  it('uses the parent launch URL once and preserves every cycle', async () => {
    const { parseMiniAppCatalog } = await import('./mini-app-catalog')
    const older = remoteApp({ cycle: 'cycle1', url: 'https://old.example/' })
    const latest = remoteApp({ cycle: 'cycle2' })
    const media = { wide: 'https://assets.example/wide.webp' }
    const catalog = parseMiniAppCatalog({
      version: 1,
      apps: [
        { ...entry, id: 'nimiq/roundtrip', slug: 'roundtrip', type: 'nimiq', availability: 'listed', media, submissions: [latest, older] },
        { ...entry, availability: 'unavailable', submissions: [remoteApp({ name: 'Unavailable' })] },
        { ...entry, availability: 'unconfirmed', submissions: [remoteApp({ name: 'Unconfirmed' })] },
        null,
      ],
    })

    expect(catalog?.listings).toMatchObject([{ id: 'nimiq/roundtrip', url: entry.url, media, submissions: [{ cycle: 'cycle2' }, { cycle: 'cycle1' }] }])
    expect(catalog?.listings[0]?.submissions[1]?.url).toBe(older.url)
  })

  it('keeps the apps when collections are malformed', async () => {
    const { parseMiniAppCatalog } = await import('./mini-app-catalog')
    const apps = [{ ...entry, submissions: [remoteApp()] }]
    const grow = { id: 'grow', title: 'Grow your NIM', description: 'Staking', apps: [entry.id] }

    for (const collections of [null, {}, 'grow'])
      expect(parseMiniAppCatalog({ version: 1, apps, collections })).toMatchObject({ listings: [{ id: entry.id }], collections: [] })
    expect(parseMiniAppCatalog({ version: 1, apps, collections: [grow, { ...grow, title: 'Again' }, { id: 'empty' }] })?.collections).toEqual([grow])
  })

  it('shares one request across consumers and restores the unified cache offline', async () => {
    state.httpGet.mockResolvedValueOnce(response([remoteApp()]))
    const { useMiniAppCatalog } = await import('./mini-app-catalog')
    const store = useMiniAppCatalog()
    await Promise.all([store.load(), store.load()])
    await store.load()
    expect(state.httpGet).toHaveBeenCalledOnce()
    expect(state.httpGet).toHaveBeenCalledWith(expect.objectContaining({
      url: 'https://raw.githubusercontent.com/nimiq/awesome/main/src/data/dist/nimiq-mini-app-catalog.json',
    }))

    setActivePinia(createPinia())
    state.httpGet.mockRejectedValueOnce(new Error('offline'))
    const offline = useMiniAppCatalog()
    await offline.load()
    expect(offline.listings).toEqual(store.listings)
    expect(offline.hasRefreshError).toBe(true)
  })

  it.each([{ version: 2, apps: [entry] }, { version: 1, apps: [] }, { version: 1, apps: [null] }])('keeps the previous snapshot on invalid catalog %j', async (data) => {
    const previous = JSON.stringify(response([remoteApp()]).data)
    state.preferences.set('miniAppsCatalogV1', previous)
    state.httpGet.mockResolvedValue({ status: 200, data })
    const { useMiniAppCatalog } = await import('./mini-app-catalog')
    const store = useMiniAppCatalog()
    await store.load()

    expect(store.hasRefreshError).toBe(true)
    expect(store.listings.map(app => app.name)).toEqual(['Roundtrip'])
    expect(state.preferences.get('miniAppsCatalogV1')).toBe(previous)
  })

  it('replaces cached data after a successful refresh', async () => {
    cache('Cached')
    state.httpGet.mockResolvedValue(response([remoteApp({ cycle: 'cycle2', name: 'Fresh' })]))
    const { useMiniAppCatalog } = await import('./mini-app-catalog')
    const store = useMiniAppCatalog()

    await vi.waitFor(() => expect(submissionNames(store)).toEqual(['Cached']))
    await store.load()

    expect(submissionNames(store)).toEqual(['Fresh'])
    expect(state.trackMiniAppCatalogLoadFailed).not.toHaveBeenCalled()
    expect(JSON.parse(state.preferences.get('miniAppsCatalogV1') ?? '{}').apps[0].submissions[0].name).toBe('Fresh')
  })

  it.each([
    { failure: 'no connection', result: () => Promise.reject(new Error('offline')), cached: true, status: undefined },
    { failure: 'a server error', result: () => Promise.resolve({ status: 503, data: '' }), cached: false, status: 503 },
    { failure: 'an unreadable catalog', result: () => Promise.resolve({ status: 200, data: { version: 2, apps: [] } }), cached: true, status: 200 },
  ])('reports $failure and whether a saved catalog was left to show', async ({ result, cached, status }) => {
    if (cached)
      cache('Cached')
    state.httpGet.mockImplementation(result)
    const { useMiniAppCatalog } = await import('./mini-app-catalog')
    const store = useMiniAppCatalog()
    await vi.waitFor(() => expect(store.listings).toHaveLength(cached ? 1 : 0))
    await store.load()
    expect(state.trackMiniAppCatalogLoadFailed).toHaveBeenCalledExactlyOnceWith({ status, has_saved_catalog: cached })
  })

  it('falls back to cache when refresh fails', async () => {
    cache('Cached')
    state.httpGet.mockRejectedValue(new Error('offline'))
    const { useMiniAppCatalog } = await import('./mini-app-catalog')
    const store = useMiniAppCatalog()

    await vi.waitFor(() => expect(submissionNames(store)).toEqual(['Cached']))
    await store.load()

    expect(submissionNames(store)).toEqual(['Cached'])
    expect(store.hasRefreshError).toBe(true)
  })

  it('keeps cached data when every remote entry is malformed', async () => {
    cache('Cached')
    state.httpGet.mockResolvedValue(response([
      remoteApp({ name: '', url: 'javascript:alert(1)' }),
    ]))
    const { useMiniAppCatalog } = await import('./mini-app-catalog')
    const store = useMiniAppCatalog()

    await vi.waitFor(() => expect(submissionNames(store)).toEqual(['Cached']))
    await store.load()

    expect(submissionNames(store)).toEqual(['Cached'])
    expect(store.hasRefreshError).toBe(true)
  })

  it('allows retry after failure', async () => {
    state.httpGet
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(response([remoteApp()]))
    const { useMiniAppCatalog } = await import('./mini-app-catalog')
    const store = useMiniAppCatalog()

    await store.load()
    await store.load()

    expect(state.httpGet).toHaveBeenCalledTimes(2)
    expect(submissionNames(store)).toEqual(['Roundtrip'])
    expect(store.hasRefreshError).toBe(false)
  })
})

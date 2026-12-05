import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sha256HexOfBytes } from '@/lib/crypto'
import { setLocalDevHostsEnabled } from '@/lib/local-dev-hosts'

const fetchMock = vi.fn()
vi.stubGlobal('fetch', fetchMock)

const { fetchWidgetFile, fetchWidgetImage, fetchWidgetRefresh, findWidgetFile, isWidgetOrigin } = await import('./mini-app-widget-sources')

const NOW = Date.UTC(2026, 9, 19, 12)
const SCOPE = 'https://swap.example/'
const FILE = { v: 1, widgets: [{ id: 'swap', name: 'Swap status', sizes: ['medium'], content: { value: { text: 'Start a swap' }, path: 'status' } }] }

function streamed(chunks: (string | Uint8Array)[], init: { status?: number, type?: string } = {}) {
  const cancel = vi.fn(async () => {})
  const encoded = chunks.map(chunk => typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk)
  const reader = { read: vi.fn(async () => encoded.length ? { done: false, value: encoded.shift()! } : { done: true, value: undefined }), cancel }
  return { status: init.status ?? 200, type: init.type ?? 'basic', body: { getReader: () => reader }, cancel }
}

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAUCAYAAAAAAAA='
const PNG_BYTES = Uint8Array.from(atob(PNG), c => c.charCodeAt(0))
const IMAGE_ACCEPT = 'image/png, image/jpeg, image/webp'
const PARAMS = { lang: 'en', network: 'mainnet' } as const
const REFRESH = { url: 'https://swap.example/w', every: 60 }
const STATE = JSON.stringify({ content: { value: { text: 'Done' } } })

const answered = (bytes = PNG_BYTES) => streamed([bytes], { type: 'cors' })
const untilAborted = (_url: string, init: RequestInit) => new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted'))))

let imageSize = { naturalWidth: 10, naturalHeight: 20 }
let imageEvent = 'load'
const loadedImages: FakeImage[] = []
class FakeImage {
  naturalWidth = 0
  naturalHeight = 0
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  sources: string[] = []
  get src() {
    return this.sources.at(-1) ?? ''
  }

  set src(value: string) {
    this.sources.push(value)
    loadedImages.push(this)
    if (!value || imageEvent === 'none')
      return
    Object.assign(this, imageSize)
    queueMicrotask(() => imageEvent === 'load' ? this.onload?.() : this.onerror?.())
  }
}
vi.stubGlobal('Image', FakeImage)

beforeEach(() => {
  fetchMock.mockReset()
  imageSize = { naturalWidth: 10, naturalHeight: 20 }
  imageEvent = 'load'
  loadedImages.length = 0
  vi.stubEnv('DEV', false)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  setLocalDevHostsEnabled(false)
})

describe('fetchWidgetFile', () => {
  it('fetches the file in the folder without cookies, cache, referrer or redirects, asking only for JSON, and parses it against that folder', async () => {
    fetchMock.mockResolvedValueOnce(streamed([JSON.stringify(FILE)]))
    const result = await fetchWidgetFile('https://name.github.io/my-app/', NOW)
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('https://name.github.io/my-app/nimiq-pay-widgets.json?nimiqPayWidgets=1', expect.objectContaining({
      headers: { Accept: 'application/json' },
      credentials: 'omit',
      redirect: 'manual',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    }))
    expect(result.ok && result.value.widgets[0]!.content.path).toBe('https://name.github.io/my-app/status')
  })

  it('reads the file\'s text as UTF-8', async () => {
    fetchMock.mockResolvedValueOnce(streamed([JSON.stringify({ ...FILE, name: 'Café Krone' })]))
    const result = await fetchWidgetFile(SCOPE, NOW)
    expect(result.ok && result.value.widgets[0]!.appName).toBe('Café Krone')
  })

  it('treats an HTML page as an invalid file, not a transient error', async () => {
    fetchMock.mockResolvedValueOnce(streamed(['<!doctype html><html></html>']))
    expect(await fetchWidgetFile(SCOPE, NOW)).toEqual({ ok: false, error: expect.stringContaining('not JSON'), transient: false, kind: 'refused' })
  })

  it('marks network errors (a missing CORS header among them), 5xx and 429 as transient and 404 as not', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect(await fetchWidgetFile(SCOPE, NOW)).toMatchObject({ ok: false, transient: true })
    fetchMock.mockResolvedValueOnce(streamed([], { status: 503 }))
    expect(await fetchWidgetFile(SCOPE, NOW)).toMatchObject({ ok: false, transient: true, status: 503 })
    fetchMock.mockResolvedValueOnce(streamed([], { status: 429 }))
    expect(await fetchWidgetFile(SCOPE, NOW)).toMatchObject({ ok: false, transient: true, status: 429 })
    fetchMock.mockResolvedValueOnce(streamed([], { status: 404 }))
    expect(await fetchWidgetFile(SCOPE, NOW)).toMatchObject({ ok: false, error: expect.stringContaining('not found'), transient: false, status: 404 })
  })

  it('names the likely causes of a network error', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect(await fetchWidgetFile(SCOPE, NOW)).toMatchObject({ ok: false, transient: true, error: expect.stringMatching(/offline.*Access-Control-Allow-Origin/) })
  })

  it('reads Retry-After on a 429', async () => {
    fetchMock.mockResolvedValueOnce({ ...streamed([], { status: 429 }), headers: new Headers({ 'Retry-After': '120' }) })
    expect(await fetchWidgetFile(SCOPE, NOW)).toMatchObject({ ok: false, transient: true, retryAfterMs: 120_000 })
  })

  it.each([
    ['an opaque redirect', { status: 0, type: 'opaqueredirect' }],
    ['a 302', { status: 302 }],
  ])('refuses %s for good, without following it', async (_, init) => {
    fetchMock.mockResolvedValue(streamed([], init))
    expect(await fetchWidgetFile(SCOPE, NOW)).toMatchObject({ ok: false, error: expect.stringContaining('must not redirect'), transient: false })
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('takes a file of exactly 32 KB', async () => {
    const json = JSON.stringify(FILE)
    fetchMock.mockResolvedValueOnce(streamed([json, ' '.repeat(32 * 1024 - json.length)]))
    expect((await fetchWidgetFile(SCOPE, NOW)).ok).toBe(true)
  })

  it('stops reading a file once it passes 32 KB and refuses it for good', async () => {
    const response = streamed([JSON.stringify(FILE), ' '.repeat(32 * 1024), ' '.repeat(32 * 1024)])
    fetchMock.mockResolvedValueOnce(response)
    expect(await fetchWidgetFile(SCOPE, NOW)).toMatchObject({ ok: false, error: expect.stringContaining('larger than 32768 bytes'), transient: false })
    expect(response.cancel).toHaveBeenCalled()
  })

  it('gives up after 15 s as a transient error', async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementationOnce(untilAborted)
    const pending = fetchWidgetFile(SCOPE, NOW)
    expect(fetchMock).toHaveBeenCalledOnce()
    const signal = fetchMock.mock.calls[0]![1].signal as AbortSignal
    await vi.advanceTimersByTimeAsync(14_999)
    expect(signal.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(signal.aborted).toBe(true)
    expect(await pending).toMatchObject({ ok: false, transient: true })
  })

  it('never requests an origin that cannot serve widgets', async () => {
    expect(await fetchWidgetFile('http://swap.example/', NOW)).toMatchObject({ ok: false, transient: false })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('fetchWidgetImage', () => {
  it('asks nothing with a signal already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const read = await fetchWidgetImage({ url: `${SCOPE}a.png`, sha256: 'a'.repeat(64) }, SCOPE, undefined, controller.signal)
    expect(read).toMatchObject({ ok: false, transient: true })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  const IMAGE = { url: `${SCOPE}hero.png`, sha256: sha256HexOfBytes(PNG_BYTES) }

  it('fetches it without cookies, cache, referrer or redirects, asking only for an image', async () => {
    fetchMock.mockResolvedValue(answered())
    expect(await fetchWidgetImage(IMAGE, SCOPE)).toMatchObject({ ok: true, value: expect.stringMatching(/^data:image\/png;base64,iVBOR/) })
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(IMAGE.url, expect.objectContaining({ headers: { Accept: IMAGE_ACCEPT }, credentials: 'omit', cache: 'no-store', redirect: 'manual', referrerPolicy: 'no-referrer' }))
  })

  it.each([
    ['1024 × 1024', 1024, 1024, true],
    ['8000 × 8000', 8000, 8000, false],
    ['10 × 1025', 10, 1025, false],
  ])('takes a decoded size of %s only within 1024 px', async (_, naturalWidth, naturalHeight, ok) => {
    fetchMock.mockImplementation(async () => answered())
    imageSize = { naturalWidth, naturalHeight }
    expect(await fetchWidgetImage(IMAGE, SCOPE)).toMatchObject(ok ? { ok } : { ok, transient: false, error: expect.stringContaining('at most 1024') })
  })

  it('refuses an image the web view cannot load, for good', async () => {
    fetchMock.mockResolvedValue(answered())
    imageEvent = 'error'
    expect(await fetchWidgetImage(IMAGE, SCOPE)).toMatchObject({ ok: false, transient: false })
  })

  it('gives up on an image the web view does not answer for after a minute, and stops its load', async () => {
    vi.useFakeTimers()
    fetchMock.mockResolvedValue(answered())
    imageEvent = 'none'
    const pending = fetchWidgetImage(IMAGE, SCOPE)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(await pending).toMatchObject({ ok: false, transient: true, error: expect.stringContaining('took too long') })
    expect(loadedImages.at(-1)!.src).toBe('')
  })

  it('stops reading the size when the download is cancelled, and stops its load', async () => {
    fetchMock.mockResolvedValue(answered())
    imageEvent = 'none'
    const controller = new AbortController()
    const pending = fetchWidgetImage(IMAGE, SCOPE, undefined, controller.signal)
    await vi.waitFor(() => expect(loadedImages).toHaveLength(1))
    controller.abort()
    expect(await pending).toMatchObject({ ok: false, transient: true })
    expect(loadedImages.at(-1)!.src).toBe('')
  })

  it('reads no size once the download was cancelled during the transfer', async () => {
    const controller = new AbortController()
    fetchMock.mockImplementation(async () => {
      controller.abort()
      return answered()
    })
    expect(await fetchWidgetImage(IMAGE, SCOPE, undefined, controller.signal)).toMatchObject({ ok: false, transient: true })
    expect(loadedImages).toHaveLength(0)
  })

  it('checks it against its hash', async () => {
    fetchMock.mockResolvedValue(answered())
    expect(await fetchWidgetImage({ ...IMAGE, sha256: 'a'.repeat(64) }, SCOPE)).toMatchObject({ ok: false, transient: false, error: expect.stringContaining('hash') })
  })

  it('takes one of exactly 1 MB and refuses one byte over for good', async () => {
    const full = new Uint8Array(1024 * 1024)
    full.set(PNG_BYTES)
    fetchMock.mockResolvedValueOnce(answered(full))
    expect((await fetchWidgetImage({ ...IMAGE, sha256: sha256HexOfBytes(full) }, SCOPE)).ok).toBe(true)
    const over = new Uint8Array(1024 * 1024 + 1)
    over.set(PNG_BYTES)
    fetchMock.mockResolvedValueOnce(answered(over))
    expect(await fetchWidgetImage({ ...IMAGE, sha256: sha256HexOfBytes(over) }, SCOPE)).toMatchObject({ ok: false, transient: false, error: expect.stringContaining('larger than 1048576 bytes') })
  })

  it('stops reading past 1 MB', async () => {
    const response = streamed(Array.from({ length: 3 }, () => 'x'.repeat(400 * 1024)))
    fetchMock.mockResolvedValue(response)
    expect(await fetchWidgetImage(IMAGE, SCOPE)).toMatchObject({ ok: false, transient: false })
    expect(response.cancel).toHaveBeenCalled()
  })

  it('has 60 s', async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementation(untilAborted)
    const pending = fetchWidgetImage(IMAGE, SCOPE)
    expect(fetchMock).toHaveBeenCalledOnce()
    const signal = fetchMock.mock.calls[0]![1].signal as AbortSignal
    await vi.advanceTimersByTimeAsync(59_999)
    expect(signal.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await pending).toMatchObject({ ok: false, transient: true })
  })

  it('stops when told to', async () => {
    fetchMock.mockImplementation(untilAborted)
    const request = new AbortController()
    const result = fetchWidgetImage(IMAGE, SCOPE, undefined, request.signal)
    expect(fetchMock).toHaveBeenCalledOnce()
    request.abort()
    expect((fetchMock.mock.calls[0]![1].signal as AbortSignal).aborted).toBe(true)
    expect(await result).toMatchObject({ ok: false, transient: true })
  })

  it.each([
    ['an opaque redirect', { status: 0, type: 'opaqueredirect' }],
    ['a 302', { status: 302 }],
  ])('refuses %s for good, without following it', async (_, init) => {
    fetchMock.mockResolvedValue(streamed([], init))
    expect(await fetchWidgetImage(IMAGE, SCOPE)).toMatchObject({ ok: false, error: expect.stringContaining('must not redirect'), transient: false })
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('says when trying again later might help, and how much later', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect(await fetchWidgetImage(IMAGE, SCOPE)).toMatchObject({ ok: false, transient: true })
    fetchMock.mockResolvedValueOnce({ ...streamed([], { status: 503 }), headers: new Headers({ 'Retry-After': '120' }) })
    expect(await fetchWidgetImage(IMAGE, SCOPE)).toMatchObject({ ok: false, transient: true, status: 503, retryAfterMs: 120_000 })
  })

  it('refuses an image on another site without contacting it', async () => {
    const result = await fetchWidgetImage({ ...IMAGE, url: 'https://cdn.example/hero.png' }, SCOPE)
    expect(result.ok).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('an image that asks for the token', () => {
  const IMAGE = { url: `${SCOPE}mine.png`, sha256: sha256HexOfBytes(PNG_BYTES), sendToken: true as const }

  it('is fetched with the token as a bearer header', async () => {
    fetchMock.mockResolvedValue(answered())
    expect(await fetchWidgetImage(IMAGE, SCOPE, 'opaque-token')).toMatchObject({ ok: true, value: expect.stringMatching(/^data:image\/png;base64,iVBOR/) })
    expect(fetchMock).toHaveBeenCalledWith(IMAGE.url, expect.objectContaining({ headers: { Accept: IMAGE_ACCEPT, Authorization: 'Bearer opaque-token' }, credentials: 'omit', cache: 'no-store', redirect: 'manual', referrerPolicy: 'no-referrer' }))
  })

  it('lets go of a refusal\'s body, which would keep downloading past the limit and the deadline', async () => {
    fetchMock.mockResolvedValue(streamed([], { status: 401 }))
    await fetchWidgetImage(IMAGE, SCOPE, 'opaque-token')
    expect((fetchMock.mock.calls[0]![1].signal as AbortSignal).aborted).toBe(true)
  })

  it('makes no request without a token', async () => {
    expect((await fetchWidgetImage(IMAGE, SCOPE)).ok).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('never leaves the site with it', async () => {
    expect((await fetchWidgetImage({ ...IMAGE, url: 'https://cdn.example/mine.png' }, SCOPE, 'opaque-token')).ok).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('is the only kind that gets it', async () => {
    fetchMock.mockResolvedValue(answered())
    await fetchWidgetImage({ url: IMAGE.url, sha256: IMAGE.sha256 }, SCOPE, 'opaque-token')
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock.mock.calls[0]![1].headers).toEqual({ Accept: IMAGE_ACCEPT })
  })
})

describe('what a refresh tells the store', () => {
  it('sends a token as a bearer header, and no such header without one', async () => {
    fetchMock.mockResolvedValue(streamed([STATE]))
    await fetchWidgetRefresh(REFRESH, PARAMS, SCOPE, NOW, { token: 'opaque-token' })
    expect(fetchMock.mock.calls[0]![1].headers).toEqual({ Authorization: 'Bearer opaque-token' })
    fetchMock.mockResolvedValue(streamed([STATE]))
    await fetchWidgetRefresh(REFRESH, PARAMS, SCOPE, NOW)
    expect(fetchMock.mock.calls[1]![1].headers).toEqual({})
  })

  it('sends Nimiq-Pay-Addresses only when there are any', async () => {
    fetchMock.mockResolvedValue(streamed([STATE]))
    await fetchWidgetRefresh(REFRESH, PARAMS, SCOPE, NOW, { accounts: ['NQ07 AAAA', '0xabc'] })
    expect(fetchMock.mock.calls[0]![1].headers).toEqual({ 'Nimiq-Pay-Addresses': 'NQ07 AAAA, 0xabc' })
    expect(fetchMock.mock.calls[0]![0]).not.toContain('AAAA')
    fetchMock.mockResolvedValue(streamed([STATE]))
    await fetchWidgetRefresh(REFRESH, PARAMS, SCOPE, NOW, { accounts: [] })
    expect(fetchMock.mock.calls[1]![1].headers).toEqual({})
  })

  it.each([[401], [403], [410], [429], [503]])('reports status %i', async (status) => {
    fetchMock.mockResolvedValue({ ...streamed([]), status, headers: new Headers() })
    expect(await fetchWidgetRefresh(REFRESH, PARAMS, SCOPE, NOW)).toMatchObject({ ok: false, status })
  })

  it('reads Retry-After in seconds or as a date, ignoring anything else', async () => {
    const answer = async (value: string) => {
      fetchMock.mockResolvedValue({ ...streamed([]), status: 429, headers: new Headers({ 'Retry-After': value }) })
      return await fetchWidgetRefresh(REFRESH, PARAMS, SCOPE, NOW) as { retryAfterMs?: number }
    }
    expect((await answer('120')).retryAfterMs).toBe(120_000)
    expect((await answer(new Date(NOW + 60_000).toUTCString())).retryAfterMs).toBe(60_000)
    expect((await answer('soon')).retryAfterMs).toBeUndefined()
    expect((await answer(new Date(NOW - 60_000).toUTCString())).retryAfterMs).toBeUndefined()
  })
})

describe('findWidgetFile', () => {
  const file = (body: unknown) => streamed([JSON.stringify(body)])
  const notFound = () => streamed([], { status: 404 })

  it('finds a subfolder Mini App\'s file from a deep page', async () => {
    fetchMock.mockResolvedValueOnce(notFound())
    fetchMock.mockResolvedValueOnce(notFound())
    fetchMock.mockResolvedValueOnce(file(FILE))
    const result = await findWidgetFile('https://name.github.io/my-app/orders/12?tab=open#top', NOW)
    expect(fetchMock.mock.calls.map(c => c[0])).toEqual([
      'https://name.github.io/my-app/orders/12/nimiq-pay-widgets.json?nimiqPayWidgets=1',
      'https://name.github.io/my-app/orders/nimiq-pay-widgets.json?nimiqPayWidgets=1',
      'https://name.github.io/my-app/nimiq-pay-widgets.json?nimiqPayWidgets=1',
    ])
    expect(result.ok && result.value.scope).toBe('https://name.github.io/my-app/')
  })

  it('skips an app route answered with the app\'s HTML and finds the file at the root', async () => {
    fetchMock.mockResolvedValueOnce(streamed(['<!doctype html><html></html>']))
    fetchMock.mockResolvedValueOnce(file(FILE))
    const result = await findWidgetFile('https://swap.example/swap', NOW)
    expect(result.ok && result.value.scope).toBe('https://swap.example/')
  })

  it.each([
    ['a file over 32 KB', () => streamed(['x'.repeat(33 * 1024)])],
    ['a redirect', () => streamed([], { status: 0, type: 'opaqueredirect' })],
    ['an invalid file', () => file({ v: 2, widgets: [] })],
    ['a 403', () => streamed([], { status: 403 })],
  ])('moves up a folder past %s', async (_, nearest) => {
    fetchMock.mockResolvedValueOnce(nearest())
    fetchMock.mockResolvedValueOnce(file(FILE))
    const found = await findWidgetFile(`${SCOPE}app/`, NOW)
    expect(found.ok && found.value.scope).toBe(SCOPE)
  })

  it('takes an empty nearest file as valid and stops looking in parent folders', async () => {
    fetchMock.mockResolvedValueOnce(file({ v: 1, widgets: [] }))
    fetchMock.mockResolvedValueOnce(file(FILE))
    const result = await findWidgetFile('https://name.github.io/my-app/', NOW)
    expect(result).toEqual({ ok: true, value: { scope: 'https://name.github.io/my-app/', file: { widgets: [] } } })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a network error, which a missing CORS header also is', () => fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))],
    ['a 503', () => fetchMock.mockResolvedValueOnce(streamed([], { status: 503 }))],
    ['a 429', () => fetchMock.mockResolvedValueOnce(streamed([], { status: 429 }))],
  ])('stops at %s instead of taking a parent folder\'s file', async (_, nearest) => {
    nearest()
    fetchMock.mockResolvedValueOnce(file(FILE))
    expect(await findWidgetFile('https://name.github.io/my-app/', NOW)).toMatchObject({ ok: false, transient: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('stops at a timeout too', async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementationOnce(untilAborted)
    fetchMock.mockResolvedValueOnce(file(FILE))
    const pending = findWidgetFile('https://name.github.io/my-app/', NOW)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(await pending).toMatchObject({ ok: false, transient: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('asks no parent folder once told to stop, as widgets can be turned off during a search', async () => {
    let goOn = true
    fetchMock.mockImplementationOnce(async () => {
      goOn = false
      return notFound()
    })
    fetchMock.mockResolvedValueOnce(file(FILE))
    expect(await findWidgetFile('https://name.github.io/my-app/', NOW, () => goOn)).toMatchObject({ ok: false, transient: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('names a folder with a $ in it as it is', async () => {
    fetchMock.mockImplementation(async () => notFound())
    expect(await fetchWidgetFile('https://name.github.io/a$&b$\'/', NOW)).toMatchObject({ error: 'https://name.github.io/a$&b$\'/nimiq-pay-widgets.json not found' })
  })

  it('names every folder it looked in when none has a file', async () => {
    fetchMock.mockImplementation(async () => notFound())
    const result = await findWidgetFile('https://name.github.io/my-app/', NOW)
    expect(result).toEqual({ ok: false, error: 'no valid nimiq-pay-widgets.json in https://name.github.io/my-app/ (https://name.github.io/my-app/nimiq-pay-widgets.json not found), https://name.github.io/ (https://name.github.io/nimiq-pay-widgets.json not found)', transient: false, kind: 'refused' })
  })

  it('names why a folder\'s file was refused, and marks the search as having found one', async () => {
    fetchMock.mockResolvedValueOnce(file({ v: 1, widgets: [{ id: 'swap', name: 'Swap', sizes: [42], content: { value: { text: 'x' } } }] }))
    fetchMock.mockResolvedValueOnce(notFound())
    const result = await findWidgetFile('https://name.github.io/my-app/', NOW)
    expect(result).toMatchObject({ ok: false, transient: false, kind: 'invalid', error: expect.stringMatching(/^no valid nimiq-pay-widgets\.json in https:\/\/name\.github\.io\/my-app\/ \(.+sizes\[0\].+\), https:\/\/name\.github\.io\/ \(.+ not found\)$/) })
  })

  it.each([
    ['an app\'s HTML', () => streamed(['<!doctype html><html></html>'])],
    ['a file over 32 KB', () => streamed(['x'.repeat(33 * 1024)])],
    ['a redirect', () => streamed([], { status: 0, type: 'opaqueredirect' })],
  ])('finds no file, rather than a refused one, in %s', async (_, nearest) => {
    fetchMock.mockResolvedValueOnce(nearest())
    fetchMock.mockResolvedValueOnce(notFound())
    expect(await findWidgetFile('https://name.github.io/my-app/', NOW)).toMatchObject({ ok: false, kind: 'refused' })
  })

  it('says so when the URL has no candidates', async () => {
    expect(await findWidgetFile('ftp://swap.example/', NOW)).toEqual({ ok: false, error: 'ftp://swap.example/ cannot serve widgets', transient: false, kind: 'refused' })
  })
})

describe('fetchWidgetRefresh', () => {
  it('uses the WebView fetch without cookies or redirects and parses against the widget\'s folder', async () => {
    fetchMock.mockResolvedValueOnce(streamed([JSON.stringify({ content: { value: { text: 'Done' }, path: 'status' } })]))
    const result = await fetchWidgetRefresh({ url: 'https://swap.example/api/widget/swap?id=X', every: 60 }, { lang: 'de', network: 'mainnet' }, SCOPE, NOW)
    expect(fetchMock).toHaveBeenCalledWith('https://swap.example/api/widget/swap?id=X&lang=de&network=mainnet&nimiqPayWidgets=1', expect.objectContaining({
      credentials: 'omit',
      redirect: 'manual',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    }))
    expect(result.ok && result.value?.content).toMatchObject({ value: { text: 'Done' }, path: 'https://swap.example/status' })
  })

  it('keeps the query byte for byte, drops the fragment and starts one when there is none', async () => {
    fetchMock.mockResolvedValue(streamed([STATE]))
    await fetchWidgetRefresh({ url: 'https://swap.example/w?a=~b&flag#frag', every: 60 }, PARAMS, SCOPE, NOW)
    expect(fetchMock.mock.calls[0]![0]).toBe('https://swap.example/w?a=~b&flag&lang=en&network=mainnet&nimiqPayWidgets=1')
    fetchMock.mockResolvedValue(streamed([STATE]))
    await fetchWidgetRefresh({ url: 'https://swap.example/w#frag', every: 60 }, PARAMS, SCOPE, NOW)
    expect(fetchMock.mock.calls[1]![0]).toBe('https://swap.example/w?lang=en&network=mainnet&nimiqPayWidgets=1')
    for (const [i, url] of ['https://swap.example/w?', 'https://swap.example/w?#frag'].entries()) {
      fetchMock.mockResolvedValue(streamed([STATE]))
      await fetchWidgetRefresh({ url, every: 60 }, PARAMS, SCOPE, NOW)
      expect(fetchMock.mock.calls[2 + i]![0]).toBe('https://swap.example/w?lang=en&network=mainnet&nimiqPayWidgets=1')
    }
  })

  it('drops the Mini App\'s own lang, network and nimiqPayWidgets so the server reads Nimiq Pay\'s', async () => {
    fetchMock.mockResolvedValue(streamed([STATE]))
    await fetchWidgetRefresh({ url: 'https://swap.example/w?a=~b&lang=fr&%6Eetwork=testnet&nimiqPayWidgets=9&langx=1&flag&network', every: 60 }, { lang: 'de', network: 'mainnet' }, SCOPE, NOW)
    expect(fetchMock.mock.calls[0]![0]).toBe('https://swap.example/w?a=~b&langx=1&flag&lang=de&network=mainnet&nimiqPayWidgets=1')
  })

  it('accepts null as "back to the resting state"', async () => {
    fetchMock.mockResolvedValueOnce(streamed(['null']))
    expect(await fetchWidgetRefresh(REFRESH, PARAMS, SCOPE, NOW)).toEqual({ ok: true, value: null })
  })

  it('reads a missing body as empty, never whole', async () => {
    const arrayBuffer = vi.fn(async () => new TextEncoder().encode('null').buffer)
    fetchMock.mockResolvedValueOnce({ status: 200, type: 'basic', body: null, arrayBuffer })
    expect(await fetchWidgetRefresh(REFRESH, PARAMS, SCOPE, NOW)).toMatchObject({ ok: false, error: expect.stringContaining('not JSON'), transient: false })
    expect(arrayBuffer).not.toHaveBeenCalled()
  })

  it('reports an invalid answer as not transient', async () => {
    fetchMock.mockResolvedValueOnce(streamed([JSON.stringify({ content: {} })]))
    expect(await fetchWidgetRefresh(REFRESH, PARAMS, SCOPE, NOW)).toMatchObject({ ok: false, transient: false })
    fetchMock.mockResolvedValueOnce(streamed(['<html>']))
    expect(await fetchWidgetRefresh(REFRESH, PARAMS, SCOPE, NOW)).toMatchObject({ ok: false, error: expect.stringContaining('not JSON'), transient: false })
  })

  it('stops reading and fails once the streamed body passes 8 KB', async () => {
    const response = streamed(['x'.repeat(5000), 'x'.repeat(5000), 'x'.repeat(5000)])
    fetchMock.mockResolvedValueOnce(response)
    expect(await fetchWidgetRefresh(REFRESH, PARAMS, SCOPE, NOW)).toMatchObject({ ok: false, error: expect.stringContaining('larger than'), transient: false })
    expect(response.cancel).toHaveBeenCalled()
  })

  it('refuses a redirect', async () => {
    fetchMock.mockResolvedValueOnce({ status: 0, type: 'opaqueredirect', body: null })
    expect(await fetchWidgetRefresh(REFRESH, PARAMS, SCOPE, NOW)).toMatchObject({ ok: false, error: expect.stringContaining('must not redirect'), transient: false })
    fetchMock.mockResolvedValueOnce(streamed([], { status: 302 }))
    expect(await fetchWidgetRefresh(REFRESH, PARAMS, SCOPE, NOW)).toMatchObject({ ok: false, transient: false })
  })

  it('treats a thrown fetch (network, CORS) as transient and classifies statuses', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect(await fetchWidgetRefresh(REFRESH, PARAMS, SCOPE, NOW)).toMatchObject({ ok: false, transient: true })
    fetchMock.mockResolvedValueOnce(streamed([], { status: 503 }))
    expect(await fetchWidgetRefresh(REFRESH, PARAMS, SCOPE, NOW)).toMatchObject({ ok: false, transient: true })
    fetchMock.mockResolvedValueOnce(streamed([], { status: 404 }))
    expect(await fetchWidgetRefresh(REFRESH, PARAMS, SCOPE, NOW)).toMatchObject({ ok: false, transient: false })
  })

  it.each([
    ['unreachable', 'offline', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['unreachable', 'a 503', async () => streamed([], { status: 503 })],
    ['refused', 'a 404', async () => streamed([], { status: 404 })],
    ['refused', 'a redirect', async () => ({ status: 0, type: 'opaqueredirect', body: null })],
    ['refused', 'an answer over 8 KB', async () => streamed(['x'.repeat(9000)])],
    ['refused', 'HTML', async () => streamed(['<html>'])],
    ['invalid', 'a state it refuses', async () => streamed([JSON.stringify({ content: {} })])],
  ])('says the failure is %s for %s', async (kind, _, answer) => {
    fetchMock.mockImplementationOnce(answer)
    expect(await fetchWidgetRefresh(REFRESH, PARAMS, SCOPE, NOW)).toMatchObject({ ok: false, kind })
  })

  it('says an answer from off its origin is refused', async () => {
    expect(await fetchWidgetRefresh({ url: 'https://evil.example/w', every: 60 }, PARAMS, SCOPE, NOW)).toMatchObject({ ok: false, kind: 'refused' })
  })

  it('aborts the request exactly at 15 s and reports a transient error', async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementationOnce(untilAborted)
    const pending = fetchWidgetRefresh(REFRESH, PARAMS, SCOPE, NOW)
    const signal = fetchMock.mock.calls[0]![1].signal as AbortSignal
    await vi.advanceTimersByTimeAsync(14_999)
    expect(signal.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(signal.aborted).toBe(true)
    expect(await pending).toMatchObject({ ok: false, transient: true })
  })

  it('refuses a refresh URL off the widget\'s origin, with userinfo, or on an origin that cannot serve widgets', async () => {
    for (const url of ['https://evil.example/w', 'https://user:pw@swap.example/w', 'http://swap.example/w']) {
      expect(await fetchWidgetRefresh({ url, every: 60 }, PARAMS, SCOPE, NOW)).toMatchObject({ ok: false, transient: false })
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses a blob: URL that has the right origin', async () => {
    expect(await fetchWidgetRefresh({ url: 'blob:https://swap.example/1234', every: 60 }, PARAMS, SCOPE, NOW)).toMatchObject({ ok: false, transient: false })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('lets the origin rule alone refuse a local host and a plain http scope', async () => {
    expect(await fetchWidgetRefresh({ url: 'https://swap.local/w', every: 60 }, PARAMS, 'https://swap.local/', NOW)).toMatchObject({ ok: false, error: expect.stringContaining('cannot answer'), transient: false })
    expect(await fetchWidgetRefresh({ url: 'http://swap.example/w', every: 60 }, PARAMS, 'http://swap.example/', NOW)).toMatchObject({ ok: false, error: expect.stringContaining('cannot answer'), transient: false })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses a malformed scope instead of throwing', async () => {
    expect(await fetchWidgetRefresh(REFRESH, PARAMS, 'not a url', NOW)).toMatchObject({ ok: false, transient: false })
    expect(await fetchWidgetFile('not a url', NOW)).toMatchObject({ ok: false, transient: false })
  })
})

describe('isWidgetOrigin', () => {
  it.each<[string, boolean, boolean, boolean]>([
    ['https://swap.example', false, false, true],
    ['http://192.168.1.20:5174', true, false, true],
    ['http://192.168.1.20:5174', false, false, false],
    ['http://192.168.1.20:5174', false, true, true],
    ['http://localhost:5174', false, true, true],
    ['http://my-mac.local:5174', false, true, true],
    ['http://swap.example', true, true, false],
    ['https://nas.lan', true, true, false],
    ['https://8.8.8.8', true, true, false],
    ['https://Swap.Example', true, true, false],
    ['null', true, true, false],
  ])('takes %s, in a development build %s and with "Allow local Mini Apps" %s, as %s', (origin, dev, setting, allowed) => {
    vi.stubEnv('DEV', dev)
    setLocalDevHostsEnabled(setting)
    expect(isWidgetOrigin(origin)).toBe(allowed)
  })
})

describe('a local Mini App over http, with "Allow local Mini Apps" on', () => {
  const LOCAL = 'http://192.168.1.20:5174/'

  beforeEach(() => {
    setLocalDevHostsEnabled(true)
  })

  it('serves its widget file, keeping its http URLs', async () => {
    const file = { v: 1, widgets: [{ id: 'lab', name: 'Lab', sizes: ['medium'], images: { hero: { url: 'hero.png', sha256: 'b'.repeat(64) } }, refresh: { url: 'w', every: 60 }, content: { value: { text: 'Ready' }, path: 'status' } }] }
    fetchMock.mockResolvedValueOnce(streamed([JSON.stringify(file)]))
    const result = await fetchWidgetFile(LOCAL, NOW)
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${LOCAL}nimiq-pay-widgets.json?nimiqPayWidgets=1`, expect.anything())
    expect(result.ok && result.value.widgets[0]).toMatchObject({ content: { path: `${LOCAL}status` }, images: { hero: { url: `${LOCAL}hero.png` } }, refresh: { url: `${LOCAL}w` } })
  })

  it('answers refreshes over http, keeping the http URLs of the answer', async () => {
    fetchMock.mockResolvedValueOnce(streamed([JSON.stringify({ content: { value: { text: 'Done' }, path: 'status' }, refresh: { url: 'w', every: 60 } })]))
    expect(await fetchWidgetRefresh({ url: `${LOCAL}w`, every: 60 }, PARAMS, LOCAL, NOW)).toMatchObject({ ok: true, value: { content: { path: `${LOCAL}status` }, refresh: { url: `${LOCAL}w` } } })
    expect(fetchMock.mock.calls[0]![0]).toBe(`${LOCAL}w?lang=en&network=mainnet&nimiqPayWidgets=1`)
  })

  it('is asked nothing once the setting is off', async () => {
    setLocalDevHostsEnabled(false)
    expect(await fetchWidgetFile(LOCAL, NOW)).toMatchObject({ ok: false, transient: false, error: expect.stringContaining('cannot serve widgets') })
    expect((await fetchWidgetRefresh({ url: `${LOCAL}w`, every: 60 }, PARAMS, LOCAL, NOW)).ok).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('the transport', () => {
  it('stays the web view\'s fetch when CapacitorHttp has replaced fetch with its own', async () => {
    const webFetch = vi.fn(async () => streamed([JSON.stringify(FILE)]))
    Object.assign(globalThis, { CapacitorWebFetch: webFetch })
    try {
      expect((await fetchWidgetFile(SCOPE, NOW)).ok).toBe(true)
      expect(webFetch).toHaveBeenCalledOnce()
      expect(fetchMock).not.toHaveBeenCalled()
    }
    finally {
      delete (globalThis as { CapacitorWebFetch?: unknown }).CapacitorWebFetch
    }
  })
})

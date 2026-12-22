import type { ParseResult, WidgetFile, WidgetImage, WidgetRefresh, WidgetState } from '@/lib/mini-app-widgets'
import type { NetworkMode } from '@/lib/network'
import { isAllowedLocalDevUrl } from '@/lib/local-dev-hosts'
import { readWidgetImage } from '@/lib/mini-app-widget-images'
import { isPublicHttpsHost, parseWidgetFile, parseWidgetState, WIDGET_FILE_NAME, WIDGET_FORMAT, WIDGET_LIMITS, widgetFileUrl, widgetScopeCandidates } from '@/lib/mini-app-widgets'

/** `invalid`: the answer was JSON the parser refused. `refused`: any other answer that is not one, from a 404 to a redirect. */
export type FetchOutcome<T> = { ok: true, value: T } | { ok: false, error: string, transient: boolean, kind: 'unreachable' | 'invalid' | 'refused', status?: number, retryAfterMs?: number }

const DEADLINE_MS = 15_000
// The widget format this Nimiq Pay reads, on every file and refresh request: a Mini App serves a later format only to a Nimiq Pay that reads it.
const FORMAT = { nimiqPayWidgets: String(WIDGET_FORMAT) }
// 1 MB takes that long at about 140 kbit/s.
const IMAGE_DEADLINE_MS = 60_000

function transientError(error: string): FetchOutcome<never> {
  return { ok: false, error, transient: true, kind: 'unreachable' }
}

function definiteError(error: string, kind: 'invalid' | 'refused' = 'refused'): FetchOutcome<never> {
  return { ok: false, error, transient: false, kind }
}

function statusError(url: string, status: number, retryAfterMs?: number): FetchOutcome<never> {
  const transient = status >= 500 || status === 429
  return { ok: false, error: `${url} ${status === 404 ? 'not found' : `answered ${status}`}`, transient, kind: transient ? 'unreachable' : 'refused', status, retryAfterMs }
}

function retryAfterMs(value: string | null, now: number): number | undefined {
  if (!value)
    return undefined
  const ms = /^\d+$/.test(value.trim()) ? Number(value) * 1000 : Date.parse(value) - now
  return ms > 0 ? ms : undefined
}

function identityHeaders({ token, accounts }: { token?: string, accounts?: string[] }): Record<string, string> {
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(accounts?.length ? { 'Nimiq-Pay-Addresses': accounts.join(', ') } : {}),
  }
}

function queryKey(part: string): string {
  const key = part.split('=')[0]!.replace(/\+/g, ' ')
  try {
    return decodeURIComponent(key)
  }
  catch {
    return key
  }
}

// Not URLSearchParams, which would re-encode the Mini App's own parameters: the guide keeps them as written.
function withOurQuery(url: URL, ours: Record<string, string>): string {
  url.hash = ''
  const [path, rawQuery] = url.href.split(/\?(.*)/s)
  const kept = url.href.includes('?') ? rawQuery!.split('&').filter(part => !Object.hasOwn(ours, queryKey(part))) : []
  const query = kept.join('&')
  return `${path}?${query ? `${query}&` : ''}${Object.entries(ours).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')}`
}

/** Public https sites, and the local hosts the launcher opens, over http too, in a development build or while "Allow local Mini Apps" is on. */
export function isWidgetOrigin(origin: string): boolean {
  let url: URL
  try {
    url = new URL(origin)
  }
  catch {
    return false
  }
  return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === origin && (isPublicHttpsHost(url) || isAllowedLocalDevUrl(url))
}

export async function fetchWidgetFile(scope: string, now = Date.now()): Promise<FetchOutcome<WidgetFile>> {
  let origin: string
  try {
    origin = new URL(scope).origin
  }
  catch {
    return definiteError(`${scope} is not a URL`)
  }
  if (!isWidgetOrigin(origin))
    return definiteError(`${origin} cannot serve widgets`)
  const file = widgetFileUrl(scope)
  const href = withOurQuery(new URL(file), FORMAT)
  const result = await fetchJson(href, { Accept: 'application/json' }, WIDGET_LIMITS.fileBytes, now, json => parseWidgetFile(json, { origin, base: scope, now }))
  // A Mini App reads these: they name its file, not the query Nimiq Pay added.
  return result.ok ? result : { ...result, error: result.error.replace(href, () => file) }
}

/** A URL a widget of this folder may be served from, for a request carrying nothing of the user's beyond what its caller adds. */
function onWidgetOrigin(url: string, scope: string): { origin: string, target: URL } | undefined {
  try {
    const origin = new URL(scope).origin
    const target = new URL(url)
    const web = target.protocol === 'https:' || target.protocol === 'http:'
    return web && target.origin === origin && isWidgetOrigin(origin) && !target.username && !target.password ? { origin, target } : undefined
  }
  catch {
    return undefined
  }
}

export async function fetchWidgetImage(image: WidgetImage, scope: string, token?: string, signal?: AbortSignal): Promise<FetchOutcome<string>> {
  if (!onWidgetOrigin(image.url, scope))
    return definiteError(`${image.url} cannot serve this widget's images`)
  if (image.sendToken && !token)
    return definiteError(`${image.url} needs the widget's token`)
  const headers = { Accept: 'image/png, image/jpeg, image/webp', ...identityHeaders({ token: image.sendToken ? token : undefined }) }
  const answer = await fetchCapped(image.url, headers, WIDGET_LIMITS.imageBytes, IMAGE_DEADLINE_MS, Date.now(), signal)
  if (!answer.ok)
    return answer
  const read = readWidgetImage(answer.value, image.sha256)
  if (!read.ok)
    return definiteError(`${image.url}: ${read.error}`)
  if (signal?.aborted)
    return transientError(`${image.url} was cancelled`)
  // The size the web view reports, which a crafted JPEG can make differ from the one in its header; an unattached Image reads it without decoding the pixels.
  return new Promise((resolve) => {
    const img = new Image()
    let timer: ReturnType<typeof setTimeout> | undefined
    function onAbort() {
      finish(transientError(`${image.url} was cancelled`))
    }
    function finish(outcome: FetchOutcome<string>) {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      img.onload = img.onerror = null
      // A hostile image would go on loading after the answer.
      img.src = ''
      resolve(outcome)
    }
    timer = setTimeout(() => finish(transientError(`${image.url} took too long to load`)), IMAGE_DEADLINE_MS)
    signal?.addEventListener('abort', onAbort)
    img.onerror = () => finish(definiteError(`${image.url}: the image cannot be loaded`))
    img.onload = () => {
      const { naturalWidth: width, naturalHeight: height } = img
      finish(width > WIDGET_LIMITS.imagePixels || height > WIDGET_LIMITS.imagePixels
        ? definiteError(`${image.url}: the image is ${width} × ${height}, at most ${WIDGET_LIMITS.imagePixels} × ${WIDGET_LIMITS.imagePixels} is allowed`)
        : { ok: true, value: read.value })
    }
    img.src = read.value
  })
}

/** Only a definite miss moves up a folder: after a network error the search stops, so a parent folder's file is never taken for this Mini App's. */
export async function findWidgetFile(url: string, now = Date.now(), mayGoOn = () => true): Promise<FetchOutcome<{ scope: string, file: WidgetFile }>> {
  const scopes = widgetScopeCandidates(url)
  if (!scopes.length)
    return definiteError(`${url} cannot serve widgets`)
  const misses: string[] = []
  let invalid = false
  for (const scope of scopes) {
    // Widgets can be turned off or blocked during a search, and then no further folder is asked.
    if (!mayGoOn())
      return transientError(`the search for ${url}'s ${WIDGET_FILE_NAME} was stopped`)
    const result = await fetchWidgetFile(scope, now)
    if (result.ok)
      return { ok: true, value: { scope, file: result.value } }
    if (result.transient)
      return result
    misses.push(`${scope} (${result.error})`)
    invalid ||= result.kind === 'invalid'
  }
  return definiteError(`no valid ${WIDGET_FILE_NAME} in ${misses.join(', ')}`, invalid ? 'invalid' : 'refused')
}

export async function fetchWidgetRefresh(
  refresh: WidgetRefresh,
  params: { lang: string, network: NetworkMode },
  scope: string,
  now = Date.now(),
  identity: { token?: string, accounts?: string[] } = {},
): Promise<FetchOutcome<WidgetState | null>> {
  const place = onWidgetOrigin(refresh.url, scope)
  if (!place)
    return definiteError(`${refresh.url} cannot answer refreshes for ${scope}`)
  const { origin, target } = place
  const href = withOurQuery(target, { lang: params.lang, network: params.network, ...FORMAT })
  return fetchJson(href, identityHeaders(identity), WIDGET_LIMITS.stateBytes, now, json => parseWidgetState(json, { origin, base: scope, now }))
}

async function fetchJson<T>(href: string, headers: Record<string, string>, maxBytes: number, now: number, parse: (json: unknown) => ParseResult<T>): Promise<FetchOutcome<T>> {
  const answer = await fetchCapped(href, headers, maxBytes, DEADLINE_MS, now)
  if (!answer.ok)
    return answer
  let json: unknown
  try {
    json = JSON.parse(new TextDecoder().decode(answer.value))
  }
  catch {
    return definiteError(`${href} is not JSON`)
  }
  const parsed = parse(json)
  return parsed.ok ? parsed : definiteError(parsed.error, 'invalid')
}

/** For every widget request. CapacitorHttp would read a body whole before any limit, share the web views' cookies and, in debug builds, log the headers. */
async function fetchCapped(href: string, headers: Record<string, string>, maxBytes: number, deadlineMs: number, now: number, signal?: AbortSignal): Promise<FetchOutcome<Uint8Array>> {
  if (signal?.aborted)
    return transientError(`${href} was stopped`)
  const controller = new AbortController()
  const stop = () => controller.abort()
  signal?.addEventListener('abort', stop, { once: true })
  const timer = setTimeout(stop, deadlineMs)
  // Enabling CapacitorHttp replaces fetch with the native client, and keeps the web view's here.
  const webFetch = (globalThis as { CapacitorWebFetch?: typeof fetch }).CapacitorWebFetch ?? fetch
  try {
    let response: Response
    try {
      response = await webFetch(href, { credentials: 'omit', redirect: 'manual', cache: 'no-store', referrerPolicy: 'no-referrer', headers, signal: controller.signal })
    }
    catch {
      return transientError(`could not reach ${href}: offline, timed out, or its answer has no Access-Control-Allow-Origin`)
    }
    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400))
      return definiteError(`${href} must not redirect`)
    if (response.status !== 200)
      return statusError(href, response.status, retryAfterMs(response.headers?.get('retry-after') ?? null, now))
    try {
      const read = await readCapped(response, maxBytes)
      return read ? { ok: true, value: read } : definiteError(`${href} is larger than ${maxBytes} bytes`)
    }
    catch {
      return transientError(`could not read ${href}`)
    }
  }
  finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
    // A refusal's body would go on downloading, past the limit and the deadline.
    controller.abort()
  }
}

async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array | undefined> {
  if (!response.body)
    return new Uint8Array()
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done)
      break
    total += value.length
    if (total > maxBytes) {
      await reader.cancel().catch(() => {})
      return undefined
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}

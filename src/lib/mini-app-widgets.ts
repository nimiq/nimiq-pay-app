/** Untrusted input: Nimiq Pay draws widget files and states itself, so every field is parsed here first. Format: docs/MINI-APP-WIDGETS.md. */

import type { Shape } from '@/lib/my-apps-grid'
import type { WidgetRefusal } from '@/stores/mini-app-widgets'
import { ValidationUtils } from '@nimiq/utils/validation-utils'
import { i18n } from '@/i18n/i18n-setup'

export const WIDGET_FILE_NAME = 'nimiq-pay-widgets.json'
// Mirrored in web3-provider/src/provider.ts.
export const WIDGET_FORMAT = 1

/** Columns × rows in My Apps' grid. */
export const WIDGET_SHAPES = ['2x1', '3x1', '4x1', '2x2', '3x2', '4x2', '2x3', '4x3', '2x4', '4x4'] as const
export type WidgetShape = (typeof WIDGET_SHAPES)[number]
/** The sizes widget files named before My Apps. */
export type LegacySize = 'icon' | 'small' | 'medium' | 'large'
/** The shape each Home size became in My Apps. */
export const SHAPES_OF_SIZES = { small: '2x2', medium: '4x1', large: '4x2' } as const satisfies Record<Exclude<LegacySize, 'icon'>, WidgetShape>
export const WIDGET_PERMISSIONS = ['addresses'] as const
export type WidgetPermission = (typeof WIDGET_PERMISSIONS)[number]

const TONES = ['neutral', 'positive', 'attention', 'negative'] as const
export type WidgetTone = (typeof TONES)[number]

export const WIDGET_LIMITS = {
  widgetsPerFile: 6,
  widgetsInMyApps: 10,
  widgetsPerMiniApp: 6,
  label: 24,
  valueText: 28,
  info: 40,
  rowLabel: 20,
  appName: 24,
  name: 32,
  description: 120,
  rows: 3,
  chartPoints: 48,
  triggersPerState: 8,
  nextDepth: 3,
  chainLookups: 10,
  chainLookupsPerMiniApp: 8,
  stateBytes: 8 * 1024,
  fileBytes: 32 * 1024,
  refreshMinS: 60,
  refreshMaxS: 24 * 60 * 60,
  refreshJitterS: 30,
  tokenLength: 2048,
  images: 8,
  stateImages: 4,
  imageBytes: 1024 * 1024,
  imagePixels: 1024,
  refreshBudgets: [
    { windowMs: 60 * 60_000, max: 30 },
    { windowMs: 3 * 60 * 60_000, max: 60 },
    { windowMs: 24 * 60 * 60_000, max: 180 },
  ],
  imageBudgets: [
    { windowMs: 60 * 60_000, max: 60 },
    { windowMs: 24 * 60 * 60_000, max: 120 },
  ],
  horizonMs: 30 * 24 * 60 * 60 * 1000,
} as const

export type WidgetValue = { text: string } | { amount: string, currency: string }

export interface WidgetRow {
  label: string
  value: WidgetValue
  path?: string
}

export interface WidgetChart { kind: 'line' | 'bars', points: number[] }

/** An image's key, or, in a state, the image itself. */
export type WidgetBackground = { image: string | WidgetImage } | { chart: WidgetChart }

export type WidgetCountdown = { label: string, until: number } | { label: string, untilNimiqHeight: number }

export interface WidgetImage {
  url: string
  /** Lower-case hex, of the image's bytes. */
  sha256: string
  /** Fetched with the token of the widget that names it, and never without one. */
  sendToken?: true
}

export interface WidgetContent {
  label?: string
  value: WidgetValue
  info?: string
  tone: WidgetTone
  progress?: number
  countdown?: WidgetCountdown
  rows: WidgetRow[]
  chart?: WidgetChart
  background?: WidgetBackground
  /** Absolute URL on the Mini App's origin. */
  path?: string
}

export type WidgetTrigger
  = | { at: number }
    | { nimiqHeight: number }
    | { nimiqTx: string, status: 'confirmed' | 'failed' }
    /** `minValue` in luna. */
    | { nimiqPayment: { to: string, minValue: number, since: number } }
    | { polygonTx: string, status: 'confirmed' | 'failed' }

export interface WidgetRefresh {
  /** Absolute URL on the Mini App's origin. */
  url: string
  /** Seconds between refreshes. */
  every: number
}

export interface WidgetTransition {
  on: WidgetTrigger
  /** null returns the widget to its resting state. */
  state: WidgetState | null
}

export interface WidgetState {
  content: WidgetContent
  expiresAt?: number
  next: WidgetTransition[]
  refresh?: WidgetRefresh
}

/** What a preview shows instead of the resting state. A duration, as a time written in a file would go stale. */
export interface WidgetDemo extends Omit<WidgetContent, 'countdown'> {
  countdown?: { label: string, in: number }
}

export interface WidgetDefinition {
  id: string
  name: string
  description?: string
  /** Non-empty; the first is the default shape. */
  sizes: WidgetShape[]
  content: WidgetContent
  demo?: WidgetDemo
  images?: Record<string, WidgetImage>
  /** What the widget asks to send with its refreshes. Only what the user granted goes out. */
  permissions?: WidgetPermission[]
  refresh?: WidgetRefresh
  translations: Record<string, { name?: string, description?: string, content?: WidgetContent, demo?: WidgetDemo }>
  /** The file's top-level `name`: the Mini App's, not the widget's. */
  appName?: string
}

export interface WidgetFile {
  widgets: WidgetDefinition[]
  /** Widgets left out for having no shape this Nimiq Pay knows: one in My Apps stays as last read. */
  later?: string[]
}

export type ParseResult<T> = { ok: true, value: T } | { ok: false, error: string }

/** What a widget call's rejection says in `type`, besides the bridge's own types. Mirrored in web3-provider/src/window.d.ts. */
export type WidgetErrorType = 'WIDGETS_DISABLED' | 'WIDGETS_UNAVAILABLE_HERE' | 'NO_WIDGET_FILE' | 'WIDGET_FILE_UNREACHABLE' | 'INVALID_WIDGET_FILE' | 'WIDGETS_BLOCKED' | 'NO_SUCH_WIDGET' | 'MY_APPS_FULL' | 'MINI_APP_LIMIT' | 'INVALID_STATE' | 'INVALID_TOKEN'

export interface ParseContext {
  /** Lower-case, as `URL.origin` gives it; URLs may not leave it. */
  origin: string
  /** The widget's scope. */
  base: string
  now: number
}

const L = WIDGET_LIMITS
const AMOUNT_RE = /^\d{1,18}(?:\.\d{1,18})?$/
const CURRENCY_RE = /^[A-Z0-9]{2,8}$/
const HASH_RE = /^[0-9a-f]{64}$/
const EVM_HASH_RE = /^0x[0-9a-f]{64}$/
export const WIDGET_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/
const LANGUAGE_RE = /^[a-z]{2}$/
const CONTROLS_RE = /[\p{Cc}\p{Cs}\u2028\u2029\u200E\u200F\u061C\u202A-\u202E\u2066-\u2069]/gu
const BLANK_RE = /^[\s\u2800\p{Default_Ignorable_Code_Point}]*$/u
const MARK_RE = /\p{M}/u
const MAX_GRAPHEME_CODE_POINTS = 12
const MAX_GRAPHEME_MARKS = 6
const LOCAL_NAME_SUFFIXES = ['.local', '.localhost', '.internal', '.home.arpa', '.lan']
const MAX_CHART_VALUE = 1e15
const IP_HOST_RE = /^(?:\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:.]+\])$/i
const TX_STATUSES = ['confirmed', 'failed'] as const
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

class InvalidField extends Error {}

function fail(path: string, message: string): never {
  throw new InvalidField(`${path}: ${message}`)
}

function isRecord(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
}

function record(raw: unknown, path: string): Record<string, unknown> {
  if (!isRecord(raw))
    fail(path, 'expected an object')
  return raw
}

function list(raw: unknown, path: string): unknown[] {
  if (!Array.isArray(raw))
    fail(path, 'expected a list')
  return raw
}

// Whole graphemes only: cutting inside one could leave a joiner that fuses with the next, so text stops at the first oversized grapheme.
function text(raw: unknown, max: number, path: string): string {
  if (typeof raw !== 'string')
    fail(path, 'expected a string')
  const cleaned = raw.normalize('NFC').replace(CONTROLS_RE, '').trim()
  let result = ''
  let count = 0
  for (const { segment } of graphemes.segment(cleaned)) {
    const codePoints = Array.from(segment)
    if (count >= max || codePoints.length > MAX_GRAPHEME_CODE_POINTS || codePoints.filter(char => MARK_RE.test(char)).length > MAX_GRAPHEME_MARKS)
      break
    result += segment
    count++
  }
  result = result.trim()
  if (BLANK_RE.test(result))
    fail(path, 'must not be empty')
  return result
}

function oneOf<T extends string>(raw: unknown, options: readonly T[], path: string): T {
  if (typeof raw !== 'string' || !(options as readonly string[]).includes(raw))
    fail(path, `expected one of ${options.join(', ')}`)
  return raw as T
}

// A value this version does not know may be one a later Nimiq Pay added, so it is left out; a value of the wrong type is still refused.
function known<T extends string>(raw: unknown, options: readonly T[], path: string): T | undefined {
  if (typeof raw !== 'string')
    fail(path, `expected one of ${options.join(', ')}`)
  return (options as readonly string[]).includes(raw) ? raw as T : undefined
}

function time(raw: unknown, ctx: ParseContext, path: string): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw))
    fail(path, 'expected a timestamp in milliseconds')
  if (Math.abs(raw - ctx.now) > L.horizonMs)
    fail(path, 'must be within 30 days from now')
  return Math.round(raw)
}

function height(raw: unknown, path: string): number {
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw <= 0)
    fail(path, 'expected a positive block height')
  return raw
}

function luna(raw: unknown, path: string): number {
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw <= 0)
    fail(path, 'expected a whole number of luna, such as 100000 for 1 NIM')
  return raw
}

function amount(raw: unknown, path: string): string {
  if (typeof raw !== 'string' || !AMOUNT_RE.test(raw))
    fail(path, 'expected a decimal string such as "0.05"')
  return raw
}

/** Names a widget across files: its folder and its id there. */
export function widgetKey(scope: string, widgetId: string): string {
  return `${scope}#${widgetId}`
}

export function shapeSize(shape: WidgetShape): Shape {
  const [w, h] = shape.split('x').map(Number)
  return { w: w!, h: h! }
}

export function shapeOf({ w, h }: Shape): WidgetShape | undefined {
  return WIDGET_SHAPES.find(shape => shape === `${w}x${h}`)
}

export function shapeLabel({ w, h }: Shape): string {
  return w === 1 && h === 1 ? i18n.t('Icon') : i18n.t('{w} × {h}', { w, h }) /* A tile's shape in My Apps, {w} columns wide and {h} rows high, e.g. "2 × 1" */
}

export function refusalText(refusal: WidgetRefusal): string {
  return {
    disabled: i18n.t('Widgets are paused for now.'),
    cannot_serve: i18n.t('Widgets of this Mini App are not available'),
    blocked: i18n.t('Widgets of this Mini App are not available'),
    unreadable: i18n.t('My Apps widgets cannot be changed right now. Please try again later.'),
    my_apps_full: i18n.t('My Apps holds at most {count} widgets', { count: WIDGET_LIMITS.widgetsInMyApps }),
    mini_app_limit: i18n.t('A Mini App can have at most {count} widgets in My Apps', { count: WIDGET_LIMITS.widgetsPerMiniApp }),
  }[refusal]
}

export function normalizeNimiqAddress(raw: string): string | undefined {
  const compact = raw.replace(/\s+/g, '').toUpperCase()
  return ValidationUtils.isValidAddress(compact) ? compact.match(/.{4}/g)!.join(' ') : undefined
}

function nimiqAddress(raw: unknown, path: string): string {
  const address = typeof raw === 'string' ? normalizeNimiqAddress(raw) : undefined
  if (!address)
    fail(path, 'expected a Nimiq address')
  return address
}

function hex(raw: unknown, pattern: RegExp, what: string, path: string): string {
  const value = typeof raw === 'string' ? raw.toLowerCase() : ''
  if (!pattern.test(value))
    fail(path, `expected ${what}`)
  return value
}

/** An https site on a public name: no IP address, and no name only a local network resolves. */
export function isPublicHttpsHost(url: URL): boolean {
  const host = url.hostname
  return url.protocol === 'https:'
    && host.includes('.')
    && !host.endsWith('.')
    && !IP_HOST_RE.test(host)
    && !LOCAL_NAME_SUFFIXES.some(suffix => host.endsWith(suffix))
}

export function widgetFileUrl(scope: string): string {
  return `${scope}${WIDGET_FILE_NAME}`
}

/** The opened path counts as a folder, so a Mini App at `/my-app` is found and a route such as `/swap` costs one miss. */
export function widgetScopeCandidates(url: string): string[] {
  let parsed: URL
  try {
    parsed = new URL(url)
  }
  catch {
    return []
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
    return []
  const segments = parsed.pathname.split('/').filter(Boolean)
  const folders = segments.map((_, i) => `${parsed.origin}/${segments.slice(0, segments.length - i).join('/')}/`)
  return [...folders.slice(0, 3), `${parsed.origin}/`]
}

// The origin, not the scope, is the boundary; the scheme is checked too, as blob: URLs carry their inner origin.
function resolveOnOrigin(raw: string, ctx: ParseContext): string | undefined {
  let url: URL
  try {
    url = new URL(raw, ctx.base)
  }
  catch {
    return undefined
  }
  const web = url.protocol === 'https:' || url.protocol === 'http:'
  return web && !url.username && !url.password && url.origin === ctx.origin ? url.href : undefined
}

function sameOrigin(raw: unknown, ctx: ParseContext, path: string): string {
  if (typeof raw !== 'string')
    fail(path, 'expected a path')
  return resolveOnOrigin(raw, ctx) ?? fail(path, `must stay on ${ctx.origin}, without credentials`)
}

// A link that leaves the origin is dropped, the rest of the content stays usable.
function linkOnOrigin(raw: unknown, ctx: ParseContext, path: string): string | undefined {
  if (typeof raw !== 'string')
    fail(path, 'expected a path')
  return resolveOnOrigin(raw, ctx)
}

function atMostOne(r: Record<string, unknown>, keys: readonly string[], path: string) {
  if (keys.filter(key => r[key] !== undefined).length > 1)
    fail(path, `expected only one of ${keys.join(', ')}`)
}

function value(raw: unknown, path: string): WidgetValue {
  const r = record(raw, path)
  atMostOne(r, ['text', 'amount'], path)
  if ('amount' in r) {
    if (typeof r.currency !== 'string' || !CURRENCY_RE.test(r.currency))
      fail(`${path}.currency`, 'expected a currency code such as "NIM" or "EUR"')
    return { amount: amount(r.amount, `${path}.amount`), currency: r.currency }
  }
  return { text: text(r.text, L.valueText, `${path}.text`) }
}

function chart(raw: unknown, path: string): WidgetChart | undefined {
  const r = record(raw, path)
  const kind = known(r.kind, ['line', 'bars'] as const, `${path}.kind`)
  if (!kind)
    return undefined
  const points = list(r.points, `${path}.points`)
  if (points.length < 2 || points.length > L.chartPoints || !points.every(p => typeof p === 'number' && Number.isFinite(p) && Math.abs(p) <= MAX_CHART_VALUE))
    fail(`${path}.points`, `expected 2 to ${L.chartPoints} numbers, each at most 1e15`)
  return { kind, points: points as number[] }
}

function background(raw: unknown, ctx: ParseContext, path: string, inState: boolean): WidgetBackground | undefined {
  const r = record(raw, path)
  atMostOne(r, ['image', 'chart'], path)
  if (r.chart !== undefined) {
    const drawn = chart(r.chart, `${path}.chart`)
    return drawn ? { chart: drawn } : undefined
  }
  if (r.image === undefined)
    return undefined
  if (inState && isRecord(r.image))
    return { image: imageSource(r.image, ctx, `${path}.image`) }
  if (typeof r.image !== 'string' || !WIDGET_ID_RE.test(r.image))
    fail(path, 'expected an image\'s key or a chart')
  return { image: r.image }
}

function images(raw: unknown, ctx: ParseContext, path: string): Record<string, WidgetImage> {
  const entries = Object.entries(record(raw, path))
  if (entries.length > L.images)
    fail(path, `expected at most ${L.images} images`)
  return Object.fromEntries(entries.map(([key, entry]) => {
    if (!WIDGET_ID_RE.test(key))
      fail(path, `"${key}" cannot be an image's key`)
    return [key, imageSource(entry, ctx, `${path}.${key}`)]
  }))
}

function imageSource(raw: unknown, ctx: ParseContext, path: string): WidgetImage {
  const r = record(raw, path)
  const url = sameOrigin(r.url, ctx, `${path}.url`)
  const result: WidgetImage = { url, sha256: hex(r.sha256, HASH_RE, 'a SHA-256 in hex', `${path}.sha256`) }
  if (r.sendToken !== undefined && typeof r.sendToken !== 'boolean')
    fail(`${path}.sendToken`, 'expected true or false (the token itself is set with setToken)')
  if (r.sendToken)
    result.sendToken = true
  return result
}

function content(raw: unknown, ctx: ParseContext, path: string, inState = false): WidgetContent {
  const r = record(raw, path)
  const result: WidgetContent = {
    value: value(r.value, `${path}.value`),
    tone: r.tone === undefined ? 'neutral' : known(r.tone, TONES, `${path}.tone`) ?? 'neutral',
    rows: [],
  }
  if (r.label !== undefined)
    result.label = text(r.label, L.label, `${path}.label`)
  if (r.info !== undefined)
    result.info = text(r.info, L.info, `${path}.info`)
  if (r.progress !== undefined) {
    if (typeof r.progress !== 'number' || !Number.isFinite(r.progress))
      fail(`${path}.progress`, 'expected a number from 0 to 1')
    result.progress = Math.min(1, Math.max(0, r.progress))
  }
  if (r.countdown !== undefined) {
    const countdown = record(r.countdown, `${path}.countdown`)
    atMostOne(countdown, ['until', 'untilNimiqHeight'], `${path}.countdown`)
    const label = text(countdown.label, L.label, `${path}.countdown.label`)
    // A time written in a file goes past the 30-day window, and the file is refused from then on.
    if (countdown.untilNimiqHeight === undefined && !inState)
      fail(`${path}.countdown.until`, 'a widget file counts down to untilNimiqHeight; put a fixed time in a state')
    result.countdown = countdown.untilNimiqHeight !== undefined
      ? { label, untilNimiqHeight: height(countdown.untilNimiqHeight, `${path}.countdown.untilNimiqHeight`) }
      : { label, until: time(countdown.until, ctx, `${path}.countdown.until`) }
  }
  if (r.rows !== undefined) {
    const rows = list(r.rows, `${path}.rows`)
    if (rows.length > L.rows)
      fail(`${path}.rows`, `at most ${L.rows} rows`)
    result.rows = rows.map((raw, i) => {
      const rowPath = `${path}.rows[${i}]`
      const row = record(raw, rowPath)
      const link = row.path !== undefined ? linkOnOrigin(row.path, ctx, `${rowPath}.path`) : undefined
      return {
        label: text(row.label, L.rowLabel, `${rowPath}.label`),
        value: value(row.value, `${rowPath}.value`),
        ...(link ? { path: link } : {}),
      }
    })
  }
  const drawn = r.chart === undefined ? undefined : chart(r.chart, `${path}.chart`)
  if (drawn)
    result.chart = drawn
  const behind = r.background === undefined ? undefined : background(r.background, ctx, `${path}.background`, inState)
  if (behind)
    result.background = behind
  const link = r.path !== undefined ? linkOnOrigin(r.path, ctx, `${path}.path`) : undefined
  if (link)
    result.path = link
  return result
}

function demo(raw: unknown, ctx: ParseContext, path: string): WidgetDemo {
  const { countdown, ...rest } = record(raw, path)
  const result = content(rest, ctx, path) as WidgetDemo
  if (countdown === undefined)
    return result
  const c = record(countdown, `${path}.countdown`)
  if (c.until !== undefined || c.untilNimiqHeight !== undefined)
    fail(`${path}.countdown`, 'a demo counts down from "in", in seconds, not to a fixed time')
  if (typeof c.in !== 'number' || !Number.isFinite(c.in) || c.in <= 0 || c.in * 1000 > L.horizonMs)
    fail(`${path}.countdown.in`, 'expected a number of seconds, at most 30 days')
  result.countdown = { label: text(c.label, L.label, `${path}.countdown.label`), in: c.in }
  return result
}

function refresh(raw: unknown, ctx: ParseContext, path: string): WidgetRefresh {
  const r = record(raw, path)
  const url = sameOrigin(r.url, ctx, `${path}.url`)
  if (typeof r.every !== 'number' || !Number.isFinite(r.every))
    fail(`${path}.every`, 'expected a number of seconds')
  return { url, every: Math.min(L.refreshMaxS, Math.max(L.refreshMinS, Math.round(r.every))) }
}

function trigger(raw: unknown, ctx: ParseContext, path: string): WidgetTrigger {
  const r = record(raw, path)
  atMostOne(r, ['at', 'nimiqHeight', 'nimiqTx', 'nimiqPayment', 'polygonTx'], path)
  if (r.at !== undefined)
    return { at: time(r.at, ctx, `${path}.at`) }
  if (r.nimiqHeight !== undefined)
    return { nimiqHeight: height(r.nimiqHeight, `${path}.nimiqHeight`) }
  if (r.nimiqTx !== undefined)
    return { nimiqTx: hex(r.nimiqTx, HASH_RE, 'a Nimiq transaction hash', `${path}.nimiqTx`), status: oneOf(r.status, TX_STATUSES, `${path}.status`) }
  if (r.polygonTx !== undefined)
    return { polygonTx: hex(r.polygonTx, EVM_HASH_RE, 'a Polygon transaction hash', `${path}.polygonTx`), status: oneOf(r.status, TX_STATUSES, `${path}.status`) }
  if (r.nimiqPayment !== undefined) {
    const payment = record(r.nimiqPayment, `${path}.nimiqPayment`)
    return {
      nimiqPayment: {
        to: nimiqAddress(payment.to, `${path}.nimiqPayment.to`),
        minValue: luna(payment.minValue, `${path}.nimiqPayment.minValue`),
        since: time(payment.since, ctx, `${path}.nimiqPayment.since`),
      },
    }
  }
  fail(path, 'expected one of at, nimiqHeight, nimiqTx, nimiqPayment, polygonTx')
}

function state(raw: unknown, ctx: ParseContext, path: string, depth: number): WidgetState {
  const r = record(raw, path)
  const result: WidgetState = { content: content(r.content, ctx, `${path}.content`, true), next: [] }
  if (r.expiresAt !== undefined)
    result.expiresAt = time(r.expiresAt, ctx, `${path}.expiresAt`)
  if (r.refresh !== undefined)
    result.refresh = refresh(r.refresh, ctx, `${path}.refresh`)
  if (r.next !== undefined) {
    const next = list(r.next, `${path}.next`)
    if (next.length > L.triggersPerState)
      fail(`${path}.next`, `at most ${L.triggersPerState} triggers`)
    if (next.length && depth >= L.nextDepth)
      fail(`${path}.next`, `at most ${L.nextDepth} levels`)
    result.next = next.map((raw, i) => {
      const itemPath = `${path}.next[${i}]`
      const item = record(raw, itemPath)
      return {
        on: trigger(item.on, ctx, `${itemPath}.on`),
        state: item.state === null ? null : state(item.state, ctx, `${itemPath}.state`, depth + 1),
      }
    })
  }
  return result
}

function attempt<T>(run: () => T): ParseResult<T> {
  try {
    return { ok: true, value: run() }
  }
  catch (error) {
    if (error instanceof InvalidField)
      return { ok: false, error: error.message }
    throw error
  }
}

export function parseWidgetState(raw: unknown, ctx: ParseContext): ParseResult<WidgetState | null> {
  if (raw === null)
    return { ok: true, value: null }
  return attempt(() => {
    let size: number
    try {
      size = new TextEncoder().encode(JSON.stringify(raw)).length
    }
    catch {
      fail('state', 'is not plain JSON')
    }
    if (size > L.stateBytes)
      fail('state', `is larger than ${L.stateBytes} bytes`)
    const parsed = state(raw, ctx, 'state', 0)
    if (new Set(imagesInState(parsed).map(image => image.sha256)).size > L.stateImages)
      fail('state', `at most ${L.stateImages} images`)
    return parsed
  })
}

/** The image a content's background names: one of `declared` by its key, or one a state carries itself. */
export function imageIn({ background }: WidgetContent | WidgetDemo, declared: WidgetDefinition['images'] = {}): WidgetImage | undefined {
  if (!background || !('image' in background))
    return undefined
  const { image } = background
  // Own keys only: "constructor" is a valid key, and every object has one.
  return typeof image === 'string' ? Object.entries(declared).find(([key]) => key === image)?.[1] : image
}

/** The images a state carries itself, its later states' included. */
export function imagesInState({ content, next }: WidgetState): WidgetImage[] {
  const own = imageIn(content)
  return [...(own ? [own] : []), ...next.flatMap(transition => transition.state ? imagesInState(transition.state) : [])]
}

/** An empty widget list is valid: a file that declares nothing withdraws every widget of its scope. */
export function parseWidgetFile(raw: unknown, ctx: ParseContext): ParseResult<WidgetFile> {
  return attempt(() => {
    const r = record(raw, 'file')
    if (r.v !== WIDGET_FORMAT)
      fail('file.v', `expected ${WIDGET_FORMAT}`)
    const widgets = list(r.widgets, 'file.widgets')
    if (widgets.length > L.widgetsPerFile)
      fail('file.widgets', `at most ${L.widgetsPerFile} widgets`)
    const appName = r.name === undefined ? undefined : text(r.name, L.appName, 'file.name')
    const ids = new Set<string>()
    const later: string[] = []
    const parsed: WidgetFile = {
      widgets: widgets.flatMap((raw, i) => {
        const path = `file.widgets[${i}]`
        const w = record(raw, path)
        if (typeof w.id !== 'string' || !WIDGET_ID_RE.test(w.id))
          fail(`${path}.id`, 'expected lower-case letters, digits and dashes, at most 32')
        if (ids.has(w.id))
          fail(`${path}.id`, 'is declared twice')
        ids.add(w.id)
        const listed = list(w.sizes, `${path}.sizes`)
        if (!listed.length)
          fail(`${path}.sizes`, 'expected at least one shape')
        const sizes = [...new Set(listed.map((s, j) => known(s, WIDGET_SHAPES, `${path}.sizes[${j}]`)))].filter(size => size !== undefined)
        // Only a later Nimiq Pay can draw it, and the rest of it may be written for that version too.
        if (!sizes.length) {
          later.push(w.id)
          return []
        }
        const definition: WidgetDefinition = {
          id: w.id,
          name: text(w.name, L.name, `${path}.name`),
          sizes,
          content: content(w.content, ctx, `${path}.content`),
          translations: {},
        }
        if (w.description !== undefined)
          definition.description = text(w.description, L.description, `${path}.description`)
        if (appName !== undefined)
          definition.appName = appName
        if (w.images !== undefined)
          definition.images = images(w.images, ctx, `${path}.images`)
        if (w.permissions !== undefined)
          definition.permissions = [...new Set(list(w.permissions, `${path}.permissions`))].filter((p): p is WidgetPermission => WIDGET_PERMISSIONS.includes(p as WidgetPermission))
        if (w.demo !== undefined)
          definition.demo = demo(w.demo, ctx, `${path}.demo`)
        if (w.refresh !== undefined)
          definition.refresh = refresh(w.refresh, ctx, `${path}.refresh`)
        if (w.translations !== undefined) {
          for (const [language, raw] of Object.entries(record(w.translations, `${path}.translations`))) {
            if (!LANGUAGE_RE.test(language))
              continue
            const entryPath = `${path}.translations.${language}`
            const entry = record(raw, entryPath)
            definition.translations[language] = {
              ...(entry.name !== undefined ? { name: text(entry.name, L.name, `${entryPath}.name`) } : {}),
              ...(entry.description !== undefined ? { description: text(entry.description, L.description, `${entryPath}.description`) } : {}),
              ...(entry.content !== undefined ? { content: content(entry.content, ctx, `${entryPath}.content`) } : {}),
              ...(entry.demo !== undefined ? { demo: demo(entry.demo, ctx, `${entryPath}.demo`) } : {}),
            }
          }
        }
        return [definition]
      }),
    }
    return later.length ? { ...parsed, later } : parsed
  })
}

export function localizeDefinition(def: WidgetDefinition, language: string): { name: string, description?: string, content: WidgetContent, demo?: WidgetDemo } {
  const translation = def.translations[language.slice(0, 2).toLowerCase()]
  return {
    name: translation?.name ?? def.name,
    description: translation?.description ?? def.description,
    content: translation?.content ?? def.content,
    demo: translation?.demo ?? def.demo,
  }
}

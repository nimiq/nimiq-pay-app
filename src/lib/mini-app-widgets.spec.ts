import { describe, expect, it, vi } from 'vitest'
import {
  isPublicHttpsHost,
  localizeDefinition,
  normalizeNimiqAddress,
  parseWidgetFile,
  parseWidgetState,
  shapeLabel,
  shapeOf,
  shapeSize,
  WIDGET_LIMITS,
  WIDGET_SHAPES,
  widgetScopeCandidates,
} from './mini-app-widgets'

vi.mock('@/i18n/i18n-setup', () => ({ i18n: { t: (message: string, params: Record<string, unknown> = {}) => Object.entries(params).reduce((text, [key, value]) => text.replace(`{${key}}`, String(value)), message) } }))

const NOW = Date.UTC(2026, 9, 19, 12)
const ctx = { origin: 'https://swap.example', base: 'https://swap.example/', now: NOW }
const ADDRESS = 'NQ07 0000 0000 0000 0000 0000 0000 0000 0000'
const content = { label: 'Swap', value: { text: 'Start a swap' }, info: 'Any coin' }

function file(widget: Record<string, unknown> = {}) {
  return { v: 1, widgets: [{ id: 'swap', name: 'Swap status', sizes: ['4x1', '2x2'], content, ...widget }] }
}

function state(extra: Record<string, unknown> = {}, contentExtra: Record<string, unknown> = {}) {
  return { content: { value: { text: 'x' }, ...contentExtra }, ...extra }
}

function expectError(result: { ok: boolean, error?: string }, fragment: string) {
  expect(result.ok).toBe(false)
  expect(result.ok ? '' : result.error).toContain(fragment)
}

describe('parseWidgetFile', () => {
  it('reads a minimal file and fills defaults', () => {
    expect(parseWidgetFile(file(), ctx)).toEqual({
      ok: true,
      value: {
        widgets: [{
          id: 'swap',
          name: 'Swap status',
          sizes: ['4x1', '2x2'],
          content: { label: 'Swap', value: { text: 'Start a swap' }, info: 'Any coin', tone: 'neutral', rows: [] },
          translations: {},
        }],
      },
    })
  })

  it('gives every widget the file\'s Mini App name, cleaned and capped', () => {
    const result = parseWidgetFile({ ...file(), name: ' Swap\u202ESpace and a name that runs on ' }, ctx)
    expect(result.ok && result.value.widgets[0]!.appName).toBe('SwapSpace and a name tha')
    expectError(parseWidgetFile({ ...file(), name: 42 }, ctx), 'file.name')
  })

  it('requires version 1', () => {
    expectError(parseWidgetFile({ ...file(), v: 2 }, ctx), 'file.v')
  })

  it('refuses more than 6 widgets and duplicate ids', () => {
    const widget = file().widgets[0]
    expectError(parseWidgetFile({ v: 1, widgets: Array.from({ length: 7 }, (_, i) => ({ ...widget, id: `w${i}` })) }, ctx), 'at most 6')
    expectError(parseWidgetFile({ v: 1, widgets: [widget, widget] }, ctx), 'declared twice')
  })

  it('accepts a file that declares no widgets', () => {
    expect(parseWidgetFile({ v: 1, widgets: [] }, ctx)).toEqual({ ok: true, value: { widgets: [] } })
  })

  it('refuses ids that are not lower-case slugs, and sizes that are not strings', () => {
    expectError(parseWidgetFile(file({ id: 'Swap Status' }), ctx), 'widgets[0].id')
    expectError(parseWidgetFile(file({ sizes: [42] }), ctx), 'widgets[0].sizes[0]')
  })

  it('keeps the shapes a file lists, the first as default', () => {
    const result = parseWidgetFile(file({ sizes: ['4x2', '2x1'] }), ctx)
    expect(result.ok && result.value.widgets[0]!.sizes).toEqual(['4x2', '2x1'])
  })

  it('drops the old size names like any unknown size', () => {
    const result = parseWidgetFile(file({ sizes: ['small', '2x2'] }), ctx)
    expect(result.ok && result.value.widgets[0]!.sizes).toEqual(['2x2'])
    expect(parseWidgetFile(file({ sizes: ['small'] }), ctx)).toEqual({ ok: true, value: { widgets: [], later: ['swap'] } })
  })

  it('refuses a size that is not a string', () => {
    expectError(parseWidgetFile(file({ sizes: ['2x2', 42] }), ctx), 'file.widgets[0].sizes[1]: expected one of 2x1, 3x1, 4x1')
  })

  it('asks for at least one shape', () => {
    expectError(parseWidgetFile(file({ sizes: [] }), ctx), 'file.widgets[0].sizes: expected at least one shape')
  })

  it('drops unknown fields', () => {
    const result = parseWidgetFile(file({ script: 'alert(1)', content: { ...content, html: '<b>x</b>' } }), ctx)
    expect(result.ok).toBe(true)
    expect(JSON.stringify(result)).not.toContain('alert')
    expect(JSON.stringify(result)).not.toContain('<b>')
  })

  it('reads translations and localizes by language', () => {
    const result = parseWidgetFile(file({ translations: { de: { name: 'Swap-Status', content: { value: { text: 'Swap starten' } } } } }), ctx)
    expect(result.ok).toBe(true)
    if (!result.ok)
      return
    const def = result.value.widgets[0]!
    expect(localizeDefinition(def, 'de-CH').name).toBe('Swap-Status')
    expect(localizeDefinition(def, 'de').content.value).toEqual({ text: 'Swap starten' })
    expect(localizeDefinition(def, 'fr').name).toBe('Swap status')
  })
})

describe('widget shapes', () => {
  it('labels a shape by its width and height, and 1 × 1 as the icon', () => {
    expect(shapeLabel({ w: 1, h: 1 })).toBe('Icon')
    expect(shapeLabel({ w: 4, h: 3 })).toBe('4 × 3')
  })

  it('turns a shape into its width and height and back, knowing only the shapes a widget can take', () => {
    expect(shapeSize('4x2')).toEqual({ w: 4, h: 2 })
    expect(WIDGET_SHAPES.map(shape => shapeOf(shapeSize(shape)))).toEqual(WIDGET_SHAPES)
    expect(shapeOf({ w: 1, h: 1 })).toBeUndefined()
    expect(shapeOf({ w: 3, h: 3 })).toBeUndefined()
  })
})

describe('what a later Nimiq Pay may add', () => {
  const parsed = (raw: unknown) => {
    const result = parseWidgetFile(raw, ctx)
    if (!result.ok)
      throw new Error(result.error)
    return result.value.widgets
  }
  const shown = (contentExtra: Record<string, unknown>) => {
    const result = parseWidgetState(state({}, contentExtra), ctx)
    if (!result.ok)
      throw new Error(result.error)
    return result.value!.content
  }

  it('lenient: drops unknown sizes', () => {
    expect(parsed(file({ sizes: ['4x1', 'huge'] }))[0]!.sizes).toEqual(['4x1'])
  })

  it('lenient: leaves out a widget with no known size', () => {
    const widget = file().widgets[0]
    const unknown = { ...widget, id: 'a', sizes: ['huge'], content: { value: { gauge: 0.5 } } }
    expect(parsed({ v: 1, widgets: [unknown, { ...widget, id: 'b', sizes: ['2x2'] }] }).map(w => w.id)).toEqual(['b'])
    expect(parseWidgetFile({ v: 1, widgets: [unknown, { ...widget, id: 'b', sizes: ['2x2'] }] }, ctx)).toMatchObject({ ok: true, value: { later: ['a'] } })
    expect(parseWidgetFile(file(), ctx)).not.toHaveProperty('value.later')
    expectError(parseWidgetFile({ v: 1, widgets: [unknown, { ...widget, id: 'a', sizes: ['2x2'] }] }, ctx), 'declared twice')
    expectError(parseWidgetFile(file({ sizes: [] }), ctx), 'file.widgets[0].sizes')
  })

  it('lenient: unknown tone is neutral', () => {
    expect(parsed(file({ content: { ...content, tone: 'violet' } }))[0]!.content.tone).toBe('neutral')
    expect(shown({ tone: 'violet' }).tone).toBe('neutral')
    expectError(parseWidgetState(state({}, { tone: 3 }), ctx), 'state.content.tone')
  })

  it('lenient: unknown chart kind means no chart', () => {
    const result = parseWidgetState(state({}, { chart: { kind: 'pie', points: [1, 2] } }), ctx)
    expect(result.ok).toBe(true)
    expect(result.ok && result.value!.content).not.toHaveProperty('chart')
    expect(shown({ chart: { kind: 'pie', slices: [{ share: 1 }] } })).not.toHaveProperty('chart')
    expectError(parseWidgetState(state({}, { chart: { kind: 'line', points: [1] } }), ctx), 'state.content.chart.points')
    expectError(parseWidgetState(state({}, { chart: { points: [1, 2] } }), ctx), 'state.content.chart.kind')
  })

  it('lenient: unknown background kind means no background', () => {
    const gradient = { gradient: ['#000', '#fff'] }
    expect(parsed(file({ content: { ...content, background: gradient } }))[0]!.content).not.toHaveProperty('background')
    expect(shown({ background: gradient })).not.toHaveProperty('background')
    expect(shown({ background: { chart: { kind: 'pie', points: [1, 2] } } })).not.toHaveProperty('background')
  })

  it('lenient: drops translation keys that are not two-letter codes', () => {
    const translations = { 'pt-BR': { name: 42 }, 'de': { name: 'Swap-Status' } }
    expect(parsed(file({ translations }))[0]!.translations).toEqual({ de: { name: 'Swap-Status' } })
  })

  it('still refuses v 2, an unknown trigger and an unknown value kind', () => {
    expectError(parseWidgetFile({ ...file(), v: 2 }, ctx), 'file.v')
    expectError(parseWidgetState(state({ next: [{ on: { ethereumTx: `0x${'a'.repeat(64)}`, status: 'confirmed' }, state: null }] }), ctx), 'state.next[0].on')
    expectError(parseWidgetState(state({}, { value: { gauge: 0.5 } }), ctx), 'state.content.value')
  })

  it('refuses a fixed countdown in file content', () => {
    const countdown = { label: 'Ends', until: NOW + 3600_000 }
    expectError(parseWidgetFile(file({ content: { ...content, countdown } }), ctx), 'file.widgets[0].content.countdown')
    expectError(parseWidgetFile(file({ translations: { de: { content: { ...content, countdown } } } }), ctx), 'file.widgets[0].translations.de.content.countdown')
    expect(parsed(file({ content: { ...content, countdown: { label: 'Ends', untilNimiqHeight: 5000 } } }))[0]!.content.countdown).toEqual({ label: 'Ends', untilNimiqHeight: 5000 })
    expect(shown({ countdown }).countdown).toEqual(countdown)
  })

  it('minValue is a number of luna', () => {
    const payment = (minValue: unknown) => parseWidgetState(state({ next: [{ on: { nimiqPayment: { to: ADDRESS, minValue, since: NOW } }, state: null }] }), ctx)
    const read = payment(1050000)
    expect(read.ok && read.value!.next[0]!.on).toEqual({ nimiqPayment: { to: ADDRESS, minValue: 1050000, since: NOW } })
    for (const minValue of ['10.5', 0, -1, 1.5, 2 ** 53])
      expectError(payment(minValue), 'state.next[0].on.nimiqPayment.minValue')
  })
})

describe('a widget\'s images and backgrounds', () => {
  const HASH = 'A'.repeat(64)
  const image = { url: 'art/hero.png', sha256: HASH }

  it('reads images on the origin, with their hashes in lower case', () => {
    const result = parseWidgetFile(file({ images: { hero: image } }), ctx)
    expect(result.ok && result.value.widgets[0]!.images).toEqual({ hero: { url: 'https://swap.example/art/hero.png', sha256: 'a'.repeat(64) } })
  })

  it.each([
    ['another site', { hero: { ...image, url: 'https://cdn.example/hero.png' } }, 'file.widgets[0].images.hero.url'],
    ['no hash', { hero: { url: 'hero.png' } }, 'file.widgets[0].images.hero.sha256'],
    ['a short hash', { hero: { ...image, sha256: 'abc' } }, 'file.widgets[0].images.hero.sha256'],
    ['a bad key', { 'Bad Key': image }, 'file.widgets[0].images'],
  ])('refuses %s', (_name, images, path) => {
    expectError(parseWidgetFile(file({ images }), ctx), path)
  })

  it('refuses more images than a widget may have', () => {
    const images = Object.fromEntries(Array.from({ length: WIDGET_LIMITS.images + 1 }, (_, i) => [`a${i}`, image]))
    expectError(parseWidgetFile(file({ images }), ctx), 'file.widgets[0].images')
  })

  it('reads a background of an image or a chart in content and states', () => {
    const withImage = parseWidgetState({ content: { value: { text: 'x' }, background: { image: 'hero' } } }, ctx)
    expect(withImage.ok && withImage.value?.content.background).toEqual({ image: 'hero' })
    const withChart = parseWidgetFile(file({ content: { value: { text: 'x' }, background: { chart: { kind: 'bars', points: [1, 2] } } } }), ctx)
    expect(withChart.ok && withChart.value.widgets[0]!.content.background).toEqual({ chart: { kind: 'bars', points: [1, 2] } })
  })

  it('reads an image a state carries itself, in later states too, on the origin', () => {
    const carried = { image: { ...image, sha256: 'B'.repeat(64) } }
    const read = parseWidgetState(state({ next: [{ on: { at: NOW }, state: state({}, { background: carried }) }] }, { background: carried }), ctx)
    const expected = { image: { url: new URL(image.url, ctx.base).href, sha256: 'b'.repeat(64) } }
    expect(read.ok && read.value!.content.background).toEqual(expected)
    expect(read.ok && read.value!.next[0]!.state!.content.background).toEqual(expected)
  })

  it('takes no image itself from a file, which has keys', () => {
    const carrying = { value: { text: 'x' }, background: { image } }
    for (const widget of [{ content: carrying }, { demo: carrying }, { translations: { de: { content: carrying } } }, { translations: { de: { demo: carrying } } }])
      expectError(parseWidgetFile(file(widget), ctx), 'expected an image\'s key or a chart')
  })

  it.each([
    ['on another site', { ...image, url: 'https://cdn.example/hero.png' }, 'url'],
    ['without a hash', { url: 'hero.png' }, 'sha256'],
  ])('refuses a state with an image %s', (_, carried, field) => {
    expectError(parseWidgetState(state({}, { background: { image: carried } }), ctx), `state.content.background.image.${field}`)
  })

  it('refuses a state tree with more than 4 different images', () => {
    const showing = (i: number) => state({}, { background: { image: { url: 'a.png', sha256: String(i).repeat(64) } } })
    const tree = (...later: number[]) => ({ ...showing(1), next: later.map(i => ({ on: { at: NOW }, state: showing(i) })) })
    expect(parseWidgetState(tree(1, 2, 2, 3, 4), ctx).ok).toBe(true)
    expectError(parseWidgetState(tree(2, 3, 4, 5), ctx), 'state: at most 4 images')
  })

  it('counts one image once, whatever its URLs', () => {
    const showing = (i: number) => state({}, { background: { image: { url: `a.png?${i}`, sha256: HASH } } })
    const tree = { ...showing(0), next: [1, 2, 3, 4].map(i => ({ on: { at: NOW }, state: showing(i) })) }
    expect(parseWidgetState(tree, ctx).ok).toBe(true)
  })

  it('reads sendToken on an image of a file and of a state', () => {
    const asked = { ...image, sendToken: true }
    const inFile = parseWidgetFile(file({ images: { hero: asked } }), ctx)
    expect(inFile.ok && inFile.value.widgets[0]!.images!.hero).toMatchObject({ sendToken: true })
    const inState = parseWidgetState(state({}, { background: { image: asked } }), ctx)
    expect(inState.ok && inState.value!.content.background).toMatchObject({ image: { sendToken: true } })
    const not = parseWidgetFile(file({ images: { hero: { ...image, sendToken: false } } }), ctx)
    expect(not.ok && not.value.widgets[0]!.images!.hero).not.toHaveProperty('sendToken')
  })

  it.each(['true', 1, 'a-token', null])('refuses sendToken %s, so a token is never written there', (sendToken) => {
    expectError(parseWidgetFile(file({ images: { hero: { ...image, sendToken } } }), ctx), 'file.widgets[0].images.hero.sendToken')
  })

  it('refuses a background that is both, or an image key that could not be declared', () => {
    expectError(parseWidgetFile(file({ content: { value: { text: 'x' }, background: { image: 'hero', chart: { kind: 'bars', points: [1, 2] } } } }), ctx), 'file.widgets[0].content.background')
    expectError(parseWidgetFile(file({ content: { value: { text: 'x' }, background: { image: 'Hero Image' } } }), ctx), 'file.widgets[0].content.background')
  })
})

describe('a widget\'s permissions', () => {
  it('reads the ones Nimiq Pay knows, once each, and drops the rest', () => {
    const result = parseWidgetFile(file({ permissions: ['addresses', 'microphone', 'addresses'] }), ctx)
    expect(result.ok && result.value.widgets[0]!.permissions).toEqual(['addresses'])
  })

  it('has none by default', () => {
    const result = parseWidgetFile(file(), ctx)
    expect(result.ok && result.value.widgets[0]!.permissions).toBeUndefined()
  })

  it('refuses a list of anything else', () => {
    expectError(parseWidgetFile(file({ permissions: 'addresses' }), ctx), 'file.widgets[0].permissions')
  })
})

describe('a widget\'s demo', () => {
  const demo = { label: 'Waiting for your deposit', value: { amount: '0.05', currency: 'ETH' }, tone: 'attention', countdown: { label: 'Deposit window', in: 1740 } }
  const parsed = (widget: Record<string, unknown>) => {
    const result = parseWidgetFile(file(widget), ctx)
    if (!result.ok)
      throw new Error(result.error)
    return result.value.widgets[0]!
  }

  it('is optional, and leaves the resting state alone', () => {
    expect(parsed({}).demo).toBeUndefined()
    const definition = parsed({ demo })
    expect(definition.content.value).toEqual({ text: 'Start a swap' })
    expect(definition.demo).toMatchObject({ label: 'Waiting for your deposit', tone: 'attention', countdown: { label: 'Deposit window', in: 1740 } })
  })

  it('refuses a countdown to a fixed time, which a file would leave stale', () => {
    expectError(parseWidgetFile(file({ demo: { ...demo, countdown: { label: 'x', until: NOW + 1000 } } }), ctx), 'file.widgets[0].demo.countdown')
    expectError(parseWidgetFile(file({ demo: { ...demo, countdown: { label: 'x', in: 60, untilNimiqHeight: 5 } } }), ctx), 'file.widgets[0].demo.countdown')
  })

  it.each([[0], [-1], ['60'], [Number.NaN], [30 * 24 * 3600 + 1]])('refuses a countdown of %s seconds', (seconds) => {
    expectError(parseWidgetFile(file({ demo: { ...demo, countdown: { label: 'x', in: seconds } } }), ctx), 'file.widgets[0].demo.countdown.in')
  })

  it('refuses the whole file when it breaks a rule of content', () => {
    expectError(parseWidgetFile(file({ demo: { label: 'No value' } }), ctx), 'file.widgets[0].demo.value')
  })

  it('takes the user\'s language, falling back to the top-level demo', () => {
    const translated = { ...demo, label: 'Warten auf Einzahlung' }
    const definition = parsed({ demo, translations: { de: { demo: translated }, fr: { name: 'Statut' } } })
    expect(localizeDefinition(definition, 'de').demo?.label).toBe('Warten auf Einzahlung')
    expect(localizeDefinition(definition, 'fr').demo?.label).toBe('Waiting for your deposit')
    expect(localizeDefinition(parsed({}), 'de').demo).toBeUndefined()
  })
})

describe('parseWidgetState', () => {
  it('accepts null as the resting state', () => {
    expect(parseWidgetState(null, ctx)).toEqual({ ok: true, value: null })
  })

  it('cuts texts by characters, emoji included', () => {
    const result = parseWidgetState(state({}, { label: '🚀'.repeat(30) }), ctx)
    expect(result.ok && [...result.value!.content.label!].length).toBe(WIDGET_LIMITS.label)
  })

  it('never splits an emoji made of several code points', () => {
    const family = '\u{1F468}‍\u{1F469}‍\u{1F467}'
    const flag = '\u{1F1E9}\u{1F1EA}'
    const families = parseWidgetState(state({}, { label: family.repeat(30) }), ctx)
    expect(families.ok && families.value!.content.label).toBe(family.repeat(WIDGET_LIMITS.label))
    const flags = parseWidgetState(state({}, { label: `a${flag.repeat(30)}` }), ctx)
    expect(flags.ok && flags.value!.content.label).toBe(`a${flag.repeat(WIDGET_LIMITS.label - 1)}`)
  })

  it('rejects a state with a wrong type anywhere and names the field', () => {
    expectError(parseWidgetState(state({}, { progress: '50%' }), ctx), 'state.content.progress')
    expectError(parseWidgetState(state({}, { rows: [{ label: 'a', value: 5 }] }), ctx), 'state.content.rows[0].value')
  })

  it('clamps progress and the refresh interval', () => {
    const result = parseWidgetState(state({ refresh: { url: '/api/w', every: 5 } }, { progress: 3 }), ctx)
    expect(result.ok && result.value!.content.progress).toBe(1)
    expect(result.ok && result.value!.refresh).toEqual({ url: 'https://swap.example/api/w', every: 60 })
  })

  it('resolves paths on the origin and drops every other target', () => {
    const ok = parseWidgetState(state({}, { path: '/?swap=abc' }), ctx)
    expect(ok.ok && ok.value!.content.path).toBe('https://swap.example/?swap=abc')
    for (const path of ['javascript:alert(1)', 'https://evil.example/', '//evil.example/x', 'data:text/html,hi', 'blob:https://swap.example/1234', 'https://user:pw@swap.example/', 'http://swap.example/']) {
      const result = parseWidgetState(state({}, { path, rows: [{ label: 'a', value: { text: 'x' }, path }] }), ctx)
      expect(result.ok && result.value!.content.path).toBeUndefined()
      expect(result.ok && result.value!.content.rows[0]).toEqual({ label: 'a', value: { text: 'x' } })
    }
  })

  it('pins the file prefix, takes the scheme of an http origin, and drops unparseable inputs', () => {
    expectError(parseWidgetFile(file({ sizes: [42] }), ctx), 'file.widgets[0].sizes[0]')
    const local = { ...ctx, origin: 'http://192.168.1.4:5174', base: 'http://192.168.1.4:5174/' }
    const ok = parseWidgetState(state({ refresh: { url: 'w', every: 60 } }, { path: 'http://192.168.1.4:5174/x' }), local)
    expect(ok.ok && ok.value).toMatchObject({ content: { path: 'http://192.168.1.4:5174/x' }, refresh: { url: 'http://192.168.1.4:5174/w' } })
    expectError(parseWidgetState(state({ refresh: { url: 'https://192.168.1.4:5174/w', every: 60 } }), local), 'state.refresh.url: must stay on http://192.168.1.4:5174, without credentials')
    const bad = parseWidgetState(state({}, { path: 'http://[bad' }), ctx)
    expect(bad.ok && bad.value!.content.path).toBeUndefined()
    expectError(parseWidgetState(state({ refresh: { url: 'http://[bad', every: 60 } }), ctx), 'state.refresh.url')
  })

  it('still rejects a path of the wrong type', () => {
    expectError(parseWidgetState(state({}, { path: 42 }), ctx), 'state.content.path')
    expectError(parseWidgetState(state({}, { rows: [{ label: 'a', value: { text: 'x' }, path: 42 }] }), ctx), 'state.content.rows[0].path')
  })

  it('refuses refresh URLs that are blob:, data:, plain http or carry credentials', () => {
    for (const url of ['blob:https://swap.example/1234', 'data:text/plain,x', 'http://swap.example/x', 'https://user:pw@swap.example/x'])
      expectError(parseWidgetState(state({ refresh: { url, every: 60 } }), ctx), 'state.refresh.url')
    expectError(parseWidgetState(state({ refresh: { url: 'data:text/plain,x', every: 60 } }), { ...ctx, origin: 'null' }), 'state.refresh.url')
  })

  it('resolves relative URLs against a subfolder scope, and lets them reach the rest of the origin', () => {
    const sub = { ...ctx, origin: 'https://name.github.io', base: 'https://name.github.io/my-app/' }
    const result = parseWidgetState(state({ refresh: { url: 'api/widget', every: 60 } }, { path: '.', rows: [{ label: 'Docs', value: { text: 'x' }, path: '/docs' }] }), sub)
    expect(result.ok && result.value!.refresh!.url).toBe('https://name.github.io/my-app/api/widget')
    expect(result.ok && result.value!.content.path).toBe('https://name.github.io/my-app/')
    expect(result.ok && result.value!.content.rows[0]!.path).toBe('https://name.github.io/docs')
  })

  it('refuses a refresh URL on another origin', () => {
    expectError(parseWidgetState(state({ refresh: { url: 'https://other.example/x', every: 60 } }), ctx), 'state.refresh.url')
  })

  it('validates amounts and currencies', () => {
    expect(parseWidgetState(state({}, { value: { amount: '0.05', currency: 'ETH' } }), ctx).ok).toBe(true)
    expectError(parseWidgetState(state({}, { value: { amount: '1e5', currency: 'ETH' } }), ctx), 'decimal string')
    expectError(parseWidgetState(state({}, { value: { amount: '1', currency: 'eur' } }), ctx), 'currency code')
  })

  it('refuses times further than 30 days from now', () => {
    expectError(parseWidgetState(state({ expiresAt: NOW + 31 * 864e5 }), ctx), 'within 30 days')
  })

  it('parses every trigger kind and normalizes hashes and addresses', () => {
    const next = [
      { on: { at: NOW + 1000 }, state: null },
      { on: { nimiqHeight: 100 }, state: null },
      { on: { nimiqTx: 'A'.repeat(64), status: 'confirmed' }, state: null },
      { on: { nimiqPayment: { to: ADDRESS.replace(/ /g, ''), minValue: 1000000, since: NOW } }, state: null },
      { on: { polygonTx: `0x${'B'.repeat(64)}`, status: 'failed' }, state: null },
    ]
    const result = parseWidgetState(state({ next }), ctx)
    expect(result.ok).toBe(true)
    if (!result.ok)
      return
    expect(result.value!.next.map(t => t.on)).toEqual([
      { at: NOW + 1000 },
      { nimiqHeight: 100 },
      { nimiqTx: 'a'.repeat(64), status: 'confirmed' },
      { nimiqPayment: { to: ADDRESS, minValue: 1000000, since: NOW } },
      { polygonTx: `0x${'b'.repeat(64)}`, status: 'failed' },
    ])
  })

  it('refuses more than 8 triggers per state and more than 3 levels of next', () => {
    const trigger = { on: { at: NOW }, state: null }
    expectError(parseWidgetState(state({ next: Array.from({ length: 9 }).fill(trigger) }), ctx), 'at most 8')
    let deep: Record<string, unknown> = state()
    for (let i = 0; i < 4; i++)
      deep = state({ next: [{ on: { at: NOW }, state: deep }] })
    expectError(parseWidgetState(deep, ctx), 'at most 3 levels')
  })

  it('refuses a state over 8 KB before reading it', () => {
    expectError(parseWidgetState(state({ padding: 'x'.repeat(9000) }), ctx), 'larger than 8192 bytes')
  })

  it('refuses what only Nimiq Pay could fill in: live values and price histories', () => {
    const priceHistory = { asset: 'NIM', range: '7d' }
    expectError(parseWidgetState(state({}, { value: { live: { price: 'NIM' } } }), ctx), 'state.content.value.text: expected a string')
    expectError(parseWidgetState(state({}, { info: { live: { priceChange: priceHistory } } }), ctx), 'state.content.info: expected a string')
    expectError(parseWidgetState(state({}, { chart: { kind: 'line', priceHistory } }), ctx), 'state.content.chart.points: expected a list')
    expectError(parseWidgetState(state({}, { background: { chart: { kind: 'line', priceHistory } } }), ctx), 'state.content.background.chart.points: expected a list')
    expectError(parseWidgetFile(file({ content: { value: { live: { nimiqBalance: ADDRESS } } } }), ctx), 'content.value.text: expected a string')
  })

  it('parses charts of points and height countdowns', () => {
    const chart = { kind: 'line', points: [1, 3, 2] }
    const countdown = { label: 'Unlocks', untilNimiqHeight: 5000 }
    const result = parseWidgetState(state({}, { chart, background: { chart }, countdown }), ctx)
    expect(result.ok && result.value!.content).toMatchObject({ chart, background: { chart }, countdown })
  })

  it('refuses a Nimiq address whose checksum does not match', () => {
    const nimiqPayment = { to: ADDRESS.replace('NQ07', 'NQ08'), minValue: 100000, since: NOW }
    expectError(parseWidgetState(state({ next: [{ on: { nimiqPayment }, state: null }] }), ctx), 'state.next[0].on.nimiqPayment.to')
  })

  it('refuses a chart with too many points', () => {
    expectError(parseWidgetState(state({}, { chart: { kind: 'bars', points: Array.from({ length: 49 }).fill(1) } }), ctx), '2 to 48 numbers')
  })
})

describe('boundaries', () => {
  it('accepts the exact limits', () => {
    const widget = file().widgets[0]
    expect(parseWidgetFile({ v: 1, widgets: Array.from({ length: 6 }, (_, i) => ({ ...widget, id: `w${i}` })) }, ctx).ok).toBe(true)
    const trigger = { on: { at: NOW }, state: null }
    expect(parseWidgetState(state({ next: Array.from({ length: 8 }).fill(trigger) }), ctx).ok).toBe(true)
    const row = { label: 'a', value: { text: 'x' } }
    expect(parseWidgetState(state({}, { rows: [row, row, row] }), ctx).ok).toBe(true)
    expect(parseWidgetState(state({}, { chart: { kind: 'bars', points: Array.from({ length: 48 }).fill(1) } }), ctx).ok).toBe(true)
    expect(parseWidgetState(state({}, { chart: { kind: 'line', points: [1, 2] } }), ctx).ok).toBe(true)
    let deep: Record<string, unknown> = state()
    for (let i = 0; i < 3; i++)
      deep = state({ next: [{ on: { at: NOW }, state: deep }] })
    expect(parseWidgetState(deep, ctx).ok).toBe(true)
    expect(parseWidgetState(state({ expiresAt: NOW + 29 * 864e5 }), ctx).ok).toBe(true)
  })

  it('clamps the refresh interval at both ends', () => {
    const low = parseWidgetState(state({ refresh: { url: '/r', every: 30 } }), ctx)
    const high = parseWidgetState(state({ refresh: { url: '/r', every: 172800 } }), ctx)
    expect(low.ok && low.value!.refresh!.every).toBe(60)
    expect(high.ok && high.value!.refresh!.every).toBe(86400)
  })
})

describe('hostile text', () => {
  const label = (raw: string) => {
    const result = parseWidgetState(state({}, { label: raw }), ctx)
    return result.ok ? result.value!.content.label : result.error
  }

  it('strips control characters and bidi overrides', () => {
    expect(label('a\nb\u0000c\u001Bd\u202Ee\u2067f\u2069g')).toBe('abcdefg')
  })

  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  function expectBounded(output: string | undefined, max: number) {
    const parts = Array.from(segmenter.segment(output ?? ''), p => p.segment)
    expect(parts.length).toBeLessThanOrEqual(max)
    for (const part of parts) {
      expect([...part].length).toBeLessThanOrEqual(12)
      expect([...part].filter(c => /\p{M}/u.test(c)).length).toBeLessThanOrEqual(6)
    }
  }
  function kept(raw: string) {
    const result = parseWidgetState(state({}, { label: raw }), ctx)
    return result.ok ? result.value!.content.label : undefined
  }
  function describeOf(raw: string) {
    const result = parseWidgetFile(file({ description: raw }), ctx)
    return result.ok ? result.value.widgets[0]!.description : undefined
  }

  it('cuts before a grapheme with stacked marks, or refuses a text that starts with one', () => {
    const zalgo = `e${'\u0301'.repeat(2000)}`
    expect(label(`ok ${zalgo}`)).toBe('ok')
    expect(label(zalgo)).toContain('state.content.label')
  })

  it('never lets kept graphemes fuse into a bigger one', () => {
    const probes = [
      Array.from({ length: 15 }).fill('\u{1F600}').join('\u200D'),
      `${'\u1100'.repeat(13)}\u1161`,
      `${'\u0600'.repeat(13)}a`,
      `\u0915${'\u093C'.repeat(6)}\u094D\u0915`,
      `e${'\u200B'}${'\u0301'.repeat(50)}`,
      `ok ${'\u0915\u094D'.repeat(7)}\u0915`,
    ]
    for (const probe of probes) {
      expectBounded(kept(probe.repeat(24)), WIDGET_LIMITS.label)
      expectBounded(describeOf(probe.repeat(200)), WIDGET_LIMITS.description)
    }
  })

  it('cuts oversized graphemes of any kind', () => {
    const probes = [
      Array.from({ length: 500 }).fill('\u{1F600}').join('\u200D'),
      `a${'\u{1F3FD}'.repeat(2000)}`,
      `a${'\u{E0061}'.repeat(2000)}`,
      `a${'\u200D'.repeat(2500)}`,
      '\u1100'.repeat(2500),
      '\u0915\u094D'.repeat(1200),
    ]
    for (const probe of probes) {
      expectBounded(kept(`x${probe}`), WIDGET_LIMITS.label)
      expectBounded(kept(probe), WIDGET_LIMITS.label)
    }
    const name = parseWidgetFile(file({ name: `a${'\u0915\u094D'.repeat(3000)}` }), ctx)
    expect(name.ok && name.value.widgets[0]!.name).toBe('a')
  })

  it('removes lone surrogates and treats braille blank as empty', () => {
    expect(label('a\uD800b')).toBe('ab')
    expect(label('\u2800\u2800')).toContain('state.content.label')
  })

  it('keeps legitimate multi-code-point graphemes intact', () => {
    const family = '\u{1F469}\u{1F3FD}\u200D\u{1F469}\u{1F3FD}\u200D\u{1F467}\u{1F3FD}\u200D\u{1F466}\u{1F3FD}'
    for (const word of [family, '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}', '1\uFE0F\u20E3', 'नमस्ते', '\u05E9\u05C1\u05B8\u05A3\u05DD\u05BD'])
      expect(label(word)).toBe(word.normalize('NFC'))
  })

  it('strips separators and direction marks, and treats invisible-only text as empty', () => {
    expect(label('a\u2028b\u2029c\u200Ed\u200Fe\u061Cf')).toBe('abcdef')
    expect(label('\u200B\u200B')).toContain('state.content.label')
    expect(label(' \u2060 ')).toContain('state.content.label')
  })

  it('trims again after the cut and refuses a label that is empty once cleaned', () => {
    expect(label(`${'a'.repeat(23)} b`)).toBe('a'.repeat(23))
    expect(label('\u0000\u202E')).toContain('state.content.label')
  })
})

describe('ambiguous input', () => {
  it('refuses two kinds in one value, countdown or trigger', () => {
    expectError(parseWidgetState(state({}, { value: { text: 'x', amount: '1', currency: 'NIM' } }), ctx), 'state.content.value')
    expectError(parseWidgetState(state({}, { countdown: { label: 'a', until: NOW, untilNimiqHeight: 5 } }), ctx), 'state.content.countdown')
    expectError(parseWidgetState(state({ next: [{ on: { at: NOW, nimiqHeight: 5 }, state: null }] }), ctx), 'state.next[0].on')
  })

  it('refuses chart points too large for the renderer', () => {
    expectError(parseWidgetState(state({}, { chart: { kind: 'line', points: [1, 1e308] } }), ctx), '2 to 48 numbers')
  })
})

describe('widgetScopeCandidates', () => {
  it('walks from the URL\'s folder up to the site root, nearest first', () => {
    expect(widgetScopeCandidates('https://name.github.io/my-app/orders/12?tab=1#x')).toEqual([
      'https://name.github.io/my-app/orders/12/',
      'https://name.github.io/my-app/orders/',
      'https://name.github.io/my-app/',
      'https://name.github.io/',
    ])
  })

  it('looks at most four folders, always ending at the root', () => {
    expect(widgetScopeCandidates('https://a.example/1/2/3/4/5')).toEqual(['https://a.example/1/2/3/4/5/', 'https://a.example/1/2/3/4/', 'https://a.example/1/2/3/', 'https://a.example/'])
  })

  it('looks only at the root for a root URL, and nowhere for garbage', () => {
    expect(widgetScopeCandidates('https://swap.example/')).toEqual(['https://swap.example/'])
    expect(widgetScopeCandidates('not a url')).toEqual([])
    expect(widgetScopeCandidates('javascript:alert(1)')).toEqual([])
    expect(widgetScopeCandidates('data:text/html,hi')).toEqual([])
    expect(widgetScopeCandidates('blob:https://swap.example/1234')).toEqual([])
    expect(widgetScopeCandidates('ftp://swap.example/x')).toEqual([])
  })
})

describe('origins and addresses', () => {
  it.each(['http://swap.example', 'https://192.168.1.4', 'https://localhost', 'https://printer.local', 'https://[::1]', 'https://intranet', 'https://localhost.', 'https://printer.local.', 'https://foo.localhost.', 'https://nas.internal', 'https://box.home.arpa', 'https://nas.lan'])('takes %s for no public https site', (origin) => {
    expect(isPublicHttpsHost(new URL(origin))).toBe(false)
  })

  it('takes an https site on a public name', () => {
    expect(isPublicHttpsHost(new URL('https://swap.example'))).toBe(true)
    expect(isPublicHttpsHost(new URL('https://name.github.io/my-app/'))).toBe(true)
  })

  it('groups Nimiq addresses and refuses other strings', () => {
    expect(normalizeNimiqAddress(ADDRESS.replace(/ /g, '').toLowerCase())).toBe(ADDRESS)
    expect(normalizeNimiqAddress('NQ07 0000')).toBeUndefined()
    expect(normalizeNimiqAddress(ADDRESS.replace('NQ07', 'NQ08'))).toBeUndefined()
  })
})

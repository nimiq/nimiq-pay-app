import type { WidgetShape } from '@/lib/mini-app-widgets'
import type { WidgetView } from '@/stores/mini-app-widgets'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import MiniAppWidget from './MiniAppWidget.vue'

const app = vi.hoisted(() => ({ language: 'en' }))
vi.mock('@/stores/app', () => ({ useApp: () => app }))

const { translations, translate } = vi.hoisted(() => {
  const translations: Record<string, string> = {}
  const translate = (message: string, params: Record<string, unknown> = {}) => Object.entries(params).reduce((text, [key, value]) => text.replace(`{${key}}`, () => String(value)), translations[message] ?? message)
  return { translations, translate }
})
vi.mock('@/i18n/i18n-setup', () => ({ i18n: { t: translate } }))

function view(extra: Partial<WidgetView> = {}): WidgetView {
  return {
    key: 'https://swap.example/#swap',
    scope: 'https://swap.example/',
    widgetId: 'swap',
    appName: 'Swap',
    appIcon: 'https://swap.example/icon.png',
    size: '2x2',
    sizes: ['2x2', '4x1', '4x4', '2x1'],
    label: 'Waiting for your deposit',
    value: { amount: '0.05', currency: 'ETH' },
    info: 'for about 1,234 NIM',
    tone: 'attention',
    progress: 0.25,
    countdown: { label: 'Deposit window', until: Date.now() + 23.5 * 60_000 },
    rows: [{ label: 'You send', value: { amount: '0.05', currency: 'ETH' } }, { label: 'Order', value: { text: '#12' }, url: 'https://swap.example/orders/12' }],
    chart: { kind: 'line', points: [1, 3, 2] },
    url: 'https://swap.example/?swap=abc',
    launchTitle: 'Swap',
    analyticsName: 'Swap',
    ...extra,
  }
}

afterEach(() => {
  vi.useRealTimers()
  app.language = 'en'
  for (const key of Object.keys(translations))
    delete translations[key]
})

function render(props: { view: WidgetView, preview?: boolean }) {
  return mount(MiniAppWidget, { props: { ...props, shape: props.view.size, rowHeight: 100 }, global: { mocks: { $t: translate } } })
}

/** The elements whose own text is `text`. */
function byText(wrapper: ReturnType<typeof render>, text: string) {
  return [...wrapper.element.querySelectorAll('*')].filter(el => [...el.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent!.trim() === text))
}

/** The value as the card paints it, a gap between its number and its ticker. */
function shownValue(wrapper: ReturnType<typeof render>) {
  const value = wrapper.find('[data-testid="widget-value"]').element
  return value.children.length ? Array.from(value.children, part => part.textContent).join(' ') : value.textContent
}

const IMAGE = { kind: 'image', src: 'data:image/png;base64,AAAA' } as const

function click(element: Element, detail: number) {
  element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }))
}

describe('the Mini App\'s icon', () => {
  it.each(['2x2', '4x1'] as const)('loads without cookies on a %s widget, and shows the generic icon when the site does not allow that', async (size) => {
    const wrapper = render({ view: view({ size }) })
    const icon = wrapper.find('img')
    expect(icon.attributes('src')).toBe('https://swap.example/icon.png')
    expect(icon.attributes('crossorigin')).toBe('anonymous')
    await icon.trigger('error')
    expect(icon.attributes('src')).toMatch(/^data:image\/svg\+xml/)
  })
})

describe('a card\'s background', () => {
  it('draws an image under a scrim, hidden from screen readers', () => {
    const wrapper = render({ view: view({ size: '4x1', background: IMAGE }) })
    const background = wrapper.find('[data-testid="widget-background"]')
    expect(background.attributes('aria-hidden')).toBe('true')
    expect(background.find('img').attributes('src')).toBe(IMAGE.src)
    expect(background.find('img').classes()).toContain('object-cover')
    expect(wrapper.find('[data-testid="widget-background-scrim"]').exists()).toBe(true)
  })

  it('hides an image the device cannot draw, rather than a broken one', async () => {
    const wrapper = render({ view: view({ size: '4x1', background: IMAGE }) })
    await wrapper.find('[data-testid="widget-background"] img').trigger('error')
    expect(wrapper.find('[data-testid="widget-background"]').exists()).toBe(false)
  })

  it('draws a chart faintly, with no scrim', () => {
    const wrapper = render({ view: view({ size: '4x1', background: { kind: 'chart', chart: { kind: 'line', points: [1, 2, 3] } } }) })
    const background = wrapper.find('[data-testid="widget-background"]')
    expect(background.attributes('aria-hidden')).toBe('true')
    expect(background.find('svg').exists()).toBe(true)
    expect(wrapper.find('[data-testid="widget-background-scrim"]').exists()).toBe(false)
  })
})

describe('miniAppWidget', () => {
  it('shows label, value and the progress bar on 2 × 2 in place of info, which shows without one, and no countdown or rows', () => {
    const wrapper = render({ view: view() })
    const text = wrapper.text()
    expect(text).toContain('Swap')
    expect(text).toContain('Waiting for your deposit')
    expect(shownValue(wrapper)).toBe('0.05 ETH')
    expect(wrapper.find('[data-testid="widget-progress"]').attributes('style')).toContain('width: 25%')
    expect(text).not.toContain('for about 1,234 NIM')
    expect(text).not.toContain('23 min')
    expect(text).not.toContain('You send')
    expect(render({ view: view({ progress: undefined }) }).text()).toContain('for about 1,234 NIM')
  })

  it('shows the countdown beside the value on 3 × 2, as on 4 × 2, and not on 3 × 1 or two columns', () => {
    for (const size of ['3x2', '4x2'] as const)
      expect(render({ view: view({ size }) }).find('[data-testid="widget-countdown"]').classes()).toContain('max-w-[45%]')
    for (const size of ['3x1', '2x1', '2x2', '2x3', '2x4'] as const)
      expect(render({ view: view({ size }) }).find('[data-testid="widget-countdown"]').exists()).toBe(false)
  })

  it('adds the countdown and the progress bar on 4 × 1, without a chart', () => {
    const wrapper = render({ view: view({ size: '4x1', chart: undefined }) })
    expect(wrapper.text()).toContain('Deposit window')
    expect(wrapper.text()).toContain('23 min')
    expect(wrapper.find('[data-testid="widget-progress"]').attributes('style')).toContain('width: 25%')
    expect(wrapper.text()).not.toContain('You send')
  })

  it('adds rows under the chart on 4 × 4, and a row with a link opens it', async () => {
    const wrapper = render({ view: view({ size: '4x4' }) })
    expect(wrapper.text()).toContain('You send')
    expect(wrapper.find('[data-testid="widget-chart"]').exists()).toBe(true)
    await wrapper.find('[data-testid="widget-row-link"]').trigger('click')
    expect(wrapper.emitted('open')).toEqual([['https://swap.example/orders/12']])
  })

  it('draws a line or bars as the chart', () => {
    expect(render({ view: view({ size: '4x2', rows: [] }) }).find('[data-testid="widget-chart"] polyline').exists()).toBe(true)
    expect(render({ view: view({ size: '4x2', rows: [], chart: { kind: 'bars', points: [1, 2] } }) }).findAll('[data-testid="widget-chart"] rect')).toHaveLength(2)
  })

  it('lets a 4 × 2 chart with no rows under it reach the card\'s edges, and keeps it inside them above rows', () => {
    expect(render({ view: view({ size: '4x2', rows: [] }) }).find('[data-testid="widget-chart"]').classes()).toEqual(expect.arrayContaining(['-mx-4', '-mb-3']))
    expect(render({ view: view({ size: '4x4' }) }).find('[data-testid="widget-chart"]').classes()).not.toContain('-mb-3')
  })

  it('formats fiat as money and crypto with its ticker', () => {
    expect(shownValue(render({ view: view({ value: { amount: '0.000317', currency: 'EUR' } }) }))).toBe('€0.000317')
    expect(shownValue(render({ view: view({ value: { amount: '12500.5', currency: 'NIM' } }) }))).toBe('12\u202F500.5 NIM')
  })

  it('opens the widget URL on tap and the menu from ⋯', async () => {
    const wrapper = render({ view: view() })
    await wrapper.find('[data-testid="widget-open"]').trigger('click')
    await wrapper.find('[data-testid="widget-menu"]').trigger('click')
    expect(wrapper.emitted('open')).toEqual([['https://swap.example/?swap=abc']])
    expect(wrapper.emitted('menu')).toHaveLength(1)
  })

  it('is a picture with the card\'s label as a preview, which cannot be opened and has no menu', async () => {
    const wrapper = render({ view: view(), preview: true })
    expect(wrapper.attributes('role')).toBe('img')
    expect(wrapper.attributes('aria-label')).toBe('Swap: Needs attention, Waiting for your deposit, 0.05 ETH, 25% done')
    expect(wrapper.find('button').exists()).toBe(false)
    expect(wrapper.find('.sr-only').exists()).toBe(false)
    expect(render({ view: view() }).attributes('role')).toBeUndefined()
  })

  it('writes a crypto amount\'s decimals the way the user\'s language does, keeping Nimiq Pay\'s grouping and every digit', () => {
    const text = (amount: string, currency: string) => shownValue(render({ view: view({ value: { amount, currency } }) }))
    app.language = 'de'
    try {
      expect(text('0.05', 'ETH')).toBe('0,05 ETH')
      expect(text('12500.5', 'NIM')).toBe('12\u202F500,5 NIM')
      expect(text('0.000000001', 'ETH')).toBe('0,000000001 ETH')
      expect(text('1234.5', 'EUR')).toContain('1.234,50')
    }
    finally {
      app.language = 'en'
    }
    expect(text('0.05', 'ETH')).toBe('0.05 ETH')
  })

  it('keeps every digit of a tiny crypto amount', () => {
    expect(shownValue(render({ view: view({ value: { amount: '0.000000001', currency: 'ETH' } }) }))).toBe('0.000000001 ETH')
  })

  it('shows the tone dot before the value when there is no label', () => {
    const wrapper = render({ view: view({ label: '' }) })
    expect(wrapper.find('[data-testid="widget-label"]').exists()).toBe(false)
    const html = wrapper.html()
    expect(html.indexOf('bg-pumpkin')).toBeGreaterThan(-1)
    expect(html.indexOf('bg-pumpkin')).toBeLessThan(html.indexOf('data-testid="widget-value"'))
  })

  it('draws no dot for the neutral tone', () => {
    for (const size of ['2x1', '2x2'] as const) {
      expect(render({ view: view({ size, tone: 'attention', progress: undefined }) }).findAll('span.rounded-full').length).toBeGreaterThan(0)
      expect(render({ view: view({ size, tone: 'neutral', progress: undefined }) }).findAll('span.rounded-full')).toHaveLength(0)
    }
  })

  it('opens the menu on a long press or the context menu on every size, without opening the Mini App', async () => {
    vi.useFakeTimers()
    for (const size of ['2x1', '4x1', '2x2', '4x4'] as const) {
      const wrapper = render({ view: view({ size }) })
      // The long-press listeners attach after the first render.
      await flushPromises()
      const contextMenu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      wrapper.element.dispatchEvent(contextMenu)
      expect(contextMenu.defaultPrevented).toBe(true)
      expect(wrapper.emitted('menu')).toHaveLength(1)
      const card = wrapper.find('[data-testid="widget-open"]')
      await card.trigger('pointerdown')
      await vi.advanceTimersByTimeAsync(500)
      await card.trigger('pointerup')
      click(card.element, 1)
      expect(wrapper.emitted('menu')).toHaveLength(2)
      expect(wrapper.emitted('open')).toBeUndefined()
      await card.trigger('pointerdown')
      await card.trigger('pointerup')
      click(card.element, 1)
      expect(wrapper.emitted('open')).toHaveLength(1)
    }
  })

  it('opens the Mini App on a keyboard or assistive click right after a long press', async () => {
    vi.useFakeTimers()
    const wrapper = render({ view: view() })
    await flushPromises()
    const card = wrapper.find('[data-testid="widget-open"]')
    await card.trigger('pointerdown')
    await vi.advanceTimersByTimeAsync(500)
    await card.trigger('pointerup')
    click(card.element, 0)
    expect(wrapper.emitted('menu')).toHaveLength(1)
    expect(wrapper.emitted('open')).toEqual([['https://swap.example/?swap=abc']])
  })

  it('reads a widget without a URL from screen-reader-only text, not from a label on the card that a screen reader may skip', () => {
    const card = render({ view: view({ url: undefined }) })
    expect(card.attributes('role')).toBeUndefined()
    expect(card.attributes('aria-label')).toBeUndefined()
    expect(card.find('.sr-only').text()).toBe('Swap: Needs attention, Waiting for your deposit, 0.05 ETH, 25% done')
    expect(render({ view: view() }).find('.sr-only').exists()).toBe(false)
  })

  it('opens nothing for a widget without a URL, while a long press still opens its menu', async () => {
    vi.useFakeTimers()
    const wrapper = render({ view: view({ url: undefined }) })
    await flushPromises()
    expect(wrapper.find('[data-testid="widget-open"]').exists()).toBe(false)
    wrapper.element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(500)
    expect(wrapper.emitted('menu')).toHaveLength(1)
  })

  it('opens no menu on a long press or the context menu as a preview', async () => {
    vi.useFakeTimers()
    const wrapper = render({ view: view(), preview: true })
    await flushPromises()
    wrapper.element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    wrapper.element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(500)
    expect(wrapper.emitted('menu')).toBeUndefined()
  })

  it('shows its ⋯ menu button only on keyboard focus, on every shape', () => {
    for (const size of ['2x1', '4x1', '2x2', '4x4'] as const) {
      const card = render({ view: view({ size }) })
      expect(card.classes()).toEqual(expect.arrayContaining(['bg-white', 'h-full']))
      expect(card.find('[data-testid="widget-menu"]').classes()).toEqual(expect.arrayContaining(['opacity-0', 'pointer-events-none', 'focus-visible:opacity-100', 'focus-visible:pointer-events-auto']))
    }
  })

  it('asks to reconnect when the server wants a new token, without a stale note', () => {
    const text = render({ view: view({ size: '4x1', reconnect: true }) }).text()
    expect(text).toContain('Open to reconnect')
    expect(text).not.toContain('Not updated')
  })

  it('holds a demo\'s countdown still', () => {
    expect(render({ view: view({ size: '4x1', countdown: { label: 'Deposit window', left: 1_740_000 } }), preview: true }).text()).toContain('29 min')
  })

  it('hides the progress bar on 2 × 1 and an expired countdown on 4 × 1', () => {
    expect(render({ view: view({ size: '2x1' }) }).find('[data-testid="widget-progress"]').exists()).toBe(false)
    const expired = render({ view: view({ size: '4x1', countdown: { label: 'Deposit window', until: Date.now() - 1000 } }) })
    expect(expired.text()).not.toContain('Deposit window')
  })

  it('turns row links into plain rows as a preview', () => {
    const wrapper = render({ view: view({ size: '4x4' }), preview: true })
    expect(wrapper.find('[data-testid="widget-row-link"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Order')
  })

  it('lets taps on plain rows reach the card button, and only row links take their own', () => {
    const wrapper = render({ view: view({ size: '4x4' }) })
    expect(wrapper.find('[data-testid="widget-rows"]').classes()).toContain('pointer-events-none')
    expect(wrapper.find('[data-testid="widget-row-link"]').classes()).toContain('pointer-events-auto')
  })

  it('scales bars from zero and lines from their lowest point', () => {
    const bars = render({ view: view({ size: '4x2', rows: [], chart: { kind: 'bars', points: [5, 6] } }) }).findAll('[data-testid="widget-chart"] rect')
    expect(Number(bars[0]!.attributes('height'))).toBeGreaterThan(20)
    expect(render({ view: view({ size: '4x2', rows: [] }) }).find('polyline').attributes('points')).toMatch(/^0,30 /)
  })

  it('truncates long texts', () => {
    const wrapper = render({ view: view({ label: 'W'.repeat(24) }) })
    expect(wrapper.find('[data-testid="widget-label"]').classes()).toEqual(expect.arrayContaining(['truncate', 'min-w-0']))
  })

  it('pushes the lines of a 2 × 1 card, and of a 2 × 2 one without a chart, to its foot', () => {
    for (const card of [render({ view: view({ size: '2x1' }) }), render({ view: view({ chart: undefined }) })]) {
      const html = card.html()
      expect(html.indexOf('class="flex-1"')).toBeGreaterThan(-1)
      expect(html.indexOf('class="flex-1"')).toBeLessThan(html.indexOf('data-testid="widget-value"'))
    }
    expect(render({ view: view() }).find('[data-testid="widget-chart"]').classes()).toContain('flex-1')
  })

  it('sizes the value by shape: 18 px on 2 × 1, 20 px on one row or two columns, 24 px on wider cards', () => {
    const size = (shape: WidgetShape) => render({ view: view({ size: shape, value: { amount: '5', currency: 'NIM' }, countdown: undefined }) }).find('[data-testid="widget-value"]').classes()
    expect(size('2x1')).toContain('text-lg')
    for (const shape of ['3x1', '4x1', '2x2', '2x3'] as const)
      expect(size(shape)).toContain('text-xl')
    for (const shape of ['3x2', '4x4'] as const)
      expect(size(shape)).toContain('text-2xl')
  })

  it('draws a 3 × 1 and 4 × 1 card with the Mini App\'s icon large, and no name', () => {
    const wrapper = render({ view: view({ size: '4x1' }) })
    expect(wrapper.find('img').classes()).toContain('size-10')
    expect(byText(wrapper, 'Swap')).toEqual([])
    expect(byText(render({ view: view({ size: '2x1' }) }), 'Swap')).toHaveLength(1)
  })

  it('puts the note of a stale widget where its info would show', () => {
    const stale = { staleSince: Date.now() - 60_000, progress: undefined } as const
    for (const size of ['3x1', '2x2', '4x4'] as const) {
      const wrapper = render({ view: view({ size, ...stale }) })
      expect(wrapper.text()).toContain('Not updated since')
      expect(wrapper.find('[data-testid="widget-info"]').exists()).toBe(false)
    }
    const compact = render({ view: view({ size: '2x1', ...stale }) })
    expect(compact.text()).toContain('Not updated since')
    expect(compact.find('[data-testid="widget-label"]').exists()).toBe(false)
  })
})

describe('amounts and times in the user\'s language', () => {
  const shown = (amount: string, currency: string) => render({ view: view({ value: { amount, currency } }) }).find('[data-testid="widget-value"]').text()

  it.each([
    ['en', '0.05', 'EUR', '€0.05'],
    ['en', '0.5', 'EUR', '€0.50'],
    ['en', '1', 'EUR', '€1.00'],
    ['en', '1234.5', 'EUR', '€1,234.50'],
    ['en', '0.00123', 'EUR', '€0.00123'],
    ['en', '0.005', 'EUR', '€0.005'],
    ['en', '5', 'CAD', 'CA$5.00'],
    ['en', '100', 'MXN', 'MX$100.00'],
    ['de', '0.05', 'EUR', '0,05\u00A0€'],
    ['de', '0.5', 'EUR', '0,50\u00A0€'],
    ['de', '1', 'EUR', '1,00\u00A0€'],
    ['de', '0.005', 'EUR', '0,005\u00A0€'],
    ['de', '5', 'CAD', '5,00\u00A0CA$'],
    ['de', '100', 'MXN', '100,00\u00A0MX$'],
    ['en', '0.4', 'JPY', '¥0.4'],
    ['de', '0.4', 'JPY', '0,4\u00A0¥'],
    ['en', '1234', 'JPY', '¥1,234'],
    ['en', '0.0004', 'BHD', 'BHD\u00A00.0004'],
  ])('in %s, shows %s %s as %s', (language, amount, currency, expected) => {
    app.language = language
    expect(shown(amount, currency)).toBe(expected)
  })

  it.each([
    ['en', '2:05 PM', 'Nov 24, 2:05 PM'],
    ['de', '14:05', '24. Nov., 14:05'],
  ])('in %s, says since when a stale widget was last updated on the language\'s own clock, without the year', (language, today, earlier) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 27, 16, 0))
    app.language = language
    expect(render({ view: view({ staleSince: new Date(2026, 10, 27, 14, 5).getTime() }) }).text()).toContain(`Not updated since ${today}`)
    expect(render({ view: view({ staleSince: new Date(2026, 10, 24, 14, 5).getTime() }) }).text()).toContain(`Not updated since ${earlier}`)
  })
})

describe('fitting long values', () => {
  const value = (extra: Partial<WidgetView>) => render({ view: view(extra) }).find('[data-testid="widget-value"]').classes()

  const SIZES = ['text-2xl', 'text-xl', 'text-lg', 'text-base', 'text-sm', 'text-xs']
  const step = (amount: string, currency: string, extra: Partial<WidgetView> = {}) => SIZES.indexOf(value({ value: { amount, currency }, ...extra }).find(name => SIZES.includes(name))!)

  it('shows a short amount at full size, and a longer one never larger, down to the smallest size', () => {
    const amounts: [string, string][] = [['0.05', 'ETH'], ['1240', 'NIM'], ['12345', 'NIM'], ['12345.68', 'USDT'], ['1234567.12', 'USDT'], ['12345678901', 'NIM'], ['999999999999', 'NIM'], ['999999999999999999', 'NIM']]
    const steps = amounts.map(([amount, currency]) => step(amount, currency, { size: '3x2', countdown: undefined }))
    expect(steps[0]).toBe(0)
    expect(steps.at(-1)).toBe(SIZES.length - 1)
    expect(steps).toEqual([...steps].sort((a, b) => a - b))
  })

  it('counts the widest currencies, so MX$100.00 steps down where EUR 100 does not need to', () => {
    expect(step('100', 'MXN')).toBeGreaterThan(step('100', 'EUR'))
  })

  it('gives the tone\'s dot room when it sits beside the value, so MX$100.00 still fits a 2 × 2 card at 320 dp', () => {
    const withDot = { label: undefined, tone: 'attention' } as const
    expect(step('100', 'MXN', withDot)).toBeGreaterThan(step('100', 'MXN'))
    expect(step('100', 'MXN', { ...withDot, tone: 'neutral' })).toBe(step('100', 'MXN'))
    expect(step('1234567.12', 'USDT', withDot)).toBeGreaterThan(step('1234567.12', 'USDT'))
  })

  it('steps a 4-column card\'s amount down sooner next to a countdown, a 3-column card\'s sooner still, and a 4-column card\'s without one only for a long amount', () => {
    const countdown = { label: 'Deposit window', left: 60_000 }
    const wide = { size: '4x2', countdown: undefined } as const
    expect(step('1234567.12', 'USDT', wide)).toBe(0)
    expect(step('1234567.12', 'USDT', { size: '4x2', countdown })).toBeGreaterThan(0)
    expect(step('1234.5', 'USDT', { size: '3x2', countdown })).toBeGreaterThan(step('1234.5', 'USDT', { size: '4x2', countdown }))
    expect(step('999999999999', 'NIM', wide)).toBeLessThan(step('999999999999', 'NIM', { size: '3x2', countdown: undefined }))
    expect(step('999999999999999999.99', 'NIM', wide)).toBeGreaterThan(0)
    expect(step('999999999999999999.99', 'NIM', { ...wide, size: '4x4' })).toBe(step('999999999999999999.99', 'NIM', wide))
  })

  it('never shows an amount larger on a card that gives it the same room, starting smaller where the card is shorter or narrower', () => {
    expect(step('0.05', 'ETH', { size: '2x1' })).toBe(2)
    expect(step('0.05', 'ETH', { size: '4x1', countdown: undefined, chart: undefined, progress: undefined })).toBe(1)
    expect(step('0.05', 'ETH', { size: '2x3' })).toBe(1)
    expect(step('12345.68', 'USDT', { size: '2x1' })).toBe(step('12345.68', 'USDT', { size: '2x3' }))
  })

  it('steps a 3-column card\'s amount down sooner beside a countdown, which leaves it less room than a 2-column card', () => {
    expect(step('0.05', 'ETH', { size: '3x2', countdown: undefined })).toBe(0)
    expect(step('0.05', 'ETH', { size: '3x2', countdown: { label: 'Deposit window', left: 60_000 } })).toBeGreaterThan(0)
  })

  it('steps the font down until 12 345.68 USDT fits on one line of 2 × 1, 2 × 3 and 2 × 4 at 320 dp, keeping the ticker whole', () => {
    for (const size of ['2x1', '2x3', '2x4'] as const) {
      const wrapper = render({ view: view({ size, value: { amount: '12345.68', currency: 'USDT' } }) })
      expect(wrapper.find('[data-testid="widget-value"]').classes()).toEqual(expect.arrayContaining(['text-xs', 'flex']))
      expect(wrapper.find('[data-testid="widget-value"]').classes()).not.toContain('truncate')
      expect(wrapper.find('[data-testid="widget-value"]').attributes('data-cut')).toBe('false')
      expect(wrapper.find('[data-testid="widget-number"]').text()).toBe('12\u202F345.68')
      expect(wrapper.find('[data-testid="widget-ticker"]').text()).toBe('USDT')
    }
  })

  it('shows an amount that fits whole, keeping only an ellipsis on the ticker in case its letters are wider than measured, and cuts only an amount that fits no size', () => {
    const parts = (extra: Partial<WidgetView>) => {
      const wrapper = render({ view: view(extra) })
      return [wrapper.find('[data-testid="widget-value"]').attributes('data-cut'), wrapper.find('[data-testid="widget-number"]').classes(), wrapper.find('[data-testid="widget-ticker"]').classes()]
    }
    const whole = ['false', ['whitespace-nowrap'], ['min-w-0', 'truncate']]
    const lineCut = ['true', ['max-w-max', 'shrink-0', 'grow', 'basis-[5ch]', 'truncate'], ['min-w-0', 'truncate']]
    const alone = { countdown: undefined, chart: undefined, progress: undefined }
    const shapes = [{ size: '2x1' }, { size: '2x2' }, { size: '2x2', label: undefined }, { size: '2x3' }, { size: '3x2', countdown: undefined }, { size: '3x2' }, { size: '4x1' }, { size: '4x1', ...alone }, { size: '4x2', countdown: undefined }, { size: '4x2' }] as const
    for (const shape of shapes) {
      for (const [amount, currency] of [['5', 'NIM'], ['0.05', 'ETH'], ['1240', 'NIM'], ['1', 'USDT']] as const)
        expect(parts({ ...shape, value: { amount, currency } }), `${amount} ${currency} on ${JSON.stringify(shape)}`).toEqual(whole)
    }
    for (const shape of shapes.filter(shape => shape.size !== '3x2' || 'countdown' in shape))
      expect(parts({ ...shape, value: { amount: '12345.68', currency: 'USDT' } }), JSON.stringify(shape)).toEqual(whole)
    expect(parts({ size: '3x2', value: { amount: '12345.68', currency: 'USDT' } })).toEqual(lineCut)
    expect(parts({ size: '3x2', label: undefined, value: { amount: '1234.56', currency: 'SHIBAINU' } })).toEqual(lineCut)
    expect(parts({ size: '2x2', value: { amount: '1234567890123456.12', currency: 'USDT' } })).toEqual(['true', ['min-w-0', 'truncate'], ['min-w-0', 'truncate']])
  })

  it('ends a fitting ticker of unusually wide letters in an ellipsis rather than past the card or the countdown, keeping its number whole', () => {
    for (const extra of [{ size: '2x1' }, { size: '2x2', label: undefined }, { size: '3x2' }, { size: '4x1' }] as const) {
      const wrapper = render({ view: view({ ...extra, value: { amount: '5', currency: 'WWWWWWWW' } }) })
      expect(wrapper.find('[data-testid="widget-value"]').attributes('data-cut'), JSON.stringify(extra)).toBe('false')
      expect(wrapper.find('[data-testid="widget-number"]').classes()).toEqual(['whitespace-nowrap'])
      expect(wrapper.find('[data-testid="widget-ticker"]').classes()).toEqual(['min-w-0', 'truncate'])
    }
  })

  it('shows 0.05 ETH on one line at full size on 2 × 2, beside the tone\'s dot too, and starts a ticker that wraps at the line\'s start', () => {
    expect(step('0.05', 'ETH')).toBe(SIZES.indexOf('text-xl'))
    expect(step('0.05', 'ETH', { label: undefined })).toBe(SIZES.indexOf('text-xl'))
    const wrapper = render({ view: view({ value: { amount: '12345.68', currency: 'USDT' } }) })
    expect(wrapper.find('[data-testid="widget-value"]').classes()).toEqual(expect.arrayContaining(['text-lg', 'flex-wrap', 'gap-x-[0.27em]']))
    expect(wrapper.find('[data-testid="widget-ticker"]').element.textContent).toBe('USDT')
  })

  it('picks for the amounts that lost digits at 320 dp a size at which they fit, and the smallest for one that fits none', () => {
    expect(step('0.0512', 'ETH', { size: '2x3' })).toBe(SIZES.indexOf('text-base'))
    expect(step('0.0512', 'ETH', { size: '2x2' })).toBe(SIZES.indexOf('text-lg'))
    for (const [amount, currency] of [['88888.88', 'NIM'], ['888888.88', 'USDT'], ['8888888.88', 'USDC']] as const)
      expect(step(amount, currency, { size: '2x3' })).toBe(SIZES.indexOf('text-xs'))
    expect(step('12345.68', 'USDT', { size: '4x1' })).toBe(SIZES.indexOf('text-xs'))
    expect(step('12345.68', 'USDT', { size: '4x1', countdown: undefined, chart: undefined, progress: undefined })).toBe(SIZES.indexOf('text-xl'))
  })

  it('never shows 12 345.68 USDT smaller on 3 × 2 than on 2 × 2', () => {
    expect(step('12345.68', 'USDT', { size: '3x2', countdown: undefined })).toBeLessThanOrEqual(step('12345.68', 'USDT'))
  })

  it('cuts a number too long for the smallest font on its own side, keeping room for the ticker', () => {
    const wrapper = render({ view: view({ size: '2x1', value: { amount: '123456789012345678.12', currency: 'USDT' } }) })
    expect(wrapper.find('[data-testid="widget-value"]').classes()).toContain('text-xs')
    expect(wrapper.find('[data-testid="widget-value"]').attributes('data-cut')).toBe('true')
    expect(wrapper.find('[data-testid="widget-number"]').classes()).toEqual(expect.arrayContaining(['grow', 'basis-[5ch]', 'truncate']))
    expect(wrapper.find('[data-testid="widget-ticker"]').element.textContent).toBe('USDT')
  })

  it('keeps room for three characters of the number beside an 8-letter ticker on 3 × 2 next to a countdown and the tone\'s dot, cutting the ticker with an ellipsis', () => {
    const wrapper = render({ view: view({ size: '3x2', label: undefined, value: { amount: '1234.56', currency: 'SHIBAINU' } }) })
    expect(wrapper.find('[data-testid="widget-countdown"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="widget-value"]').element.previousElementSibling!.classList).toContain('bg-pumpkin')
    expect(wrapper.find('[data-testid="widget-value"]').classes()).toContain('text-xs')
    expect(wrapper.find('[data-testid="widget-value"]').attributes('data-cut')).toBe('true')
    expect(wrapper.find('[data-testid="widget-number"]').classes()).toEqual(expect.arrayContaining(['basis-[5ch]', 'shrink-0', 'truncate']))
    expect(wrapper.find('[data-testid="widget-ticker"]').classes()).toEqual(['min-w-0', 'truncate'])
  })

  it('keeps an amount\'s number on one line, ending it in an ellipsis rather than ever breaking it, and lets the ticker wrap only on 2 × 2', () => {
    const number = (amount: string, currency: string) => render({ view: view({ value: { amount, currency } }) }).find('[data-testid="widget-number"]')
    const crypto = number('1234567890.12', 'USDT')
    expect(crypto.text()).toBe('1\u202F234\u202F567\u202F890.12')
    expect(crypto.classes()).toContain('truncate')
    expect(number('0.05', 'ETH').classes()).toEqual(['whitespace-nowrap'])
    expect(shownValue(render({ view: view({ value: { amount: '1234567890.12', currency: 'USDT' } }) }))).toBe('1\u202F234\u202F567\u202F890.12 USDT')
    expect(number('1234567.89', 'EUR').text()).toBe('€1,234,567.89')
    expect(shownValue(render({ view: view({ value: { amount: '1234567.89', currency: 'EUR' } }) }))).toBe('€1,234,567.89')
    expect(render({ view: view({ value: { text: 'Start a swap' } }) }).find('[data-testid="widget-number"]').exists()).toBe(false)
    expect(value({ value: { amount: '1234567890.12', currency: 'USDT' } })).toContain('flex-wrap')
    for (const size of ['2x1', '4x1', '2x3', '4x4'] as const)
      expect(value({ size, value: { amount: '1234567890.12', currency: 'USDT' } })).not.toContain('flex-wrap')
  })

  it('gives a 2 × 2 card\'s text value two lines, and cuts it on one line elsewhere', () => {
    const square = value({ value: { text: 'Sign in to see your card now' } })
    expect(square).toContain('line-clamp-2')
    expect(square).not.toContain('truncate')
    for (const size of ['2x1', '4x1', '2x3', '4x4'] as const)
      expect(value({ size, value: { text: 'Sign in to see your card now' } })).toContain('truncate')
  })

  it('keeps the countdown within 45% of the value\'s line, or within the side of a 4 × 1 card, cutting its label rather than its time', () => {
    const countdown = { label: 'Deposit window closes in', left: 30 * 3_600_000 }
    for (const [size, room] of [['4x2', 'max-w-[45%]'], ['3x2', 'max-w-[45%]'], ['4x1', 'w-[88px]']] as const) {
      const wrapper = render({ view: view({ size, countdown }) })
      const label = byText(wrapper, 'Deposit window closes in')[0]!
      expect(label.classList).toContain('truncate')
      expect(label.closest(`[class~="${room}"]`)).not.toBeNull()
      expect(byText(wrapper, '30 hr')[0]!.classList).not.toContain('truncate')
    }
  })

  it('cuts a long row value instead of pushing the row off the card, keeping its label and the ›', () => {
    const wrapper = render({ view: view({ size: '4x4', rows: [{ label: 'Code', value: { text: 'ABCD-1234-EFGH-5678-IJKL-MNOP' }, url: 'https://swap.example/code' }, { label: 'Total', value: { text: 'ABCD-1234-EFGH-5678-IJKL-MNOP' } }] }) })
    for (const element of byText(wrapper, 'ABCD-1234-EFGH-5678-IJKL-MNOP'))
      expect([...element.classList]).toEqual(expect.arrayContaining(['min-w-0', 'truncate']))
    expect(byText(wrapper, '›')[0]!.classList).not.toContain('truncate')
    for (const element of [...byText(wrapper, 'Code'), ...byText(wrapper, 'Total')])
      expect([...element.classList]).toEqual(expect.arrayContaining(['shrink-0', 'max-w-[60%]', 'truncate']))
  })

  it('makes every row 42 px tall, links and plain rows alike', () => {
    const wrapper = render({ view: view({ size: '4x4' }) })
    expect(wrapper.find('[data-testid="widget-row-link"]').classes()).toContain('h-[42px]')
    expect(wrapper.find('[data-testid="widget-row"]').classes()).toContain('h-[42px]')
  })
})

describe('over an image', () => {
  it('lays a stronger scrim and darker secondary text and ⋯', () => {
    const wrapper = render({ view: view({ size: '4x4', background: IMAGE }) })
    expect(wrapper.find('[data-testid="widget-background-scrim"]').classes()).toContain('bg-white/85')
    for (const text of ['Waiting for your deposit', 'for about 1,234 NIM', 'You send'])
      expect(byText(wrapper, text)[0]!.closest('.text-space\\/80')).not.toBeNull()
    expect(byText(render({ view: view({ size: '4x4', background: IMAGE, reconnect: true }) }), 'Open to reconnect')[0]!.closest('.text-space\\/80')).not.toBeNull()
    expect(wrapper.find('[data-testid="widget-menu"]').classes()).toContain('text-space/60')
  })

  it('keeps today\'s lighter text without one, or when the image cannot be drawn', async () => {
    const backgrounds: WidgetView['background'][] = [undefined, { kind: 'chart', chart: { kind: 'line', points: [1, 2] } }]
    for (const background of backgrounds) {
      const wrapper = render({ view: view({ size: '4x1', background }) })
      expect(byText(wrapper, 'for about 1,234 NIM')[0]!.classList).toContain('text-space/60')
      expect(wrapper.find('[data-testid="widget-menu"]').classes()).toContain('text-space/40')
    }
    const broken = render({ view: view({ size: '4x1', background: IMAGE }) })
    await broken.find('[data-testid="widget-background"] img').trigger('error')
    expect(byText(broken, 'for about 1,234 NIM')[0]!.classList).toContain('text-space/60')
  })
})

describe('for screen readers', () => {
  const label = (extra: Partial<WidgetView>, preview = false) => {
    const wrapper = render({ view: view(extra), preview })
    return preview ? wrapper.attributes('aria-label') : wrapper.find('[data-testid="widget-open"]').attributes('aria-label')
  }

  it.each(['2x1', '4x1', '2x2', '2x3', '4x4'] as const)('hides what a %s card paints, so it is read once, but never a control', (size) => {
    const cardLabel = label({ size, staleSince: Date.now() - 60_000 })
    for (const url of ['https://swap.example/?swap=abc', undefined]) {
      const wrapper = render({ view: view({ size, url, staleSince: Date.now() - 60_000 }) })
      const walker = document.createTreeWalker(wrapper.element, NodeFilter.SHOW_TEXT)
      const exposed: string[] = []
      while (walker.nextNode()) {
        const text = walker.currentNode
        if (text.textContent!.trim() && !text.parentElement!.closest('[aria-hidden="true"], button'))
          exposed.push(text.textContent!.trim())
      }
      // With the card's button, the button carries the label; without it, the label is the one text a screen reader reaches.
      expect(exposed).toEqual(url ? [] : [cardLabel])
      for (const control of wrapper.findAll('button'))
        expect(control.element.closest('[aria-hidden="true"]')).toBeNull()
    }
  })

  it('names everything a 4 × 4 card shows, starting with what it shows first', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 27, 16, 0))
    expect(label({ size: '4x4', widgetName: 'Swap status' }))
      .toBe('Swap: Swap status, Needs attention, Waiting for your deposit, 0.05 ETH, for about 1,234 NIM, Deposit window: 23 min, 25% done, You send: 0.05 ETH')
    expect(label({ size: '4x4', widgetName: 'Swap status', staleSince: new Date(2026, 10, 27, 14, 5).getTime() }))
      .toBe('Swap: Swap status, Needs attention, Waiting for your deposit, 0.05 ETH, Deposit window: 23 min, 25% done, You send: 0.05 ETH, Not updated since 2:05 PM')
    expect(label({ size: '4x4', widgetName: 'Swap status', reconnect: true }))
      .toBe('Swap: Swap status, Needs attention, Waiting for your deposit, 0.05 ETH, Deposit window: 23 min, 25% done, You send: 0.05 ETH, Open to reconnect')
  })

  it('leaves out what a shape does not show, and a row link that is read as its own button', () => {
    expect(label({ size: '2x1' })).toBe('Swap: Needs attention, Waiting for your deposit, 0.05 ETH')
    expect(label({ size: '3x1' })).toBe('Swap: Needs attention, Waiting for your deposit, 0.05 ETH, for about 1,234 NIM')
    expect(label({ size: '2x2' })).toBe('Swap: Needs attention, Waiting for your deposit, 0.05 ETH, 25% done')
    expect(label({ size: '4x1', chart: undefined })).toBe('Swap: Needs attention, Waiting for your deposit, 0.05 ETH, for about 1,234 NIM, Deposit window: 23 min, 25% done')
    expect(label({ size: '4x1' })).toBe('Swap: Needs attention, Waiting for your deposit, 0.05 ETH, for about 1,234 NIM, Deposit window: 23 min')
    expect(label({ size: '4x4' }, true)).toBe('Swap: Needs attention, Waiting for your deposit, 0.05 ETH, for about 1,234 NIM, Deposit window: 23 min, 25% done, You send: 0.05 ETH, Order: #12')
  })

  it.each([['positive', 'Good'], ['negative', 'Problem']] as const)('says a %s tone as "%s", and nothing for a neutral one', (tone, word) => {
    expect(label({ tone, label: undefined, info: undefined, progress: undefined })).toBe(`Swap: ${word}, 0.05 ETH`)
    expect(label({ tone: 'neutral', label: undefined, info: undefined, progress: undefined })).toBe('Swap: 0.05 ETH')
  })

  it('lets translators reorder and punctuate the whole label', () => {
    Object.assign(translations, {
      '{name}: {details}': '{details} ({name})',
      '{list}, {item}': '{list} · {item}',
      '{label}: {value}': '{value} {label}',
      '{percent} done': '{percent} erledigt',
      'Needs attention': 'Wartet auf dich',
    })
    expect(label({ size: '4x1', chart: undefined, widgetName: 'Swap-Status' })).toBe('Swap-Status · Wartet auf dich · Waiting for your deposit · 0.05 ETH · for about 1,234 NIM · 23 min Deposit window · 25% erledigt (Swap)')
  })

  it('names the widget and its Mini App on the menu button, which opens a dialog', () => {
    const menu = (extra: Partial<WidgetView>) => render({ view: view(extra) }).find('[data-testid="widget-menu"]')
    expect(menu({ widgetName: 'Swap status' }).attributes('aria-label')).toBe('More actions for Swap status (Swap)')
    expect(menu({ size: '2x1' }).attributes('aria-label')).toBe('More actions for Swap')
    expect(menu({}).attributes('aria-label')).toBe('More actions for Swap')
    expect(menu({}).attributes('aria-haspopup')).toBe('dialog')
  })

  it('leaves the progress bar and the › of row links to the card\'s label', () => {
    const wrapper = render({ view: view({ size: '4x4' }) })
    const bar = wrapper.find('[data-testid="widget-progress"]').element.parentElement!
    expect(bar.getAttribute('aria-hidden')).toBe('true')
    expect(bar.hasAttribute('role')).toBe(false)
    const chevron = byText(wrapper, '›')[0]!
    expect(chevron.getAttribute('aria-hidden')).toBe('true')
    expect(chevron.closest('[data-testid="widget-row-link"]')).not.toBeNull()
  })

  it('lets right-to-left Mini App text set its own direction, so a cut keeps its beginning', () => {
    const wrapper = render({ view: view({ size: '4x4', countdown: { label: 'Deposit window', left: 30 * 60_000 }, rows: [{ label: 'You send', value: { text: 'שלום' } }, { label: 'Order', value: { text: '#12' }, url: 'https://swap.example/orders/12' }] }) })
    for (const text of ['Swap', 'Waiting for your deposit', 'for about 1,234 NIM', 'Deposit window', 'You send', 'שלום', 'Order', '#12'])
      expect(byText(wrapper, text).map(el => el.getAttribute('dir'))).toEqual(['auto'])
    expect(wrapper.find('[data-testid="widget-value"]').attributes('dir')).toBe('auto')
    expect(byText(render({ view: view({ size: '2x1' }) }), 'Swap')[0]!.getAttribute('dir')).toBe('auto')
  })
})

describe('by shape', () => {
  const PLAIN: Partial<WidgetView> = { label: 'NIM to USDT', value: { amount: '0.0024', currency: 'USD' }, info: '+3.1% today', tone: 'neutral', progress: undefined, countdown: undefined, rows: [], chart: undefined }
  const ROWS: WidgetView['rows'] = [
    { label: '500 NIM → USDT', value: { amount: '1.2', currency: 'USD' } },
    { label: '20 USDT → NIM', value: { amount: '8333', currency: 'NIM' } },
    { label: 'NIM → BTC', value: { amount: '0.00004', currency: 'BTC' } },
  ]
  const CHART: WidgetView['chart'] = { kind: 'line', points: [1, 3, 2, 4] }
  // A waiting swap, as swap-mini-app/shared/widget.ts sends it.
  const SWAP: Partial<WidgetView> = {
    label: 'Waiting for your deposit',
    value: { amount: '0.05', currency: 'ETH' },
    info: 'for about 1,234.5 NIM',
    tone: 'attention',
    progress: 0.1,
    countdown: { label: 'Deposit window', until: Date.now() + 29.5 * 60_000 },
    rows: [
      { label: 'You send', value: { amount: '0.05', currency: 'ETH' } },
      { label: 'You receive', value: { amount: '1234.5', currency: 'NIM' } },
      { label: 'Partner', value: { text: 'ChangeNOW' } },
    ],
    chart: undefined,
  }

  function drawn(shape: WidgetShape, extra: Partial<WidgetView>, rowHeight = 100) {
    const wrapper = mount(MiniAppWidget, { props: { view: view(extra), shape, rowHeight }, global: { mocks: { $t: translate } } })
    const has = (testid: string) => wrapper.find(`[data-testid="${testid}"]`).exists()
    return {
      wrapper,
      parts: {
        value: has('widget-value'),
        info: has('widget-info'),
        chart: has('widget-chart'),
        progress: has('widget-progress'),
        countdown: has('widget-countdown'),
        rows: wrapper.findAll('[data-testid="widget-row"], [data-testid="widget-row-link"]').length,
      },
      label: wrapper.find('[data-testid="widget-open"]').attributes('aria-label'),
    }
  }

  it('2x1: the value, without info, chart or rows', () => {
    expect(drawn('2x1', { ...PLAIN, rows: ROWS, chart: CHART }).parts).toMatchObject({ value: true, info: false, chart: false, rows: 0 })
  })

  it('3x1: the value and info', () => {
    expect(drawn('3x1', { ...PLAIN, rows: ROWS, chart: CHART }).parts).toMatchObject({ value: true, info: true, chart: false, rows: 0 })
  })

  it('4x1: a small chart, or else the progress bar', () => {
    expect(drawn('4x1', { ...PLAIN, chart: CHART, progress: 0.5 }).parts).toMatchObject({ value: true, info: true, chart: true, progress: false })
    expect(drawn('4x1', { ...PLAIN, progress: 0.5 }).parts).toMatchObject({ value: true, info: true, chart: false, progress: true })
  })

  it('2x2: the chart and the value', () => {
    expect(drawn('2x2', { ...PLAIN, chart: CHART, rows: ROWS }).parts).toMatchObject({ value: true, chart: true, rows: 0 })
  })

  it('4x2 with rows and a chart: the chart, without rows', () => {
    expect(drawn('4x2', { ...PLAIN, chart: CHART, rows: ROWS }).parts).toMatchObject({ value: true, chart: true, rows: 0 })
  })

  it('4x3 with 3 rows and a chart: the chart and 2 rows', () => {
    expect(drawn('4x3', { ...PLAIN, chart: CHART, rows: ROWS }).parts).toMatchObject({ chart: true, rows: 2 })
  })

  it('4x4 with 3 rows and a chart: the chart and 3 rows', () => {
    expect(drawn('4x4', { ...PLAIN, chart: CHART, rows: ROWS }).parts).toMatchObject({ chart: true, rows: 3 })
  })

  it('2x3 with rows and no chart: 3 rows', () => {
    expect(drawn('2x3', { ...PLAIN, rows: ROWS }).parts).toMatchObject({ chart: false, rows: 3 })
  })

  describe('swap\'s widget', () => {
    it('4x1: the value, info and countdown', () => {
      const { parts, label } = drawn('4x1', SWAP)
      expect(parts).toMatchObject({ value: true, info: true, countdown: true, rows: 0 })
      expect(label).toBe('Swap: Needs attention, Waiting for your deposit, 0.05 ETH, for about 1,234.5 NIM, Deposit window: 29 min, 10% done')
    })

    it('4x2: the progress bar and 2 rows on a phone\'s rows, and 1 row on shorter ones', () => {
      expect(drawn('4x2', SWAP, 112.3).parts).toMatchObject({ progress: true, rows: 2 })
      const short = drawn('4x2', SWAP, 103)
      expect(short.parts).toMatchObject({ progress: true, rows: 1 })
      expect(short.label).toContain('You send: 0.05 ETH')
      expect(short.label).not.toContain('You receive')
    })

    it('4x3: the progress bar and every row', () => {
      expect(drawn('4x3', SWAP).parts).toMatchObject({ progress: true, rows: 3 })
    })

    it('2x1: reads out only the label and value it draws', () => {
      expect(drawn('2x1', SWAP).label).toBe('Swap: Needs attention, Waiting for your deposit, 0.05 ETH')
    })
  })
})

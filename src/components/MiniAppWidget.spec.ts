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
    size: 'small',
    sizes: ['small', 'medium', 'large', 'icon'],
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
  return mount(MiniAppWidget, { props, global: { mocks: { $t: translate } } })
}

/** The elements whose own text is `text`. */
function byText(wrapper: ReturnType<typeof render>, text: string) {
  return [...wrapper.element.querySelectorAll('*')].filter(el => [...el.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent!.trim() === text))
}

const IMAGE = { kind: 'image', src: 'data:image/png;base64,AAAA' } as const

function click(element: Element, detail: number) {
  element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }))
}

describe('the Mini App\'s icon', () => {
  it.each(['icon', 'medium'] as const)('loads without cookies on a %s widget, and shows the generic icon when the site does not allow that', async (size) => {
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
    const wrapper = render({ view: view({ size: 'medium', background: IMAGE }) })
    const background = wrapper.find('[data-testid="widget-background"]')
    expect(background.attributes('aria-hidden')).toBe('true')
    expect(background.find('img').attributes('src')).toBe(IMAGE.src)
    expect(background.find('img').classes()).toContain('object-cover')
    expect(wrapper.find('[data-testid="widget-background-scrim"]').exists()).toBe(true)
  })

  it('hides an image the device cannot draw, rather than a broken one', async () => {
    const wrapper = render({ view: view({ size: 'medium', background: IMAGE }) })
    await wrapper.find('[data-testid="widget-background"] img').trigger('error')
    expect(wrapper.find('[data-testid="widget-background"]').exists()).toBe(false)
  })

  it('draws a chart faintly, with no scrim', () => {
    const wrapper = render({ view: view({ size: 'medium', background: { kind: 'chart', chart: { kind: 'line', points: [1, 2, 3] } } }) })
    const background = wrapper.find('[data-testid="widget-background"]')
    expect(background.attributes('aria-hidden')).toBe('true')
    expect(background.find('svg').exists()).toBe(true)
    expect(wrapper.find('[data-testid="widget-background-scrim"]').exists()).toBe(false)
  })

  it('draws none on an icon', () => {
    const wrapper = render({ view: view({ size: 'icon', background: IMAGE }) })
    expect(wrapper.find('[data-testid="widget-background"]').exists()).toBe(false)
  })
})

describe('miniAppWidget', () => {
  it('shows label, value and info on small, without the medium and large extras', () => {
    const text = render({ view: view() }).text()
    expect(text).toContain('Swap')
    expect(text).toContain('Waiting for your deposit')
    expect(text).toContain('0.05 ETH')
    expect(text).toContain('for about 1,234 NIM')
    expect(text).not.toContain('23 min')
    expect(text).not.toContain('You send')
  })

  it('adds the countdown and the progress bar on medium', () => {
    const wrapper = render({ view: view({ size: 'medium' }) })
    expect(wrapper.text()).toContain('Deposit window')
    expect(wrapper.text()).toContain('23 min')
    expect(wrapper.find('[data-testid="widget-progress"]').attributes('style')).toContain('width: 25%')
    expect(wrapper.text()).not.toContain('You send')
  })

  it('adds rows on large, and a row with a link opens it', async () => {
    const wrapper = render({ view: view({ size: 'large' }) })
    expect(wrapper.text()).toContain('You send')
    expect(wrapper.find('[data-testid="widget-chart"]').exists()).toBe(false)
    await wrapper.find('[data-testid="widget-row-link"]').trigger('click')
    expect(wrapper.emitted('open')).toEqual([['https://swap.example/orders/12']])
  })

  it('draws the chart on large when there are no rows', () => {
    expect(render({ view: view({ size: 'large', rows: [] }) }).find('[data-testid="widget-chart"] polyline').exists()).toBe(true)
    expect(render({ view: view({ size: 'large', rows: [], chart: { kind: 'bars', points: [1, 2] } }) }).findAll('[data-testid="widget-chart"] rect')).toHaveLength(2)
  })

  it('shows only the icon, the name and the tone dot on icon', () => {
    const wrapper = render({ view: view({ size: 'icon' }) })
    expect(wrapper.text()).toBe('Swap')
    expect(wrapper.find('.bg-pumpkin').exists()).toBe(true)
  })

  it('formats fiat as money and crypto with its ticker', () => {
    expect(render({ view: view({ value: { amount: '0.000317', currency: 'EUR' } }) }).text()).toContain('€0.000317')
    expect(render({ view: view({ value: { amount: '12500.5', currency: 'NIM' } }) }).text()).toContain('12\u202F500.5 NIM')
  })

  it('opens the widget URL on tap and the menu from ⋯', async () => {
    const wrapper = render({ view: view() })
    await wrapper.find('[data-testid="widget-open"]').trigger('click')
    await wrapper.find('[data-testid="widget-menu"]').trigger('click')
    expect(wrapper.emitted('open')).toEqual([['https://swap.example/?swap=abc']])
    expect(wrapper.emitted('menu')).toHaveLength(1)
  })

  it('is a picture with the card\'s label as a gallery preview, which cannot be opened and has no menu', async () => {
    const wrapper = render({ view: view(), preview: true })
    expect(wrapper.attributes('role')).toBe('img')
    expect(wrapper.attributes('aria-label')).toBe('Swap: Needs attention, Waiting for your deposit, 0.05 ETH, for about 1,234 NIM')
    expect(wrapper.find('button').exists()).toBe(false)
    expect(wrapper.find('.sr-only').exists()).toBe(false)
    expect(render({ view: view() }).attributes('role')).toBeUndefined()
  })

  it('writes a crypto amount\'s decimals the way the user\'s language does, keeping Nimiq Pay\'s grouping and every digit', () => {
    const text = (amount: string, currency: string) => render({ view: view({ value: { amount, currency } }) }).text()
    app.language = 'de'
    try {
      expect(text('0.05', 'ETH')).toContain('0,05 ETH')
      expect(text('12500.5', 'NIM')).toContain('12\u202F500,5 NIM')
      expect(text('0.000000001', 'ETH')).toContain('0,000000001 ETH')
      expect(text('1234.5', 'EUR')).toContain('1.234,50')
    }
    finally {
      app.language = 'en'
    }
    expect(text('0.05', 'ETH')).toContain('0.05 ETH')
  })

  it('keeps every digit of a tiny crypto amount', () => {
    expect(render({ view: view({ value: { amount: '0.000000001', currency: 'ETH' } }) }).text()).toContain('0.000000001 ETH')
  })

  it('shows the tone dot before the value when there is no label', () => {
    const wrapper = render({ view: view({ label: '' }) })
    expect(wrapper.find('[data-testid="widget-label"]').exists()).toBe(false)
    const html = wrapper.html()
    expect(html.indexOf('bg-pumpkin')).toBeGreaterThan(-1)
    expect(html.indexOf('bg-pumpkin')).toBeLessThan(html.indexOf('data-testid="widget-value"'))
  })

  it('draws no dot for the neutral tone', () => {
    for (const size of ['icon', 'small'] as const) {
      expect(render({ view: view({ size, tone: 'attention' }) }).findAll('span.rounded-full').length).toBeGreaterThan(0)
      expect(render({ view: view({ size, tone: 'neutral' }) }).findAll('span.rounded-full')).toHaveLength(0)
    }
  })

  it('opens the menu on a long press or the context menu on every size, without opening the Mini App', async () => {
    vi.useFakeTimers()
    for (const size of ['icon', 'small', 'medium', 'large'] as const) {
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
    expect(card.find('.sr-only').text()).toBe('Swap: Needs attention, Waiting for your deposit, 0.05 ETH, for about 1,234 NIM')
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

  it('opens no menu on a long press or the context menu as a gallery preview', async () => {
    vi.useFakeTimers()
    const wrapper = render({ view: view(), preview: true })
    await flushPromises()
    wrapper.element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    wrapper.element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(500)
    expect(wrapper.emitted('menu')).toBeUndefined()
  })

  it('draws the icon size as a bare app icon whose menu shows only on keyboard focus', () => {
    const icon = render({ view: view({ size: 'icon' }) })
    expect(icon.classes()).not.toContain('bg-white')
    expect(icon.find('[data-testid="widget-menu"]').classes()).toEqual(expect.arrayContaining(['opacity-0', 'pointer-events-none', 'focus-visible:opacity-100', 'focus-visible:pointer-events-auto']))
    expect(render({ view: view({ size: 'small' }) }).classes()).toContain('bg-white')
  })

  it('asks to reconnect when the server wants a new token, without a stale note', () => {
    const text = render({ view: view({ size: 'medium', reconnect: true }) }).text()
    expect(text).toContain('Open to reconnect')
    expect(text).not.toContain('Not updated')
  })

  it('holds a demo\'s countdown still', () => {
    expect(render({ view: view({ size: 'medium', countdown: { label: 'Deposit window', left: 1_740_000 } }), preview: true }).text()).toContain('29 min')
  })

  it('hides the progress bar on small and an expired countdown on medium', () => {
    expect(render({ view: view() }).find('[data-testid="widget-progress"]').exists()).toBe(false)
    const expired = render({ view: view({ size: 'medium', countdown: { label: 'Deposit window', until: Date.now() - 1000 } }) })
    expect(expired.text()).not.toContain('Deposit window')
  })

  it('turns row links into plain rows as a preview', () => {
    const wrapper = render({ view: view({ size: 'large' }), preview: true })
    expect(wrapper.find('[data-testid="widget-row-link"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Order')
  })

  it('lets taps on plain rows reach the card button, and only row links take their own', () => {
    const wrapper = render({ view: view({ size: 'large' }) })
    expect(wrapper.find('[data-testid="widget-rows"]').classes()).toContain('pointer-events-none')
    expect(wrapper.find('[data-testid="widget-row-link"]').classes()).toContain('pointer-events-auto')
  })

  it('scales bars from zero and lines from their lowest point', () => {
    const bars = render({ view: view({ size: 'large', rows: [], chart: { kind: 'bars', points: [5, 6] } }) }).findAll('[data-testid="widget-chart"] rect')
    expect(Number(bars[0]!.attributes('height'))).toBeGreaterThan(20)
    expect(render({ view: view({ size: 'large', rows: [] }) }).find('polyline').attributes('points')).toMatch(/^0,30 /)
  })

  it('truncates long texts', () => {
    const wrapper = render({ view: view({ label: 'W'.repeat(24) }) })
    expect(wrapper.find('[data-testid="widget-label"]').classes()).toEqual(expect.arrayContaining(['truncate', 'min-w-0']))
  })

  it('spreads a small card\'s lines over its height, with text values a size smaller', () => {
    const small = render({ view: view({ size: 'small', value: { text: 'Start a swap' } }) })
    expect(small.classes()).toContain('justify-between')
    expect(small.find('[data-testid="widget-value"]').classes()).toContain('text-xl')
    expect(render({ view: view({ size: 'small' }) }).find('[data-testid="widget-value"]').classes()).toContain('text-2xl')
    expect(render({ view: view({ size: 'medium', value: { text: 'Start a swap' } }) }).classes()).not.toContain('justify-between')
  })

  it('spans its size in the four-column grid', () => {
    expect(render({ view: view({ size: 'icon' }) }).classes()).toContain('col-span-1')
    expect(render({ view: view({ size: 'small' }) }).classes()).toEqual(expect.arrayContaining(['col-span-2', 'row-span-2']))
    expect(render({ view: view({ size: 'large' }) }).classes()).toContain('col-span-4')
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
    const steps = amounts.map(([amount, currency]) => step(amount, currency))
    expect(steps[0]).toBe(0)
    expect(steps.at(-1)).toBe(SIZES.length - 1)
    expect(steps).toEqual([...steps].sort((a, b) => a - b))
  })

  it('counts the widest currencies, so MX$100.00 steps down where EUR 100 does not need to', () => {
    expect(step('100', 'MXN')).toBeGreaterThan(step('100', 'EUR'))
  })

  it('gives the tone\'s dot room when it sits beside the value, so MX$100.00 still fits a small card at 320 dp', () => {
    const withDot = { label: undefined, tone: 'attention' } as const
    expect(step('100', 'MXN', withDot)).toBeGreaterThan(step('100', 'MXN'))
    expect(step('100', 'MXN', { ...withDot, tone: 'neutral' })).toBe(step('100', 'MXN'))
    expect(step('1234567.12', 'USDT', withDot)).toBeGreaterThan(step('1234567.12', 'USDT'))
  })

  it('steps a medium card\'s amount down like a small card\'s next to a countdown, and only for a number over twice as long without one', () => {
    expect(step('1234567.12', 'USDT', { size: 'medium' })).toBe(step('1234567.12', 'USDT'))
    const wide = { size: 'medium', countdown: undefined } as const
    expect(step('1234567890.12', 'USDT', wide)).toBe(0)
    expect(step('999999999999', 'NIM', wide)).toBeLessThan(step('999999999999', 'NIM'))
    expect(step('999999999999999999.99', 'NIM', wide)).toBeGreaterThan(0)
    expect(step('999999999999999999.99', 'NIM', { ...wide, size: 'large' })).toBe(step('999999999999999999.99', 'NIM', wide))
  })

  it('keeps an amount\'s number on one line, ending it in an ellipsis rather than ever breaking it, and lets only the ticker wrap', () => {
    const number = (amount: string, currency: string) => render({ view: view({ value: { amount, currency } }) }).find('[data-testid="widget-number"]')
    const crypto = number('1234567890.12', 'USDT')
    expect(crypto.text()).toBe('1\u202F234\u202F567\u202F890.12')
    expect(crypto.classes()).toEqual(expect.arrayContaining(['inline-block', 'max-w-full', 'truncate']))
    expect(crypto.element.parentElement!.textContent).toBe('1\u202F234\u202F567\u202F890.12 USDT')
    expect(number('1234567.89', 'EUR').text()).toBe('€1,234,567.89')
    expect(number('1234567.89', 'EUR').element.parentElement!.textContent).toBe('€1,234,567.89')
    expect(render({ view: view({ value: { text: 'Start a swap' } }) }).find('[data-testid="widget-number"]').exists()).toBe(false)
  })

  it('gives a small card\'s text value two lines, and cuts it on one line elsewhere', () => {
    const small = value({ value: { text: 'Sign in to see your card now' } })
    expect(small).toContain('line-clamp-2')
    expect(small).not.toContain('truncate')
    expect(value({ size: 'medium', value: { text: 'Sign in to see your card now' } })).toContain('truncate')
  })

  it('keeps the countdown within 45% of the line, cutting its label rather than its time', () => {
    const wrapper = render({ view: view({ size: 'medium', countdown: { label: 'Deposit window closes in', left: 30 * 3_600_000 } }) })
    const label = byText(wrapper, 'Deposit window closes in')[0]!
    expect(label.classList).toContain('truncate')
    expect(label.parentElement!.classList).toContain('max-w-[45%]')
    expect(byText(wrapper, '30 hr')[0]!.classList).not.toContain('truncate')
  })

  it('cuts a long row value instead of pushing the row off the card, keeping its label and the ›', () => {
    const wrapper = render({ view: view({ size: 'large', rows: [{ label: 'Code', value: { text: 'ABCD-1234-EFGH-5678-IJKL-MNOP' }, url: 'https://swap.example/code' }, { label: 'Total', value: { text: 'ABCD-1234-EFGH-5678-IJKL-MNOP' } }] }) })
    for (const element of byText(wrapper, 'ABCD-1234-EFGH-5678-IJKL-MNOP'))
      expect([...element.classList]).toEqual(expect.arrayContaining(['min-w-0', 'truncate']))
    expect(byText(wrapper, '›')[0]!.classList).not.toContain('truncate')
    for (const element of [...byText(wrapper, 'Code'), ...byText(wrapper, 'Total')])
      expect([...element.classList]).toEqual(expect.arrayContaining(['shrink-0', 'max-w-[60%]', 'truncate']))
  })

  it('makes every row at least 44 px tall, links and plain rows alike', () => {
    const wrapper = render({ view: view({ size: 'large' }) })
    expect(wrapper.find('[data-testid="widget-row-link"]').classes()).toContain('min-h-11')
    expect(byText(wrapper, 'You send')[0]!.parentElement!.classList).toContain('min-h-11')
  })
})

describe('over an image', () => {
  it('lays a stronger scrim and darker secondary text and ⋯', () => {
    const wrapper = render({ view: view({ size: 'large', background: IMAGE, reconnect: true }) })
    expect(wrapper.find('[data-testid="widget-background-scrim"]').classes()).toContain('bg-white/85')
    for (const text of ['Waiting for your deposit', 'for about 1,234 NIM', 'You send', 'Open to reconnect'])
      expect(byText(wrapper, text)[0]!.closest('.text-space\\/80')).not.toBeNull()
    expect(wrapper.find('[data-testid="widget-menu"]').classes()).toContain('text-space/60')
  })

  it('keeps today\'s lighter text without one, or when the image cannot be drawn', async () => {
    const backgrounds: WidgetView['background'][] = [undefined, { kind: 'chart', chart: { kind: 'line', points: [1, 2] } }]
    for (const background of backgrounds) {
      const wrapper = render({ view: view({ size: 'medium', background }) })
      expect(byText(wrapper, 'for about 1,234 NIM')[0]!.classList).toContain('text-space/60')
      expect(wrapper.find('[data-testid="widget-menu"]').classes()).toContain('text-space/40')
    }
    const broken = render({ view: view({ size: 'medium', background: IMAGE }) })
    await broken.find('[data-testid="widget-background"] img').trigger('error')
    expect(byText(broken, 'for about 1,234 NIM')[0]!.classList).toContain('text-space/60')
  })
})

describe('for screen readers', () => {
  const label = (extra: Partial<WidgetView>, preview = false) => {
    const wrapper = render({ view: view(extra), preview })
    return preview ? wrapper.attributes('aria-label') : wrapper.find('[data-testid="widget-open"]').attributes('aria-label')
  }

  it.each(['icon', 'small', 'medium', 'large'] as const)('hides what a %s card paints, so it is read once, but never a control', (size) => {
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

  it('names everything a large card shows, starting with what it shows first', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 27, 16, 0))
    expect(label({ size: 'large', widgetName: 'Swap status', staleSince: new Date(2026, 10, 27, 14, 5).getTime() }))
      .toBe('Swap: Swap status, Needs attention, Waiting for your deposit, 0.05 ETH, for about 1,234 NIM, Deposit window: 23 min, 25% done, You send: 0.05 ETH, Not updated since 2:05 PM')
    expect(label({ size: 'large', widgetName: 'Swap status', reconnect: true }))
      .toBe('Swap: Swap status, Needs attention, Waiting for your deposit, 0.05 ETH, for about 1,234 NIM, Deposit window: 23 min, 25% done, You send: 0.05 ETH, Open to reconnect')
  })

  it('leaves out what a size does not show, and a row link that is read as its own button', () => {
    expect(label({ size: 'small' })).toBe('Swap: Needs attention, Waiting for your deposit, 0.05 ETH, for about 1,234 NIM')
    expect(label({ size: 'icon' })).toBe('Swap: Needs attention, Waiting for your deposit, 0.05 ETH, for about 1,234 NIM')
    expect(label({ size: 'medium' })).toBe('Swap: Needs attention, Waiting for your deposit, 0.05 ETH, for about 1,234 NIM, Deposit window: 23 min, 25% done')
    expect(label({ size: 'large' }, true)).toBe('Swap: Needs attention, Waiting for your deposit, 0.05 ETH, for about 1,234 NIM, Deposit window: 23 min, 25% done, You send: 0.05 ETH, Order: #12')
  })

  it.each([['positive', 'Good'], ['negative', 'Problem']] as const)('says a %s tone as "%s", and nothing for a neutral one', (tone, word) => {
    expect(label({ tone, label: undefined, info: undefined })).toBe(`Swap: ${word}, 0.05 ETH`)
    expect(label({ tone: 'neutral', label: undefined, info: undefined })).toBe('Swap: 0.05 ETH')
  })

  it('lets translators reorder and punctuate the whole label', () => {
    Object.assign(translations, {
      '{name}: {details}': '{details} ({name})',
      '{list}, {item}': '{list} · {item}',
      '{label}: {value}': '{value} {label}',
      '{percent} done': '{percent} erledigt',
      'Needs attention': 'Wartet auf dich',
    })
    expect(label({ size: 'medium', widgetName: 'Swap-Status' })).toBe('Swap-Status · Wartet auf dich · Waiting for your deposit · 0.05 ETH · for about 1,234 NIM · 23 min Deposit window · 25% erledigt (Swap)')
  })

  it('names the widget and its Mini App on the menu button, which opens a dialog', () => {
    const menu = (extra: Partial<WidgetView>) => render({ view: view(extra) }).find('[data-testid="widget-menu"]')
    expect(menu({ widgetName: 'Swap status' }).attributes('aria-label')).toBe('More actions for Swap status (Swap)')
    expect(menu({ size: 'icon' }).attributes('aria-label')).toBe('More actions for Swap')
    expect(menu({}).attributes('aria-label')).toBe('More actions for Swap')
    expect(menu({}).attributes('aria-haspopup')).toBe('dialog')
  })

  it('leaves the progress bar and the › of row links to the card\'s label', () => {
    const wrapper = render({ view: view({ size: 'large' }) })
    const bar = wrapper.find('[data-testid="widget-progress"]').element.parentElement!
    expect(bar.getAttribute('aria-hidden')).toBe('true')
    expect(bar.hasAttribute('role')).toBe(false)
    const chevron = byText(wrapper, '›')[0]!
    expect(chevron.getAttribute('aria-hidden')).toBe('true')
    expect(chevron.closest('[data-testid="widget-row-link"]')).not.toBeNull()
  })

  it('lets right-to-left Mini App text set its own direction, so a cut keeps its beginning', () => {
    const wrapper = render({ view: view({ size: 'large', countdown: { label: 'Deposit window', left: 30 * 60_000 }, rows: [{ label: 'You send', value: { text: 'שלום' } }, { label: 'Order', value: { text: '#12' }, url: 'https://swap.example/orders/12' }] }) })
    for (const text of ['Swap', 'Waiting for your deposit', 'for about 1,234 NIM', 'Deposit window', 'You send', 'שלום', 'Order', '#12'])
      expect(byText(wrapper, text).map(el => el.getAttribute('dir'))).toEqual(['auto'])
    expect(wrapper.find('[data-testid="widget-value"]').attributes('dir')).toBe('auto')
    expect(byText(render({ view: view({ size: 'icon' }) }), 'Swap')[0]!.getAttribute('dir')).toBe('auto')
  })
})

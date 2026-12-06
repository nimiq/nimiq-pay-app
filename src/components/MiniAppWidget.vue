<script setup lang="ts">
import type { WidgetShape, WidgetValue } from '@/lib/mini-app-widgets'
import type { WidgetView } from '@/stores/mini-app-widgets'
import { FormattableNumber } from '@nimiq/utils'
import { onLongPress, useNow } from '@vueuse/core'
import { computed, ref, useTemplateRef } from 'vue'
import HorizontalEllipsisIcon from '@/components/icons/horizontal-ellipsis.vue'
import { useFormatTime } from '@/composables/useTime'
import { i18n } from '@/i18n/i18n-setup'
import { WIDGET_ICON_ATTRS } from '@/lib/mini-app-icons'
import { shapeSize } from '@/lib/mini-app-widgets'
import { useApp } from '@/stores/app'

const { view, shape, rowHeight, preview = false } = defineProps<{
  view: WidgetView
  shape: WidgetShape
  /** The grid's row pitch in px: a card `h` rows high is `h × rowHeight − 10` px tall. */
  rowHeight: number
  preview?: boolean
}>()

const emit = defineEmits<{
  (e: 'open', url: string): void
  (e: 'menu'): void
}>()

const app = useApp()
const now = useNow({ interval: 30_000 })

// Intl formats any three-letter code as money, crypto tickers included, so only ISO 4217 codes count as fiat.
const FIAT_CODES = new Set(typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('currency') : ['USD', 'EUR', 'CRC', 'GMD'])
const TONE_DOT = { neutral: '', positive: 'bg-mint', attention: 'bg-pumpkin', negative: 'bg-cherry' } as const
const TONE_WORD = { neutral: () => undefined, positive: () => i18n.t('Good') /* Status of a widget, read out by screen readers */, attention: () => i18n.t('Needs attention') /* Status of a widget, read out by screen readers */, negative: () => i18n.t('Problem') /* Status of a widget, read out by screen readers */ } as const
const AMOUNT_STEPS = [
  { size: 'text-2xl', px: 24, wrapsOnSquare: false },
  { size: 'text-xl', px: 20, wrapsOnSquare: false },
  { size: 'text-lg', px: 18, wrapsOnSquare: true },
  { size: 'text-base', px: 16, wrapsOnSquare: true },
  { size: 'text-sm', px: 14, wrapsOnSquare: true },
  { size: 'text-xs', px: 12, wrapsOnSquare: true },
] as const
// Measured in Mulish 700 with the widest glyphs (MX$, a trailing €, USDT, USDC, MATIC, NIM, ETH, BTC, WBTC): every amount and every number of a length is at most this many em wide, and a typical amount about 0.54 em a character.
const amountEm = (chars: number) => 0.89 + 0.54 * chars
const numberEm = (chars: number) => 0.86 + 0.515 * chars
const typicalAmountEm = (chars: number) => 0.54 * chars
// At 320 dp, the narrowest phone, a card w columns wide has 74 × w − 42 px inside its padding.
const VALUE_PX = { column: 74, inset: 42, stripIcon: 52, stripSide: 100, countdownShare: 0.45, countdownGap: 12, dot: 18 } as const
const FIRST_STEP = { compact: 2, strip: 1, square: 1, column: 1, wide: 0 } as const
const FIT_PX = { gap: 10, padding: 24, header: 28, label: 16, value: 28, wideValue: 36, foot: 16, bar: 12, rowsGap: 10, chartAboveRows: 70, chart: 36, row: 42, maxRows: 9 } as const

// Not useCurrencyFormatter: its crypto path takes luna and its fiat path shows sub-cent prices as "~€0.00"; widget amounts are decimal strings.
function formatAmount(value: { amount: string, currency: string }): { number: string, ticker: string } {
  const amount = Number(value.amount)
  if (FIAT_CODES.has(value.currency)) {
    // Not 'narrowSymbol': the Mini App picks the currency, and CAD or MXN would read as a bare "$".
    const money = { style: 'currency', currency: value.currency, currencyDisplay: 'symbol' } as const
    // Below the currency's smallest unit (a cent, a yen) extra digits keep the amount from showing as zero; older WebViews throw above 20.
    const unit = new Intl.NumberFormat(app.language, money).resolvedOptions().maximumFractionDigits ?? 2
    const digits = amount !== 0 && Math.abs(amount) < 10 ** -unit ? { minimumFractionDigits: unit, maximumFractionDigits: Math.min(20, 2 - Math.floor(Math.log10(Math.abs(amount)))) } : {}
    return { number: new Intl.NumberFormat(app.language, { ...money, ...digits }).format(amount), ticker: '' }
  }
  const maxDecimals = Math.abs(amount) >= 1000 ? 2 : Math.abs(amount) >= 1 ? 4 : amount !== 0 && Math.abs(amount) < 1e-8 ? 18 : 8
  // FormattableNumber keeps every digit, which Intl may not, but it only writes a dot.
  const decimal = new Intl.NumberFormat(app.language).formatToParts(0.5).find(part => part.type === 'decimal')?.value ?? '.'
  return { number: new FormattableNumber(value.amount).toString({ maxDecimals, useGrouping: true }).replace('.', decimal), ticker: value.currency }
}

function formatValue(value: WidgetValue): string {
  if ('text' in value)
    return value.text
  const { number, ticker } = formatAmount(value)
  return ticker ? `${number} ${ticker}` : number
}

const dot = computed(() => TONE_DOT[view.tone])
const isRowLink = (row: WidgetView['rows'][number]) => !!row.url && !preview

const timeLeft = computed(() => {
  const countdown = view.countdown
  const left = !countdown ? 0 : 'left' in countdown ? countdown.left : countdown.until - now.value.getTime()
  if (left <= 0)
    return undefined
  const minutes = left / 60_000
  const [amount, unit]: [number, string] = minutes < 60
    ? [Math.max(1, Math.floor(minutes)), 'minute']
    : minutes < 48 * 60 ? [Math.floor(minutes / 60), 'hour'] : [Math.floor(minutes / 1440), 'day']
  return new Intl.NumberFormat(app.language, { style: 'unit', unit, unitDisplay: 'short' }).format(amount)
})

function chartDrawing(chart: WidgetView['chart']) {
  if (!chart || chart.points.length < 2)
    return undefined
  const min = chart.kind === 'bars' ? Math.min(0, ...chart.points) : Math.min(...chart.points)
  const span = Math.max(...chart.points) - min || 1
  const y = (p: number) => 30 - ((p - min) / span) * 28
  if (chart.kind === 'line')
    return { kind: 'line' as const, points: chart.points.map((p, i) => `${(i / (chart.points.length - 1)) * 100},${y(p)}`).join(' ') }
  const width = 100 / chart.points.length
  return { kind: 'bars' as const, bars: chart.points.map((p, i) => ({ x: i * width + width * 0.15, width: width * 0.7, y: y(p), height: 32 - y(p) })) }
}

const chartShape = computed(() => chartDrawing(view.chart))
const backgroundShape = computed(() => view.background?.kind === 'chart' ? chartDrawing(view.background.chart) : undefined)

const staleTime = computed(() => {
  if (view.staleSince === undefined)
    return undefined
  const today = new Date(view.staleSince).toDateString() === now.value.toDateString()
  // Unset styles, as the helper's default ones cannot be combined with fields.
  return useFormatTime(view.staleSince, today ? { dateStyle: undefined, timeStyle: 'short' } : { dateStyle: undefined, timeStyle: undefined, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
})
const note = computed(() => view.reconnect ? i18n.t('Open to reconnect') : staleTime.value && i18n.t('Not updated since {time}', { time: staleTime.value }))

const kind = computed(() => {
  const { w, h } = shapeSize(shape)
  return h === 1 ? (w === 2 ? 'compact' : 'strip') : w > 2 ? 'wide' : h === 2 ? 'square' : 'column'
})

interface Drawn {
  label: boolean
  infoAt?: 'header' | 'foot'
  noteAt?: 'label' | 'header' | 'foot'
  countdownAt?: 'value' | 'side'
  progressAt?: 'foot' | 'side'
  chartAt?: 'middle' | 'side' | 'bottom'
  rows: number
}

const drawn = computed((): Drawn => {
  const { w, h } = shapeSize(shape)
  const hasChart = !!chartShape.value
  const hasProgress = view.progress !== undefined
  const countdownAt = (w === 4 || kind.value === 'wide') && timeLeft.value !== undefined ? (h === 1 ? 'side' : 'value') : undefined
  if (kind.value === 'compact')
    return { label: !note.value && !!view.label, noteAt: note.value ? 'label' : undefined, rows: 0 }
  if (kind.value === 'strip') {
    return {
      label: !!view.label,
      infoAt: !note.value && view.info ? 'foot' : undefined,
      noteAt: note.value ? 'foot' : undefined,
      countdownAt,
      chartAt: w === 4 && hasChart ? 'side' : undefined,
      progressAt: w === 4 && !hasChart && hasProgress ? 'side' : undefined,
      rows: 0,
    }
  }
  const wide = kind.value === 'wide'
  const progress = hasProgress && (wide || !note.value)
  const parts = {
    label: !!view.label,
    infoAt: note.value || !view.info ? undefined : wide ? 'header' : progress ? undefined : 'foot',
    noteAt: note.value ? (wide ? 'header' : 'foot') : undefined,
    countdownAt,
    progressAt: progress ? 'foot' : undefined,
  } as const
  if (kind.value === 'square')
    return { ...parts, chartAt: hasChart ? 'middle' : undefined, rows: 0 }
  const inner = h * rowHeight - FIT_PX.gap - FIT_PX.padding
  const left = inner - (FIT_PX.header + FIT_PX.label + (wide ? FIT_PX.wideValue : FIT_PX.value) + (progress ? FIT_PX.bar : wide ? 0 : FIT_PX.foot))
  const rows = Math.max(0, Math.min(Math.floor((left - (hasChart ? FIT_PX.chartAboveRows : FIT_PX.rowsGap)) / FIT_PX.row), view.rows.length, hasChart ? h - 1 : FIT_PX.maxRows))
  return { ...parts, chartAt: hasChart && left >= FIT_PX.chart ? 'bottom' : undefined, rows }
})

const brokenSrc = ref<string>()
const brokenBackground = computed(() => view.background?.kind === 'image' && view.background.src === brokenSrc.value)
const onImage = computed(() => view.background?.kind === 'image' && !brokenBackground.value)
// Under the scrim an image still darkens grey text to about 3:1, so it goes darker there.
const secondary = computed(() => onImage.value ? 'text-space/80' : 'text-space/60')
const caption = computed(() => onImage.value ? 'text-space/80' : 'text-space/50')

const formattedValue = computed(() => formatValue(view.value))
const sideColumn = computed(() => !!(drawn.value.countdownAt || drawn.value.chartAt || drawn.value.progressAt))
const valuePx = computed(() => {
  const inner = VALUE_PX.column * shapeSize(shape).w - VALUE_PX.inset
  const line = kind.value === 'strip'
    ? inner - VALUE_PX.stripIcon - (sideColumn.value ? VALUE_PX.stripSide : 0)
    : drawn.value.countdownAt === 'value' ? inner * (1 - VALUE_PX.countdownShare) - VALUE_PX.countdownGap : inner
  return line - (dot.value && !drawn.value.label ? VALUE_PX.dot : 0)
})
// A number broken over two lines reads as a different amount, so it stays on one line. On 2 × 2 a ticker that does not fit takes the second line, so the full size only needs a typical amount to fit.
const amount = computed(() => {
  if ('text' in view.value)
    return undefined
  const { number, ticker } = formatAmount(view.value)
  const square = kind.value === 'square'
  const steps = AMOUNT_STEPS.slice(FIRST_STEP[kind.value])
  const fits = ({ px, wrapsOnSquare }: typeof steps[number]) => {
    const within = (em: number) => em * px <= valuePx.value
    if (!square)
      return within(amountEm(formattedValue.value.length))
    return within(numberEm(number.length)) && within(amountEm(ticker.length)) && (wrapsOnSquare || within(typicalAmountEm(formattedValue.value.length)))
  }
  const step = steps.find(fits)
  return { number, ticker, size: (step ?? steps.at(-1)!).size, cut: !step }
})
const valueClass = computed(() => amount.value
  ? [amount.value.size, 'flex gap-x-[0.27em]', kind.value === 'square' && 'flex-wrap']
  : [AMOUNT_STEPS[FIRST_STEP[kind.value]].size, kind.value === 'square' ? 'line-clamp-2 break-words' : 'truncate'])

const rowValues = computed(() => view.rows.map(row => formatValue(row.value)))
const shownRows = computed(() => view.rows.slice(0, drawn.value.rows))

const chartClass = computed(() => {
  if (drawn.value.chartAt === 'side')
    return 'h-10 min-h-0 w-[88px] shrink'
  return drawn.value.rows ? 'mt-2 min-h-0 w-full flex-1' : '-mx-4 -mb-3 mt-2 min-h-0 w-[calc(100%+2rem)] flex-1'
})

const menuLabel = computed(() => view.widgetName ? i18n.t('More actions for {widget} ({app})', { widget: view.widgetName, app: view.appName }) : i18n.t('More actions for {name}', { name: view.appName }))

// Everything the card paints is hidden from screen readers, so this is how they read it. Row links are read as their own buttons.
const ariaLabel = computed(() => {
  const pair = (label: string, value: string) => i18n.t('{label}: {value}', { label, value }) // A label on a widget and its value, read out by screen readers, e.g. "Balance: 12 NIM"
  const parts = drawn.value
  const details = [
    view.widgetName,
    TONE_WORD[view.tone](),
    parts.label && view.label,
    formattedValue.value,
    parts.infoAt && view.info,
    parts.countdownAt && pair(view.countdown!.label, timeLeft.value!),
    parts.progressAt && i18n.t('{percent} done', { percent: new Intl.NumberFormat(app.language, { style: 'percent' }).format(view.progress!) }), // How far a widget's progress bar has got, read out by screen readers, e.g. "40% done"
    ...shownRows.value.flatMap((row, i) => isRowLink(row) ? [] : [pair(row.label, rowValues.value[i]!)]),
    parts.noteAt && note.value,
  ].filter((part): part is string => !!part)
  return i18n.t('{name}: {details}', { name: view.appName, details: details.reduce((list, item) => i18n.t('{list}, {item}', { list, item }) /* Joins what screen readers read for a widget, one part at a time: {list} is the parts so far, {item} the next one */) }) // What screen readers read for a widget: the Mini App's name, then the widget's details
})

// A long press opens the menu, the only touch route to it; the click its release may still fire must not also open the Mini App.
let longPressed = false
onLongPress(useTemplateRef<HTMLElement>('card'), () => {
  if (!preview)
    emit('menu')
}, { onMouseUp: (_duration, _distance, isLongPress) => {
  longPressed = isLongPress
} })

function onClickCapture(event: MouseEvent) {
  // A keyboard or assistive click has detail 0 and is never the release of a long press.
  if (longPressed && event.detail !== 0)
    event.stopPropagation()
  longPressed = false
}
</script>

<template>
  <div
    ref="card"
    class="relative isolate flex h-full overflow-hidden rounded-md bg-white px-4 py-3 text-space shadow-card"
    :class="kind === 'strip' ? 'items-center gap-3' : 'flex-col'"
    :data-testid="`mini-app-widget-${shape}`"
    :role="preview ? 'img' : undefined"
    :aria-label="preview ? ariaLabel : undefined"
    @click.capture="onClickCapture"
    @contextmenu.prevent="!preview && emit('menu')"
  >
    <div v-if="view.background && !brokenBackground" data-testid="widget-background" aria-hidden="true" class="pointer-events-none absolute inset-0 -z-10">
      <template v-if="view.background.kind === 'image'">
        <img :src="view.background.src" alt="" class="size-full object-cover" @error="brokenSrc = view.background.src">
        <div data-testid="widget-background-scrim" class="absolute inset-0 bg-white/85" />
        <div class="absolute inset-x-0 top-0 h-12 bg-gradient-to-b from-white/90 to-transparent" />
      </template>
      <svg v-else-if="backgroundShape" viewBox="0 0 100 32" preserveAspectRatio="none" class="size-full text-space/10">
        <polygon v-if="backgroundShape.kind === 'line'" :points="`${backgroundShape.points} 100,32 0,32`" fill="currentColor" />
        <template v-else>
          <rect v-for="(bar, i) in backgroundShape.bars" :key="i" :x="bar.x" :y="bar.y" :width="bar.width" :height="bar.height" fill="currentColor" />
        </template>
      </svg>
    </div>

    <!-- The button is the whole card's tap target; without it, hidden text, as a group's own label may never be announced. -->
    <!-- A preview is a labelled image instead: as a disabled button, screen readers would list it among the controls. -->
    <button
      v-if="view.url && !preview"
      type="button"
      data-testid="widget-open"
      class="absolute inset-0 rounded-md transition-colors active:bg-space/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky"
      :aria-label="ariaLabel"
      @click="emit('open', view.url!)"
    />
    <span v-else-if="!preview" class="sr-only">{{ ariaLabel }}</span>

    <img v-if="kind === 'strip'" :src="view.appIcon" alt="" aria-hidden="true" class="pointer-events-none relative size-10 shrink-0 rounded-full object-contain" v-bind="WIDGET_ICON_ATTRS">
    <span v-else aria-hidden="true" class="pointer-events-none relative flex min-w-0 items-center gap-2 text-sm font-bold" :class="[secondary, kind === 'wide' ? 'mb-1.5' : 'mb-1']">
      <img :src="view.appIcon" alt="" class="size-5 shrink-0 rounded-full object-contain" v-bind="WIDGET_ICON_ATTRS">
      <span dir="auto" class="min-w-0 flex-1 truncate">{{ view.appName }}</span>
      <span v-if="drawn.noteAt === 'header'" dir="auto" class="max-w-[60%] shrink-0 truncate text-xs font-normal" :class="caption">{{ note }}</span>
      <span v-else-if="drawn.infoAt === 'header'" data-testid="widget-info" dir="auto" class="max-w-[60%] shrink-0 truncate font-normal">{{ view.info }}</span>
    </span>

    <svg v-if="drawn.chartAt === 'middle'" data-testid="widget-chart" viewBox="0 0 100 32" preserveAspectRatio="none" class="pointer-events-none relative mb-1.5 min-h-0 w-full flex-1 text-sky" aria-hidden="true">
      <polyline v-if="chartShape!.kind === 'line'" :points="chartShape!.points" fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke" stroke-linejoin="round" />
      <template v-else>
        <rect v-for="(bar, i) in chartShape!.bars" :key="i" :x="bar.x" :y="bar.y" :width="bar.width" :height="bar.height" rx="0.8" fill="currentColor" />
      </template>
    </svg>
    <span v-else-if="kind === 'compact' || kind === 'square'" class="flex-1" />

    <span :class="kind === 'strip' ? 'pointer-events-none relative flex min-w-0 flex-1 flex-col' : 'contents'">
      <span v-if="drawn.noteAt === 'label'" aria-hidden="true" dir="auto" class="pointer-events-none relative min-w-0 truncate text-xs" :class="caption">{{ note }}</span>
      <span v-if="drawn.label" aria-hidden="true" class="pointer-events-none relative flex min-w-0 items-center gap-1.5 text-sm font-semibold" :class="secondary">
        <span v-if="dot" class="size-2 shrink-0 rounded-full" :class="dot" />
        <span data-testid="widget-label" dir="auto" class="min-w-0 truncate">{{ view.label }}</span>
      </span>

      <span aria-hidden="true" class="pointer-events-none relative flex min-w-0 items-end justify-between gap-3">
        <span class="flex min-w-0 items-center gap-2">
          <span v-if="dot && !drawn.label" class="size-2.5 shrink-0 rounded-full" :class="dot" />
          <span data-testid="widget-value" dir="auto" class="min-w-0 font-bold leading-tight" :class="valueClass" :data-cut="amount?.cut">
            <template v-if="amount">
              <span data-testid="widget-number" :class="!amount.cut ? 'whitespace-nowrap' : kind === 'square' ? 'min-w-0 truncate' : 'max-w-max shrink-0 grow basis-[5ch] truncate'">{{ amount.number }}</span>
              <span v-if="amount.ticker" data-testid="widget-ticker" class="min-w-0 truncate">{{ amount.ticker }}</span>
            </template>
            <template v-else>{{ formattedValue }}</template>
          </span>
        </span>
        <span v-if="drawn.countdownAt === 'value'" data-testid="widget-countdown" class="max-w-[45%] shrink-0 text-right text-sm leading-tight">
          <span dir="auto" class="block truncate text-xs" :class="caption">{{ view.countdown!.label }}</span>
          <span class="whitespace-nowrap font-bold">{{ timeLeft }}</span>
        </span>
      </span>

      <span v-if="drawn.noteAt === 'foot'" aria-hidden="true" dir="auto" class="pointer-events-none relative min-w-0 truncate text-xs" :class="caption">{{ note }}</span>
      <span v-else-if="drawn.infoAt === 'foot'" data-testid="widget-info" aria-hidden="true" dir="auto" class="pointer-events-none relative min-w-0 truncate text-sm" :class="secondary">{{ view.info }}</span>
      <span v-if="drawn.progressAt === 'foot'" aria-hidden="true" class="pointer-events-none relative mt-2 h-1 w-full shrink-0 overflow-hidden rounded-full bg-space/10">
        <span data-testid="widget-progress" class="block h-full rounded-full bg-sky" :style="{ width: `${view.progress! * 100}%` }" />
      </span>
    </span>

    <span v-if="kind !== 'strip' || sideColumn" aria-hidden="true" :class="kind === 'strip' ? 'pointer-events-none relative flex w-[88px] shrink-0 flex-col items-end justify-center gap-1.5 self-stretch' : 'contents'">
      <span v-if="drawn.countdownAt === 'side'" data-testid="widget-countdown" aria-hidden="true" class="max-w-full text-right text-sm leading-tight">
        <span dir="auto" class="block truncate text-xs" :class="caption">{{ view.countdown!.label }}</span>
        <span class="whitespace-nowrap font-bold">{{ timeLeft }}</span>
      </span>
      <svg v-if="drawn.chartAt === 'side' || drawn.chartAt === 'bottom'" data-testid="widget-chart" viewBox="0 0 100 32" preserveAspectRatio="none" class="pointer-events-none relative text-sky" :class="chartClass" aria-hidden="true">
        <polyline v-if="chartShape!.kind === 'line'" :points="chartShape!.points" fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke" stroke-linejoin="round" />
        <template v-else>
          <rect v-for="(bar, i) in chartShape!.bars" :key="i" :x="bar.x" :y="bar.y" :width="bar.width" :height="bar.height" rx="0.8" fill="currentColor" />
        </template>
      </svg>
      <span v-else-if="drawn.progressAt === 'side'" aria-hidden="true" class="h-1 w-[72px] overflow-hidden rounded-full bg-space/10">
        <span data-testid="widget-progress" class="block h-full rounded-full bg-sky" :style="{ width: `${view.progress! * 100}%` }" />
      </span>
    </span>

    <span v-if="drawn.rows" data-testid="widget-rows" class="pointer-events-none relative mt-2 flex flex-col">
      <template v-for="(row, i) in shownRows" :key="i">
        <button
          v-if="isRowLink(row)"
          type="button"
          data-testid="widget-row-link"
          class="pointer-events-auto flex h-[42px] min-w-0 items-center justify-between gap-3 border-t border-space/10 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky"
          @click="emit('open', row.url!)"
        >
          <span dir="auto" class="max-w-[60%] shrink-0 truncate" :class="secondary">{{ row.label }}</span>
          <span class="flex min-w-0 items-center gap-1 font-semibold">
            <span dir="auto" class="min-w-0 truncate">{{ rowValues[i] }}</span>
            <span aria-hidden="true">›</span>
          </span>
        </button>
        <span v-else data-testid="widget-row" aria-hidden="true" class="pointer-events-none flex h-[42px] min-w-0 items-center justify-between gap-3 border-t border-space/10 text-sm">
          <span dir="auto" class="max-w-[60%] shrink-0 truncate" :class="secondary">{{ row.label }}</span>
          <span dir="auto" class="min-w-0 truncate font-semibold">{{ rowValues[i] }}</span>
        </span>
      </template>
    </span>

    <button
      v-if="!preview"
      type="button"
      data-testid="widget-menu"
      aria-haspopup="dialog"
      :aria-label="menuLabel"
      class="pointer-events-none absolute top-2 right-2 grid size-7 place-items-center rounded-md bg-white opacity-0 focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky"
      :class="onImage ? 'text-space/60' : 'text-space/40'"
      @click="emit('menu')"
    >
      <HorizontalEllipsisIcon class="h-[5px] w-5" />
    </button>
  </div>
</template>

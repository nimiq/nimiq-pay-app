<script setup lang="ts">
import type { WidgetValue } from '@/lib/mini-app-widgets'
import type { WidgetView } from '@/stores/mini-app-widgets'
import { FormattableNumber } from '@nimiq/utils'
import { onLongPress, useNow } from '@vueuse/core'
import { computed, ref, useTemplateRef } from 'vue'
import HorizontalEllipsisIcon from '@/components/icons/horizontal-ellipsis.vue'
import { useFormatTime } from '@/composables/useTime'
import { i18n } from '@/i18n/i18n-setup'
import { WIDGET_ICON_ATTRS } from '@/lib/mini-app-icons'
import { useApp } from '@/stores/app'

const { view, preview = false } = defineProps<{
  view: WidgetView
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
const TONE_WORD = { neutral: () => undefined, positive: () => i18n.t('Good') /* Status of a Home widget, read out by screen readers */, attention: () => i18n.t('Needs attention') /* Status of a Home widget, read out by screen readers */, negative: () => i18n.t('Problem') /* Status of a Home widget, read out by screen readers */ } as const
const SPAN = { icon: 'col-span-1', small: 'col-span-2 row-span-2', medium: 'col-span-4', large: 'col-span-4' } as const
// Measured with the widest glyphs (MX$, decimals) in a small card: the longest amount with its ticker each size fits on one line at 360 dp, and the longest number at 320 dp.
const AMOUNT_STEPS = [
  { size: 'text-2xl', valueChars: 8, numberChars: 7 },
  { size: 'text-xl', valueChars: 10, numberChars: 8 },
  { size: 'text-lg', valueChars: Infinity, numberChars: 10 },
  { size: 'text-base', valueChars: Infinity, numberChars: 12 },
  { size: 'text-sm', valueChars: Infinity, numberChars: 14 },
  { size: 'text-xs', valueChars: Infinity, numberChars: Infinity },
] as const

// Not useCurrencyFormatter: its crypto path takes luna and its fiat path shows sub-cent prices as "~€0.00"; widget amounts are decimal strings.
function formatAmount(value: { amount: string, currency: string }): { number: string, suffix: string } {
  const amount = Number(value.amount)
  if (FIAT_CODES.has(value.currency)) {
    // Not 'narrowSymbol': the Mini App picks the currency, and CAD or MXN would read as a bare "$".
    const money = { style: 'currency', currency: value.currency, currencyDisplay: 'symbol' } as const
    // Below the currency's smallest unit (a cent, a yen) extra digits keep the amount from showing as zero; older WebViews throw above 20.
    const unit = new Intl.NumberFormat(app.language, money).resolvedOptions().maximumFractionDigits ?? 2
    const digits = amount !== 0 && Math.abs(amount) < 10 ** -unit ? { minimumFractionDigits: unit, maximumFractionDigits: Math.min(20, 2 - Math.floor(Math.log10(Math.abs(amount)))) } : {}
    return { number: new Intl.NumberFormat(app.language, { ...money, ...digits }).format(amount), suffix: '' }
  }
  const maxDecimals = Math.abs(amount) >= 1000 ? 2 : Math.abs(amount) >= 1 ? 4 : amount !== 0 && Math.abs(amount) < 1e-8 ? 18 : 8
  // FormattableNumber keeps every digit, which Intl may not, but it only writes a dot.
  const decimal = new Intl.NumberFormat(app.language).formatToParts(0.5).find(part => part.type === 'decimal')?.value ?? '.'
  return { number: new FormattableNumber(value.amount).toString({ maxDecimals, useGrouping: true }).replace('.', decimal), suffix: ` ${value.currency}` }
}

function formatValue(value: WidgetValue): string {
  if ('text' in value)
    return value.text
  const { number, suffix } = formatAmount(value)
  return number + suffix
}

const dot = computed(() => TONE_DOT[view.tone])
const isCard = computed(() => view.size !== 'icon')
const showExtras = computed(() => view.size === 'medium' || view.size === 'large')
const isSmall = computed(() => view.size === 'small')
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
const showCountdown = computed(() => showExtras.value && timeLeft.value !== undefined)
const showProgress = computed(() => showExtras.value && view.progress !== undefined)

const amountParts = computed(() => 'text' in view.value ? undefined : formatAmount(view.value))
const formattedValue = computed(() => amountParts.value ? amountParts.value.number + amountParts.value.suffix : (view.value as { text: string }).text)
// A number broken over two lines reads as a different amount, so it stays on one line and only the space before the ticker wraps.
const valueClass = computed(() => {
  const parts = amountParts.value
  if (!parts)
    return isSmall.value ? 'text-xl line-clamp-2 break-words' : 'text-2xl truncate'
  // Without a countdown, a medium or large card's value has 2.4 times a small card's width (256 against 106 px at 320 dp), and its ticker may wrap.
  const wide = !isSmall.value && !showCountdown.value
  // The tone's dot beside the value takes about two characters' room.
  const taken = dot.value && !view.label ? 2 : 0
  return AMOUNT_STEPS.find(step => (wide || formattedValue.value.length + taken <= step.valueChars) && parts.number.length + taken <= step.numberChars * (wide ? 2.4 : 1))!.size
})

function shapeOf(chart: WidgetView['chart']) {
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

// Passing the checks only proves the file's header; a card the device cannot draw stays plain.
const brokenSrc = ref<string>()
const brokenBackground = computed(() => view.background?.kind === 'image' && view.background.src === brokenSrc.value)
// Under the scrim an image still darkens grey text to about 3:1, so it goes darker there.
const onImage = computed(() => isCard.value && view.background?.kind === 'image' && !brokenBackground.value)
const secondary = computed(() => onImage.value ? 'text-space/80' : 'text-space/60')
const caption = computed(() => onImage.value ? 'text-space/80' : 'text-space/50')

const rowValues = computed(() => view.rows.map(row => formatValue(row.value)))
const chartShape = computed(() => shapeOf(view.chart))
const backgroundShape = computed(() => view.background?.kind === 'chart' ? shapeOf(view.background.chart) : undefined)

const staleTime = computed(() => {
  if (view.staleSince === undefined)
    return undefined
  const today = new Date(view.staleSince).toDateString() === now.value.toDateString()
  // Unset styles, as the helper's default ones cannot be combined with fields.
  return useFormatTime(view.staleSince, today ? { dateStyle: undefined, timeStyle: 'short' } : { dateStyle: undefined, timeStyle: undefined, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
})

const menuLabel = computed(() => view.widgetName ? i18n.t('More actions for {widget} ({app})', { widget: view.widgetName, app: view.appName }) : i18n.t('More actions for {name}', { name: view.appName }))

// Everything the card paints is hidden from screen readers, so this is how they read it. Row links are read as their own buttons.
const ariaLabel = computed(() => {
  const pair = (label: string, value: string) => i18n.t('{label}: {value}', { label, value }) // A label on a Home widget and its value, read out by screen readers, e.g. "Balance: 12 NIM"
  const details = [
    view.widgetName,
    TONE_WORD[view.tone](),
    view.label,
    formattedValue.value,
    view.info,
    showCountdown.value && pair(view.countdown!.label, timeLeft.value!),
    showProgress.value && i18n.t('{percent} done', { percent: new Intl.NumberFormat(app.language, { style: 'percent' }).format(view.progress!) }), // How far a Home widget's progress bar has got, read out by screen readers, e.g. "40% done"
    ...(view.size === 'large' ? view.rows.flatMap((row, i) => isRowLink(row) ? [] : [pair(row.label, rowValues.value[i]!)]) : []),
    view.reconnect ? i18n.t('Open to reconnect') : staleTime.value && i18n.t('Not updated since {time}', { time: staleTime.value }),
  ].filter((part): part is string => !!part)
  return i18n.t('{name}: {details}', { name: view.appName, details: details.reduce((list, item) => i18n.t('{list}, {item}', { list, item }) /* Joins what screen readers read for a Home widget, one part at a time: {list} is the parts so far, {item} the next one */) }) // What screen readers read for a Home widget: the Mini App's name, then the widget's details
})

// A long press opens the menu, the only touch route to it on icon widgets; the click its release may still fire must not also open the Mini App.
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
    class="relative text-space"
    :class="[SPAN[view.size], isCard ? 'isolate flex flex-col gap-1 overflow-hidden rounded-md bg-white px-4 pt-3 pb-4 shadow-card' : 'flex flex-col items-center justify-center gap-1.5 px-1', { 'justify-between': isSmall }]"
    :data-testid="`mini-app-widget-${view.size}`"
    :role="preview ? 'img' : undefined"
    :aria-label="preview ? ariaLabel : undefined"
    @click.capture="onClickCapture"
    @contextmenu.prevent="!preview && emit('menu')"
  >
    <div v-if="isCard && view.background && !brokenBackground" data-testid="widget-background" aria-hidden="true" class="pointer-events-none absolute inset-0 -z-10">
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

    <template v-if="!isCard">
      <span aria-hidden="true" class="pointer-events-none relative">
        <img :src="view.appIcon" alt="" class="size-12 rounded-full bg-white object-contain p-1 shadow-card" v-bind="WIDGET_ICON_ATTRS">
        <span v-if="dot" class="absolute bottom-0 left-0 size-3 rounded-full ring-2 ring-white" :class="dot" />
      </span>
      <span aria-hidden="true" dir="auto" class="pointer-events-none w-full min-w-0 truncate text-center text-xs font-bold">{{ view.appName }}</span>
    </template>

    <template v-else>
      <span aria-hidden="true" class="pointer-events-none relative flex min-w-0 items-center gap-2 text-sm font-bold" :class="[secondary, { 'pr-8': !preview }]">
        <img :src="view.appIcon" alt="" class="size-5 shrink-0 rounded-full object-contain" v-bind="WIDGET_ICON_ATTRS">
        <span dir="auto" class="min-w-0 truncate">{{ view.appName }}</span>
      </span>

      <span v-if="view.label" aria-hidden="true" class="pointer-events-none relative flex min-w-0 items-center gap-1.5 text-sm font-semibold" :class="[secondary, { 'mt-1': !isSmall }]">
        <span v-if="dot" class="size-2 shrink-0 rounded-full" :class="dot" />
        <span data-testid="widget-label" dir="auto" class="min-w-0 truncate">{{ view.label }}</span>
      </span>

      <span aria-hidden="true" class="pointer-events-none relative flex min-w-0 items-end justify-between gap-3">
        <span class="flex min-w-0 items-center gap-2">
          <span v-if="dot && !view.label" class="size-2.5 shrink-0 rounded-full" :class="dot" />
          <span data-testid="widget-value" dir="auto" class="min-w-0 font-bold leading-tight" :class="valueClass">
            <template v-if="amountParts"><span data-testid="widget-number" class="inline-block max-w-full truncate align-bottom">{{ amountParts.number }}</span>{{ amountParts.suffix }}</template>
            <template v-else>{{ formattedValue }}</template>
          </span>
        </span>
        <span v-if="showCountdown" class="max-w-[45%] shrink-0 text-right text-sm leading-tight">
          <span dir="auto" class="block truncate text-xs" :class="caption">{{ view.countdown!.label }}</span>
          <span class="whitespace-nowrap font-bold">{{ timeLeft }}</span>
        </span>
      </span>

      <span v-if="view.info" aria-hidden="true" dir="auto" class="pointer-events-none relative min-w-0 truncate text-sm" :class="secondary">{{ view.info }}</span>

      <span v-if="showProgress" aria-hidden="true" class="pointer-events-none relative mt-2 h-1 w-full overflow-hidden rounded-full bg-space/10">
        <span data-testid="widget-progress" class="block h-full rounded-full bg-sky" :style="{ width: `${view.progress! * 100}%` }" />
      </span>

      <template v-if="view.size === 'large'">
        <span v-if="view.rows.length" data-testid="widget-rows" class="pointer-events-none relative mt-3 flex flex-col divide-y divide-space/10 border-t border-space/10">
          <template v-for="(row, i) in view.rows" :key="i">
            <button
              v-if="isRowLink(row)"
              type="button"
              data-testid="widget-row-link"
              class="pointer-events-auto flex min-h-11 min-w-0 items-center justify-between gap-3 py-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky"
              @click="emit('open', row.url!)"
            >
              <span dir="auto" class="max-w-[60%] shrink-0 truncate" :class="secondary">{{ row.label }}</span>
              <span class="flex min-w-0 items-center gap-1 font-semibold">
                <span dir="auto" class="min-w-0 truncate">{{ rowValues[i] }}</span>
                <span aria-hidden="true">›</span>
              </span>
            </button>
            <span v-else aria-hidden="true" class="pointer-events-none flex min-h-11 min-w-0 items-center justify-between gap-3 py-2 text-sm">
              <span dir="auto" class="max-w-[60%] shrink-0 truncate" :class="secondary">{{ row.label }}</span>
              <span dir="auto" class="min-w-0 truncate font-semibold">{{ rowValues[i] }}</span>
            </span>
          </template>
        </span>
        <svg v-else-if="chartShape" data-testid="widget-chart" viewBox="0 0 100 32" preserveAspectRatio="none" class="pointer-events-none relative mt-3 h-16 w-full text-sky" aria-hidden="true">
          <polyline v-if="chartShape.kind === 'line'" :points="chartShape.points" fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke" stroke-linejoin="round" />
          <template v-else>
            <rect v-for="(bar, i) in chartShape.bars" :key="i" :x="bar.x" :y="bar.y" :width="bar.width" :height="bar.height" rx="0.8" fill="currentColor" />
          </template>
        </svg>
      </template>

      <span v-if="view.reconnect" aria-hidden="true" class="pointer-events-none relative mt-1 text-xs" :class="caption">
        {{ $t('Open to reconnect') }}
      </span>
      <span v-if="staleTime" aria-hidden="true" class="pointer-events-none relative mt-1 text-xs" :class="caption">
        {{ $t('Not updated since {time}', { time: staleTime }) }}
      </span>
    </template>

    <button
      v-if="!preview"
      type="button"
      data-testid="widget-menu"
      aria-haspopup="dialog"
      :aria-label="menuLabel"
      class="absolute grid place-items-center rounded-md before:absolute before:content-[''] transition-colors active:bg-space/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky"
      :class="[isCard ? 'top-2 right-2 size-7 before:-inset-2' : 'pointer-events-none top-0 right-0 size-6 opacity-0 focus-visible:pointer-events-auto focus-visible:opacity-100', onImage ? 'text-space/60' : 'text-space/40']"
      @click="emit('menu')"
    >
      <HorizontalEllipsisIcon :class="isCard ? 'h-[5px] w-5' : 'h-[3.5px] w-3.5'" />
    </button>
  </div>
</template>

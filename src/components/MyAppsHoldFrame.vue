<script setup lang="ts">
import { useElementSize } from '@vueuse/core'
import { computed, useTemplateRef } from 'vue'

const { round, handles } = defineProps<{
  /** Around an app's round logo rather than a card. */
  round: boolean
  /** The edge bars, where the tile can be resized. The corner brackets show either way. */
  handles: boolean
}>()

const LINE_PX = 1.5
const MARK_PX = 3.5
const CARD_RADIUS_PX = 11
const MARK_LENGTH_PX = { round: 18, card: 24 }
const CORNER = { tl: '#0582CA', tr: '#166FD0', bl: '#166FD0', br: '#265DD7' }
const BAR = { t: '#0E7BCC', l: '#0E7BCC', r: '#1E66D3', b: '#1E66D3' }

const frame = useTemplateRef<HTMLElement>('frame')
const { width, height } = useElementSize(frame, undefined, { box: 'border-box' })

const outline = computed(() => {
  const w = width.value
  const h = height.value
  if (!w || !h)
    return undefined
  const inset = LINE_PX / 2
  const radius = (round ? Math.min(w, h) / 2 : CARD_RADIUS_PX) - inset
  const [x0, y0, x1, y1] = [inset, inset, w - inset, h - inset]
  const d = `M${w / 2} ${y0}H${x1 - radius}A${radius} ${radius} 0 0 1 ${x1} ${y0 + radius}V${y1 - radius}A${radius} ${radius} 0 0 1 ${x1 - radius} ${y1}H${x0 + radius}A${radius} ${radius} 0 0 1 ${x0} ${y1 - radius}V${y0 + radius}A${radius} ${radius} 0 0 1 ${x0 + radius} ${y0}Z`
  const top = x1 - radius - w / 2
  const side = y1 - y0 - 2 * radius
  const bottom = 2 * top
  const arc = Math.PI * radius / 2
  const perimeter = 2 * bottom + 2 * side + 4 * arc
  const length = round ? MARK_LENGTH_PX.round : MARK_LENGTH_PX.card
  const marks = [
    { key: 't', at: 0, color: BAR.t },
    { key: 'tr', at: top + arc / 2, color: CORNER.tr },
    { key: 'r', at: top + arc + side / 2, color: BAR.r },
    { key: 'br', at: top + arc + side + arc / 2, color: CORNER.br },
    { key: 'b', at: top + 2 * arc + side + bottom / 2, color: BAR.b },
    { key: 'bl', at: top + 2 * arc + side + bottom + arc / 2, color: CORNER.bl },
    { key: 'l', at: top + 3 * arc + side + bottom + side / 2, color: BAR.l },
    { key: 'tl', at: top + 3 * arc + 2 * side + bottom + arc / 2, color: CORNER.tl },
  ].filter(mark => mark.key in CORNER || (handles && !(round && (mark.key === 't' || mark.key === 'b'))))
  return { d, perimeter, length, marks }
})
</script>

<template>
  <div ref="frame" aria-hidden="true" class="pointer-events-none" data-testid="my-apps-hold-frame">
    <svg v-if="outline" class="absolute inset-0 size-full overflow-visible" fill="none">
      <path :d="outline.d" stroke="rgb(5 130 202 / 0.45)" :stroke-width="LINE_PX" />
      <path
        v-for="mark in outline.marks"
        :key="mark.key"
        :d="outline.d"
        :stroke="mark.color"
        :stroke-width="MARK_PX"
        stroke-linecap="round"
        :stroke-dasharray="`${outline.length} ${outline.perimeter - outline.length}`"
        :stroke-dashoffset="outline.length / 2 - mark.at"
      />
    </svg>
  </div>
</template>

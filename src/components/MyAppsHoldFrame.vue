<script setup lang="ts">
import { useElementSize } from '@vueuse/core'
import { computed, useTemplateRef } from 'vue'
import { CARD_RADIUS_PX } from '@/lib/my-apps-grid'
import { handleReach } from '@/lib/my-apps-hold'

const { icon, handles, label, screenGap } = defineProps<{
  /** Around an icon rather than a card. */
  icon: boolean
  /** The edge bars and the touch areas that resize the tile. The corner brackets show either way. */
  handles: boolean
  /** The shape a resize snaps to, shown while a handle is dragged. */
  label?: string
  /** How far the tile's sides are from the screen's sides, in px. */
  screenGap?: { left: number, right: number }
}>()

const LINE_PX = 1.5
const MARK_PX = 3.5
const STAND_OFF_PX = 5
const ICON_RADIUS = 0.24
const MARK_LENGTH_PX = { icon: { corner: 24, edge: 18 }, card: { corner: 34, edge: 24 } }
const CORNER = { tl: '#0582CA', tr: '#166FD0', bl: '#166FD0', br: '#265DD7' }
const BAR = { t: '#0E7BCC', l: '#0E7BCC', r: '#1E66D3', b: '#1E66D3' }
const GRIP_OUTSIDE_PX = 20

const frame = useTemplateRef<HTMLElement>('frame')
const { width, height } = useElementSize(frame, undefined, { box: 'border-box' })

const resizable = computed(() => handles && label === undefined)
const reach = computed(() => handleReach(screenGap, width.value))
const grips = computed(() => resizable.value
  ? [
      { key: 'tl', at: '-left-5 -top-5' },
      { key: 'tr', at: '-right-5 -top-5' },
      { key: 'bl', at: '-left-5 -bottom-5' },
      { key: 'br', at: '-right-5 -bottom-5' },
      { key: 't', at: 'left-1/2 -top-5 -translate-x-1/2' },
      { key: 'r', at: '-right-5 top-1/2 -translate-y-1/2' },
      { key: 'b', at: 'left-1/2 -bottom-5 -translate-x-1/2' },
      { key: 'l', at: '-left-5 top-1/2 -translate-y-1/2' },
    ]
      .filter(grip => !(icon && (grip.key === 't' || grip.key === 'b')))
      .map(grip => ({ ...grip, reach: grip.key.endsWith('l') ? reach.value.left : grip.key.endsWith('r') ? reach.value.right : undefined }))
  : [])

const outline = computed(() => {
  const w = width.value
  const h = height.value
  if (!w || !h)
    return undefined
  const inset = LINE_PX / 2
  const radius = (icon ? ICON_RADIUS * (Math.min(w, h) - 2 * STAND_OFF_PX) : CARD_RADIUS_PX) + STAND_OFF_PX - inset
  const [x0, y0, x1, y1] = [inset, inset, w - inset, h - inset]
  const d = `M${w / 2} ${y0}H${x1 - radius}A${radius} ${radius} 0 0 1 ${x1} ${y0 + radius}V${y1 - radius}A${radius} ${radius} 0 0 1 ${x1 - radius} ${y1}H${x0 + radius}A${radius} ${radius} 0 0 1 ${x0} ${y1 - radius}V${y0 + radius}A${radius} ${radius} 0 0 1 ${x0 + radius} ${y0}Z`
  const top = x1 - radius - w / 2
  const side = y1 - y0 - 2 * radius
  const bottom = 2 * top
  const arc = Math.PI * radius / 2
  const perimeter = 2 * bottom + 2 * side + 4 * arc
  const lengths = MARK_LENGTH_PX[icon ? 'icon' : 'card']
  const marks = [
    { key: 't', at: 0, color: BAR.t },
    { key: 'tr', at: top + arc / 2, color: CORNER.tr },
    { key: 'r', at: top + arc + side / 2, color: BAR.r },
    { key: 'br', at: top + arc + side + arc / 2, color: CORNER.br },
    { key: 'b', at: top + 2 * arc + side + bottom / 2, color: BAR.b },
    { key: 'bl', at: top + 2 * arc + side + bottom + arc / 2, color: CORNER.bl },
    { key: 'l', at: top + 3 * arc + side + bottom + side / 2, color: BAR.l },
    { key: 'tl', at: top + 3 * arc + 2 * side + bottom + arc / 2, color: CORNER.tl },
  ]
    .filter(mark => mark.key in CORNER || (resizable.value && !(icon && (mark.key === 't' || mark.key === 'b'))))
    .map(mark => ({ ...mark, length: mark.key in CORNER ? lengths.corner : lengths.edge }))
  return { d, perimeter, marks }
})
</script>

<template>
  <div ref="frame" aria-hidden="true" class="pointer-events-none" data-testid="my-apps-hold-frame">
    <svg v-if="outline" class="absolute inset-0 size-full overflow-visible" fill="none">
      <path
        :d="outline.d"
        :stroke="label === undefined ? 'rgb(5 130 202 / 0.45)' : 'rgb(5 130 202 / 0.75)'"
        :fill="label === undefined ? undefined : 'rgb(5 130 202 / 0.05)'"
        :stroke-width="LINE_PX"
        :stroke-dasharray="label === undefined ? undefined : '5 4'"
      />
      <path
        v-for="mark in outline.marks"
        :key="mark.key"
        :d="outline.d"
        :stroke="mark.color"
        :stroke-width="MARK_PX"
        stroke-linecap="round"
        :stroke-dasharray="`${mark.length} ${outline.perimeter - mark.length}`"
        :stroke-dashoffset="mark.length / 2 - mark.at"
      />
    </svg>
    <span
      v-for="grip in grips"
      :key="grip.key"
      data-hold-ui
      :data-handle="grip.key"
      class="pointer-events-auto absolute w-10 touch-none select-none"
      :class="[grip.at, icon && (grip.key === 'l' || grip.key === 'r') ? 'h-7' : 'h-10']"
      :style="grip.reach === undefined ? undefined : { width: `${GRIP_OUTSIDE_PX + grip.reach}px` }"
    />
    <span
      v-if="label !== undefined"
      class="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full px-[11px] py-[5px] text-[13px] font-extrabold leading-[normal] text-white shadow-[0_6px_14px_rgb(5_130_202/0.3)]"
      style="background: var(--radial-gradient-light-blue)"
    >{{ label }}</span>
  </div>
</template>

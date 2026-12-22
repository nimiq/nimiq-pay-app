<script setup lang="ts">
import type { MyAppsGrab, PanGesture } from '@/lib/my-apps-pager'
import { useEventListener } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, provide, ref, shallowReactive, watch } from 'vue'
import HomeIcon from '@/components/icons/home.vue'
import { MY_APPS_TOAST_ANCHOR, myAppsGrabKey, myAppsPagerPageKey, pageAfterRelease, panDecision, rubberBand, sampleVelocity, stepAfterRelease } from '@/lib/my-apps-pager'
import { useApp } from '@/stores/app'
import { useMyApps } from '@/stores/my-apps'

const props = defineProps<{
  disabled?: boolean
}>()

defineSlots<{
  home: () => unknown
  page: (props: { index: number }) => unknown
}>()

const page = defineModel<number>('page', { default: 0 })
provide(myAppsPagerPageKey, page)
const grab = shallowReactive<MyAppsGrab>({})
provide(myAppsGrabKey, grab)

const { showAnimations } = storeToRefs(useApp())
const { pages, shown } = storeToRefs(useMyApps())
const pageCount = computed(() => pages.value && pages.value + (grab.drag?.newPage ? 1 : 0))
const turns = computed(() => !props.disabled && pageCount.value > 0)
watch([page, pageCount], ([current, count]) => {
  if (current > count)
    page.value = count
})

const root = ref<HTMLElement>()
const offset = ref(0)
const isPanning = ref(false)
const pagerPageCount = computed(() => pageCount.value + 1)

const trackTransform = computed(() => `translate3d(calc(${-page.value * 100}% + ${offset.value}px), 0, 0)`)
const slides = computed(() => showAnimations.value && !isPanning.value && pageCount.value > 0)

let gesture: PanGesture | undefined
let swallowsClick = false

function dropGesture() {
  gesture = undefined
  isPanning.value = false
  offset.value = 0
}
watch(turns, turning => turning || dropGesture())

function goTo(target: number) {
  page.value = Math.min(Math.max(target, 0), pageCount.value)
}

watch([shown, () => props.disabled], ([tile, disabled]) => {
  if (tile && !disabled)
    goTo(tile.page + 1)
}, { immediate: true })

defineExpose({ goTo })

function isLeftToAnotherGesture(target: EventTarget | null) {
  for (let element = target instanceof Element ? target : null; element && element !== root.value; element = element.parentElement) {
    if (element.hasAttribute('data-pager-ignore'))
      return true
    if (element.scrollWidth > element.clientWidth && ['auto', 'scroll'].includes(getComputedStyle(element).overflowX))
      return true
  }
  return false
}

useEventListener(root, 'pointerdown', (event: PointerEvent) => {
  swallowsClick = false
  if (gesture && event.isPrimary !== false && event.pointerId !== gesture.pointerId)
    dropGesture()
  if (!turns.value || gesture || grab.owner !== undefined || event.isPrimary === false || event.button > 0 || isLeftToAnotherGesture(event.target))
    return
  gesture = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, decision: 'pending', sampleX: event.clientX, sampleTime: event.timeStamp, velocity: 0 }
})

useEventListener(window, 'pointermove', (event: PointerEvent) => {
  if (!gesture || event.pointerId !== gesture.pointerId || gesture.decision === 'none')
    return
  const dx = event.clientX - gesture.x
  if (gesture.decision === 'pending') {
    gesture.decision = grab.owner === undefined ? panDecision(dx, event.clientY - gesture.y) : 'none'
    if (gesture.decision !== 'pan')
      return
    isPanning.value = true
  }
  offset.value = rubberBand(dx, page.value, pagerPageCount.value)
  sampleVelocity(gesture, event)
})

useEventListener(window, ['pointerup', 'pointercancel'], (event: PointerEvent) => {
  if (!gesture || event.pointerId !== gesture.pointerId)
    return
  if (gesture.decision === 'pan') {
    if (event.type === 'pointerup') {
      page.value = pageAfterRelease(page.value, stepAfterRelease(gesture, event, root.value?.clientWidth ?? 0), pagerPageCount.value)
      swallowsClick = true
    }
    isPanning.value = false
    offset.value = 0
  }
  gesture = undefined
})

// Not without pages: a listener that may cancel the touch makes Home's own scroll wait for it.
useEventListener(() => pageCount.value ? root.value : undefined, 'touchmove', (event: TouchEvent) => {
  if (gesture?.decision === 'pan' && event.cancelable)
    event.preventDefault()
}, { passive: false })

useEventListener(root, 'click', (event: MouseEvent) => {
  if (!swallowsClick)
    return
  swallowsClick = false
  event.preventDefault()
  event.stopPropagation()
}, { capture: true })

useEventListener(window, 'keydown', (event: KeyboardEvent) => {
  if (!turns.value || gesture || grab.owner !== undefined || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight'))
    return
  const path = event.composedPath()
  const origin = path[0]
  if (origin instanceof HTMLElement && (origin.isContentEditable || origin.matches('input, textarea, select')))
    return
  if (origin !== document.body && !(root.value && path.includes(root.value)))
    return
  goTo(page.value + (event.key === 'ArrowRight' ? 1 : -1))
})
</script>

<template>
  <div ref="root" class="relative h-full overflow-hidden touch-pan-y">
    <div
      data-testid="my-apps-pager-track"
      class="flex h-full"
      :class="{ 'transition-transform duration-[420ms] ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none': slides }"
      :style="{ transform: trackTransform }"
    >
      <div class="relative h-full w-full shrink-0" :inert="page !== 0">
        <slot name="home" />
      </div>
      <div
        v-for="(_, index) in pageCount"
        :key="index"
        class="relative h-full w-full shrink-0"
        :inert="page !== index + 1 && grab.owner !== index"
      >
        <slot name="page" :index="index" />
      </div>
    </div>

    <div v-if="turns" :id="MY_APPS_TOAST_ANCHOR" role="tablist" class="pointer-events-none absolute inset-x-0 bottom-[2px] flex h-7 items-center justify-center">
      <button
        v-for="(_, index) in pagerPageCount"
        :key="index"
        type="button"
        role="tab"
        :aria-selected="page === index"
        :aria-label="index === 0 ? $t('Home') : $t('My Apps, page {page}', { page: index })"
        class="grid h-full place-items-center rounded-full px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky"
        :class="grab.owner === undefined ? 'pointer-events-auto' : 'pointer-events-none'"
        @click="goTo(index)"
      >
        <HomeIcon
          v-if="index === 0"
          class="size-[9px] transition-colors duration-[250ms] motion-reduce:transition-none"
          :class="page === 0 ? 'text-space' : 'text-space/25'"
        />
        <span
          v-else
          class="block h-[7px] rounded-full transition-[width,background-color] duration-[250ms] motion-reduce:transition-none"
          :class="page === index ? 'w-[18px] bg-space' : 'w-[7px] bg-space/25'"
        />
      </button>
    </div>
  </div>
</template>

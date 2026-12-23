import { nextTick } from 'vue'

export const glideTiming = { duration: 240, easing: 'cubic-bezier(0.2, 0, 0, 1)' }

export async function glide(container: HTMLElement) {
  const before = new Map(Array.from(container.children, element => [element, element.getBoundingClientRect()]))
  await nextTick()
  const after = Array.from(container.children, element => ({ element, from: before.get(element), to: element.getBoundingClientRect() }))
  for (const { element, from, to } of after) {
    const wasVisible = !!from?.height
    if (!to.height || Math.min(to.top, wasVisible ? from.top : to.top) > window.innerHeight)
      continue
    if (!wasVisible)
      element.animate({ opacity: [0, 1], transform: ['translateY(8px)', 'none'] }, glideTiming)
    else if (from.top !== to.top)
      element.animate({ transform: [`translateY(${from.top - to.top}px)`, 'none'] }, glideTiming)
    else if (to.height > from.height)
      element.animate({ clipPath: [`inset(0 0 ${to.height - from.height}px)`, 'inset(0)'] }, glideTiming)
  }
}

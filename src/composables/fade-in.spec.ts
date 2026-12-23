import type { DirectiveBinding, ObjectDirective, VNode } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { vFadeIn } from './fade-in'

const app = vi.hoisted(() => ({ showAnimations: true }))
vi.mock('@/stores/app', () => ({ useApp: () => app }))

function mountImage(complete: boolean) {
  const image = document.createElement('img')
  Object.defineProperty(image, 'complete', { value: complete })
  image.animate = vi.fn();
  (vFadeIn as ObjectDirective<HTMLImageElement>).mounted!(image, {} as DirectiveBinding, {} as VNode<unknown, HTMLImageElement>, null)
  return image
}

describe('vFadeIn', () => {
  beforeEach(() => void (app.showAnimations = true))

  it('hides an image until it loads, then fades it in once', () => {
    const image = mountImage(false)
    expect(image.style.opacity).toBe('0')
    image.dispatchEvent(new Event('load'))
    image.dispatchEvent(new Event('load'))
    expect(image.style.opacity).toBe('')
    expect(image.animate).toHaveBeenCalledOnce()
  })

  it('shows cached images at once', () => {
    expect(mountImage(true).style.opacity).toBe('')
  })

  it('keeps images visible when animations are off', () => {
    app.showAnimations = false
    expect(mountImage(false).style.opacity).toBe('')
  })
})

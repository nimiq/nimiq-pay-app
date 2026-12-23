import type { Directive } from 'vue'
import { useApp } from '@/stores/app'

export const vFadeIn: Directive<HTMLImageElement> = {
  mounted(image) {
    if (image.complete || !useApp().showAnimations)
      return
    image.style.opacity = '0'
    image.addEventListener('load', () => {
      image.style.opacity = ''
      image.animate({ opacity: [0, 1] }, { duration: 200, easing: 'ease-out' })
    }, { once: true })
  },
}

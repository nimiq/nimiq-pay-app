import { describe, expect, it } from 'vitest'
import { applyIconFallback, MINI_APP_FALLBACK_ICON, showFallbackIcon } from './mini-app-icons'

function image() {
  const img = document.createElement('img')
  const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!
  const loads: string[] = []
  Object.defineProperty(img, 'src', {
    get: () => src.get!.call(img),
    set: (value: string) => {
      loads.push(value)
      src.set!.call(img, value)
    },
  })
  return { img, loads, error: { target: img } as unknown as Event }
}

describe('applyIconFallback', () => {
  it('tries Google\'s favicon, then the world icon, marks the world icon and loads nothing after it', () => {
    const { img, loads, error } = image()
    applyIconFallback(error, 'https://shop.example/app')
    expect(loads).toEqual([expect.stringContaining('url=https://shop.example')])
    expect(img.dataset.iconFallback).toBe('google')
    applyIconFallback(error, 'https://shop.example/app')
    expect(loads).toHaveLength(2)
    expect(img.src).toBe(MINI_APP_FALLBACK_ICON)
    expect(img.dataset.iconFallback).toBe('world')
    applyIconFallback(error, 'https://shop.example/app')
    expect(loads).toHaveLength(2)
  })

  it('goes straight to the world icon without a site to ask Google about', () => {
    const { img, loads, error } = image()
    applyIconFallback(error, 'not a url')
    expect(loads).toEqual([MINI_APP_FALLBACK_ICON])
    expect(img.dataset.iconFallback).toBe('world')
  })
})

describe('showFallbackIcon', () => {
  it('puts in the world icon and marks it, so a later fallback leaves it alone', () => {
    const { img, loads, error } = image()
    showFallbackIcon(error)
    expect(loads).toEqual([MINI_APP_FALLBACK_ICON])
    expect(img.dataset.iconFallback).toBe('world')
    applyIconFallback(error, 'https://shop.example/app')
    expect(loads).toHaveLength(1)
  })
})

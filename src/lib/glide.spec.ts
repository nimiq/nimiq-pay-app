import { afterEach, describe, expect, it, vi } from 'vitest'
import { glide } from './glide'

function child(...rects: [top: number, height: number][]) {
  const element = document.createElement('div')
  element.animate = vi.fn()
  element.getBoundingClientRect = vi.fn(() => {
    const [top, height] = rects.length > 1 ? rects.shift()! : rects[0]!
    return new DOMRect(0, top, 100, height)
  })
  return element
}

async function keyframes(element: HTMLElement) {
  const container = document.createElement('div')
  container.append(element)
  await glide(container)
  return vi.mocked(element.animate).mock.calls.map(([frames]) => frames)
}

describe('glide', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('slides moved elements from their old place without animating layout properties', async () => {
    expect(await keyframes(child([100, 40], [160, 40]))).toEqual([{ transform: ['translateY(-60px)', 'none'] }])
  })

  it('fades in an element that was hidden', async () => {
    expect(await keyframes(child([0, 0], [100, 40]))).toEqual([{ opacity: [0, 1], transform: ['translateY(8px)', 'none'] }])
  })

  it('uncovers an element that grew in place', async () => {
    expect(await keyframes(child([100, 40], [100, 90]))).toEqual([{ clipPath: ['inset(0 0 50px)', 'inset(0)'] }])
  })

  it('leaves unchanged, hidden and off-screen elements alone', async () => {
    vi.stubGlobal('innerHeight', 800)
    expect(await keyframes(child([100, 40]))).toEqual([])
    expect(await keyframes(child([100, 40], [0, 0]))).toEqual([])
    expect(await keyframes(child([900, 40], [960, 40]))).toEqual([])
  })
})

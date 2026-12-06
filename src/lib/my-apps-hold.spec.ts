import { describe, expect, it } from 'vitest'
import { placeHoldCard } from './my-apps-hold'

const page = { top: 40, bottom: 800, left: 0, right: 390 }

function box(left: number, top: number, width: number, height: number) {
  return { left, top, right: left + width, bottom: top + height }
}

describe('placeHoldCard', () => {
  it('puts the card 10 px below the tile, centred on it, with the caret pointing up at it', () => {
    expect(placeHoldCard(box(150, 100, 90, 95), 150, page)).toEqual({ top: 205, left: 12, width: 366, caret: { side: 'top', x: 183 } })
    expect(placeHoldCard(box(150, 100, 90, 95), 150, { ...page, right: 1000 })).toEqual({ top: 205, left: 12, width: 366, caret: { side: 'top', x: 183 } })
    expect(placeHoldCard(box(450, 100, 90, 95), 150, { ...page, right: 1000 })).toEqual({ top: 205, left: 312, width: 366, caret: { side: 'top', x: 183 } })
  })

  it('keeps the card 12 px inside the page, and the caret 28 px inside the card', () => {
    expect(placeHoldCard(box(5, 100, 74, 95), 150, page)).toEqual({ top: 205, left: 12, width: 366, caret: { side: 'top', x: 30 } })
    expect(placeHoldCard(box(0, 100, 20, 95), 150, page).caret).toEqual({ side: 'top', x: 28 })
    expect(placeHoldCard(box(370, 100, 20, 95), 150, page).caret).toEqual({ side: 'top', x: 338 })
    expect(placeHoldCard(box(10, 100, 74, 95), 150, { ...page, right: 320 })).toMatchObject({ left: 12, width: 296 })
  })

  it('puts the card above the tile when it would end less than 4 px above the bottom of the page', () => {
    expect(placeHoldCard(box(150, 600, 90, 95), 150, page)).toEqual({ top: 440, left: 12, width: 366, caret: { side: 'bottom', x: 183 } })
    expect(placeHoldCard(box(150, 541, 90, 95), 150, page).caret?.side).toBe('top')
    expect(placeHoldCard(box(150, 542, 90, 95), 150, page).caret?.side).toBe('bottom')
  })

  it('puts the card in the middle, 12 px into the tile and without a caret, when it fits neither below nor above', () => {
    expect(placeHoldCard(box(10, 150, 370, 500), 500, page)).toEqual({ top: 162, left: 12, width: 366 })
    expect(placeHoldCard(box(10, 20, 370, 700), 500, page)).toEqual({ top: 44, left: 12, width: 366 })
    expect(placeHoldCard(box(10, 150, 370, 700), 700, page)).toEqual({ top: 96, left: 12, width: 366 })
    expect(placeHoldCard(box(10, 150, 370, 700), 800, page)).toEqual({ top: 44, left: 12, width: 366 })
  })
})

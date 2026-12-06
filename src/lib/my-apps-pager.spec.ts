import { describe, expect, it } from 'vitest'
import { edgeFlipPage, pageAfterRelease, panDecision, rubberBand } from './my-apps-pager'

describe('panDecision', () => {
  it('waits until the finger has moved 8 px', () => {
    expect(panDecision(5, 0)).toBe('pending')
  })

  it('pans when the move is mostly horizontal', () => {
    expect(panDecision(12, 10)).toBe('pan')
  })

  it('leaves a mostly vertical move alone', () => {
    expect(panDecision(10, 12)).toBe('none')
  })
})

describe('pageAfterRelease', () => {
  it('turns the page past 20 % of the width', () => {
    expect(pageAfterRelease(0, -100, 390, 0.1, 3)).toBe(1)
  })

  it('turns the page on a fast swipe', () => {
    expect(pageAfterRelease(0, -60, 390, 0.5, 3)).toBe(1)
  })

  it('stays put on a short slow swipe', () => {
    expect(pageAfterRelease(1, -60, 390, 0.1, 3)).toBe(1)
  })

  it('goes no further back than Home', () => {
    expect(pageAfterRelease(0, 60, 390, 0.5, 3)).toBe(0)
  })

  it('goes no further than the last page', () => {
    expect(pageAfterRelease(2, -200, 390, 0, 3)).toBe(2)
  })
})

describe('rubberBand', () => {
  it('slows a pull before Home', () => {
    expect(rubberBand(90, 0, 3)).toBe(30)
  })

  it('slows a pull past the last page', () => {
    expect(rubberBand(-90, 2, 3)).toBe(-30)
  })

  it('follows the finger between pages', () => {
    expect(rubberBand(90, 1, 3)).toBe(90)
  })
})

describe('edgeFlipPage', () => {
  it('turns to the next or the previous My Apps page', () => {
    expect(edgeFlipPage(0, 1, 3, true)).toBe(1)
    expect(edgeFlipPage(2, -1, 3, true)).toBe(1)
  })

  it('never turns to Home', () => {
    expect(edgeFlipPage(0, -1, 3, true)).toBeUndefined()
  })

  it('opens a page past the last only while the last page keeps other tiles', () => {
    expect(edgeFlipPage(2, 1, 3, true)).toBe(3)
    expect(edgeFlipPage(2, 1, 3, false)).toBeUndefined()
    expect(edgeFlipPage(3, 1, 3, true)).toBeUndefined()
    expect(edgeFlipPage(3, -1, 3, true)).toBe(2)
  })
})

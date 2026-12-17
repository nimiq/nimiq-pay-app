import type { PanGesture } from './my-apps-pager'
import { describe, expect, it } from 'vitest'
import { edgeFlipPage, pageAfterRelease, panDecision, rubberBand, sampleVelocity, stepAfterRelease } from './my-apps-pager'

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

describe('stepAfterRelease', () => {
  const pressedAt300 = (velocity: number): PanGesture => ({ pointerId: 1, x: 300, y: 0, decision: 'pan', sampleX: 0, sampleTime: 1000, velocity })

  it('turns past 20 % of the width', () => {
    expect(stepAfterRelease(pressedAt300(-0.1), { clientX: 200, timeStamp: 1016 }, 390)).toBe(1)
  })

  it('turns on a fast swipe', () => {
    expect(stepAfterRelease(pressedAt300(-0.5), { clientX: 240, timeStamp: 1016 }, 390)).toBe(1)
  })

  it('stays put on a short slow swipe', () => {
    expect(stepAfterRelease(pressedAt300(-0.1), { clientX: 240, timeStamp: 1016 }, 390)).toBe(0)
  })

  it('turns back on a fast swipe the other way', () => {
    expect(stepAfterRelease(pressedAt300(0.5), { clientX: 360, timeStamp: 1016 }, 390)).toBe(-1)
  })

  it('counts the speed only when the finger lifts within 100 ms of its last move', () => {
    expect(stepAfterRelease(pressedAt300(-0.5), { clientX: 240, timeStamp: 1100 }, 390)).toBe(0)
  })
})

describe('sampleVelocity', () => {
  it('keeps the speed of the last move, and ignores a move with no time between', () => {
    const gesture: PanGesture = { pointerId: 1, x: 300, y: 0, decision: 'pan', sampleX: 300, sampleTime: 1000, velocity: 0 }
    sampleVelocity(gesture, { clientX: 260, timeStamp: 1020 })
    expect(gesture).toMatchObject({ sampleX: 260, sampleTime: 1020, velocity: -2 })
    sampleVelocity(gesture, { clientX: 200, timeStamp: 1020 })
    expect(gesture).toMatchObject({ sampleX: 260, sampleTime: 1020, velocity: -2 })
  })
})

describe('pageAfterRelease', () => {
  it('turns the page by the step', () => {
    expect(pageAfterRelease(0, 1, 3)).toBe(1)
    expect(pageAfterRelease(1, 0, 3)).toBe(1)
  })

  it('goes no further back than Home', () => {
    expect(pageAfterRelease(0, -1, 3)).toBe(0)
  })

  it('goes no further than the last page', () => {
    expect(pageAfterRelease(2, 1, 3)).toBe(2)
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

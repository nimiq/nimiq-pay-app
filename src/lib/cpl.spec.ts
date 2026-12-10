import { describe, expect, it } from 'vitest'
import { isCplAmountMismatch } from './cpl'

describe('isCplAmountMismatch', () => {
  it('accepts a link amount worth the order price', () => {
    expect(isCplAmountMismatch(100, 100)).toBe(false)
  })

  it.each([95, 105])('accepts a link amount exactly 5% off the order price (%s vs 100)', (linkFiatAmount) => {
    expect(isCplAmountMismatch(100, linkFiatAmount)).toBe(false)
  })

  it.each([94.99, 105.01, 50, 27_322])('flags a link amount more than 5% off the order price (%s vs 100)', (linkFiatAmount) => {
    expect(isCplAmountMismatch(100, linkFiatAmount)).toBe(true)
  })

  it.each([0, Number.NaN])('flags a link amount that could not be priced (%s)', (linkFiatAmount) => {
    expect(isCplAmountMismatch(100, linkFiatAmount)).toBe(true)
  })

  it.each([0, -1, Number.NaN])('flags an order price it cannot compare against (%s)', (orderFiatAmount) => {
    expect(isCplAmountMismatch(orderFiatAmount, 100)).toBe(true)
  })
})

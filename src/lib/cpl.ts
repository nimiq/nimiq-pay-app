export const CPL_AMOUNT_MISMATCH_THRESHOLD = 0.05
export const CPL_PRICE_TIMEOUT_MS = 10_000

export function isCplAmountMismatch(orderFiatAmount: number, linkFiatAmount: number) {
  if (!linkFiatAmount || !(orderFiatAmount > 0))
    return true
  return Math.abs(linkFiatAmount - orderFiatAmount) / orderFiatAmount > CPL_AMOUNT_MISMATCH_THRESHOLD
}

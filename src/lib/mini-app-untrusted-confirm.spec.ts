import { beforeEach, describe, expect, it, vi } from 'vitest'
import { trackMiniAppWarningClosed } from '@/lib/analytics'
import { confirmUntrustedMiniApp } from './mini-app-untrusted-confirm'

const { showModal } = vi.hoisted(() => ({ showModal: vi.fn() }))

vi.mock('@/composables/useModal', () => ({
  Modal: { MiniAppWarning: 'MiniAppWarning' },
  useModal: () => ({ showModal }),
}))
vi.mock('@/lib/analytics', () => ({ trackMiniAppWarningClosed: vi.fn() }))

describe('confirmUntrustedMiniApp', () => {
  beforeEach(() => {
    showModal.mockReset()
    vi.mocked(trackMiniAppWarningClosed).mockClear()
  })

  it.each([
    ['confirm', { confirmed: true }, true],
    ['cancel', { confirmed: false }, false],
    ['gesture', undefined, false],
  ])('reports a warning closed with role %s without the address', async (role, data, confirmed) => {
    showModal.mockResolvedValue({ onDidDismiss: async () => ({ role, data }) })
    const normalizedUrl = 'https://xn--exmple-cua.com/'

    await expect(confirmUntrustedMiniApp({ normalizedUrl, rawUrl: 'https://ex\u00E1mple.com/' })).resolves.toBe(confirmed)

    expect(trackMiniAppWarningClosed).toHaveBeenCalledExactlyOnceWith({ confirmed, flagged_chars: 1, link_length: normalizedUrl.length })
  })

  it('reports nothing when the warning could not open', async () => {
    showModal.mockResolvedValue(undefined)

    await expect(confirmUntrustedMiniApp({ normalizedUrl: 'https://example.com/', rawUrl: 'example.com' })).resolves.toBe(false)

    expect(trackMiniAppWarningClosed).not.toHaveBeenCalled()
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { clearSession, getSession, saveSession } from './useMiniAppSession'

const { clearAllCookies, log } = vi.hoisted(() => ({
  clearAllCookies: vi.fn(() => Promise.resolve()),
  log: vi.fn(),
}))

vi.mock('@capgo/capacitor-inappbrowser', () => ({
  InAppBrowser: {
    clearAllCookies,
    addListener: vi.fn(),
    show: vi.fn(),
    close: vi.fn(),
  },
}))

vi.mock('@/composables/useLogger', () => ({
  useLogger: () => ({
    log,
    error: vi.fn(),
  }),
}))

describe('clearSession', () => {
  beforeEach(() => {
    sessionStorage.clear()
    clearAllCookies.mockClear()
  })

  it('removes the persisted session and clears InAppBrowser cookies', async () => {
    saveSession({
      url: 'https://example.com',
      title: 'Example',
      chainId: '0x1',
    })

    expect(sessionStorage.getItem('miniAppSession')).not.toBeNull()

    await clearSession()

    expect(sessionStorage.getItem('miniAppSession')).toBeNull()
    expect(clearAllCookies).toHaveBeenCalledOnce()
  })
})

describe('saveSession', () => {
  beforeEach(() => {
    sessionStorage.clear()
    log.mockClear()
  })

  it.each([
    ['a widget session', 'https://swap.example/?swap=XyZ#x', 'https://swap.example'],
    ['any other launch', 'https://swap.example/?swap=XyZ#x', 'https://swap.example/?swap=XyZ#x'],
  ])('keeps the whole URL and the analytics URL for the relaunch of %s, and logs neither query nor fragment', (_, url, analyticsUrl) => {
    saveSession({ url, title: 'Swap', chainId: '0x1', analyticsUrl })

    expect(getSession()).toMatchObject({ url, analyticsUrl })
    expect(log).toHaveBeenCalledWith('Session saved:', expect.objectContaining({ url: 'https://swap.example/' }))
    expect(JSON.stringify(log.mock.calls)).not.toContain('XyZ')
  })
})

import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TextDecoder, TextEncoder } from 'node:util'
import { runInNewContext } from 'node:vm'
import { createBirpc } from 'birpc'
import type { MockInstance } from 'vitest'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const handleRequest = vi.fn()
let script: string
let closeNative: () => void
let emitFullscreenChange: (enabled: boolean) => void
let emitNimiqAccountsChanged: (accounts: string[]) => void
let addWindowListener: MockInstance<typeof window.addEventListener>

// Exercise the actual injected bundle and RPC transport used by old SDK consumers.
beforeAll(() => {
  const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  execFileSync('pnpm', ['build'], {
    cwd: packageDir,
    stdio: 'pipe',
  })
  script = readFileSync(resolve(packageDir, 'dist/provider.js'), 'utf8')
})

beforeEach(() => {
  handleRequest.mockReset()
  sessionStorage.clear()
  // Each test is a new page: listeners of earlier bundles must not handle its messages.
  addWindowListener = vi.spyOn(window, 'addEventListener')
  const native = createBirpc({ handleRequest }, {
    post: data => window.dispatchEvent(new CustomEvent('messageFromNative', { detail: data })),
    on: (receive) => {
      window.mobileApp = { postMessage: message => receive(message.detail) }
    },
  })
  closeNative = () => native.$close()
  emitFullscreenChange = enabled => (native as any).fullscreenChanged.asEvent(enabled)
  emitNimiqAccountsChanged = accounts => (native as any).nimiqAccountsChanged.asEvent(accounts)
  runProvider()
})

function runProvider() {
  runInNewContext(script, {
    window,
    sessionStorage,
    console,
    Buffer,
    TextDecoder,
    TextEncoder,
    Event,
    CustomEvent,
    crypto,
    setTimeout,
    clearTimeout,
  })
}

describe('Mini App fullscreen API', () => {
  it('requests entry, exit, and current state through the host bridge', async () => {
    handleRequest.mockImplementation(async ({ name }: { name: string }) => name === 'getFullscreen')

    await window.nimiqPay!.requestFullscreen()
    await window.nimiqPay!.exitFullscreen()
    await expect(window.nimiqPay!.getFullscreen()).resolves.toBe(true)
    expect(handleRequest.mock.calls.map(([request]) => request)).toEqual([
      { network: 'host', name: 'setFullscreen', params: { enabled: true } },
      { network: 'host', name: 'setFullscreen', params: { enabled: false } },
      { network: 'host', name: 'getFullscreen' },
    ])
  })

  it('notifies Mini Apps of native exit until unsubscribed', async () => {
    const listener = vi.fn()
    const unsubscribe = window.nimiqPay!.onFullscreenChange(listener)

    emitFullscreenChange(false)
    await Promise.resolve()
    expect(listener).toHaveBeenCalledWith(false)
    const callsBeforeUnsubscribe = listener.mock.calls.length

    unsubscribe()
    emitFullscreenChange(true)
    await Promise.resolve()
    expect(listener).toHaveBeenCalledTimes(callsBeforeUnsubscribe)
  })

  it('propagates native fullscreen errors', async () => {
    handleRequest.mockRejectedValueOnce(new Error('WebView is hidden'))
    await expect(window.nimiqPay!.requestFullscreen()).rejects.toThrow('WebView is hidden')
  })
})

describe('window.nimiqPay.widgets', () => {
  it('is offered to the top frame only', () => {
    expect(window.nimiqPay!.widgets).toBeDefined()
    const top = Object.getOwnPropertyDescriptor(window, 'top')!
    const self = Object.getOwnPropertyDescriptor(window, 'self')!
    const topFrame = {}
    Object.defineProperty(window, 'top', { value: topFrame, configurable: true })
    Object.defineProperty(window, 'self', { value: topFrame, configurable: true })
    try {
      runProvider()
    }
    finally {
      Object.defineProperty(window, 'top', top)
      Object.defineProperty(window, 'self', self)
    }
    expect(window.nimiqPay!.widgets).toBeUndefined()
  })

  it('says which widget format it reads, and keeps it read-only', () => {
    const widgets = window.nimiqPay!.widgets!
    expect(widgets.version).toBe(1)
    expect(() => {
      (widgets as { version: number }).version = 2
    }).toThrow(TypeError)
  })
})

afterEach(() => {
  closeNative()
  for (const [type, listener] of addWindowListener.mock.calls)
    window.removeEventListener(type, listener)
  addWindowListener.mockRestore()
})

describe('Nimiq account updates', () => {
  it('returns the accounts the host pushed without asking the host again', async () => {
    handleRequest.mockResolvedValue(['NQ11 WALLET', 'NQ11 HTLC'])
    await window.nimiq!.listAccounts()
    const listener = vi.fn()
    const disconnectListener = vi.fn()
    window.nimiq!.on('accountsChanged', listener)
    window.nimiq!.on('disconnect', disconnectListener)

    emitNimiqAccountsChanged(['NQ11 WALLET', 'NQ22 HTLC'])
    await vi.waitFor(() => expect(listener).toHaveBeenCalledWith(['NQ11 WALLET', 'NQ22 HTLC']))

    await expect(window.nimiq!.listAccounts()).resolves.toEqual(['NQ11 WALLET', 'NQ22 HTLC'])
    await expect(window.nimiq!.request({ method: 'listAccounts' })).resolves.toEqual(['NQ11 WALLET', 'NQ22 HTLC'])
    expect(handleRequest).toHaveBeenCalledOnce()
    expect(window.nimiq!.connected).toBe(true)
    expect(disconnectListener).not.toHaveBeenCalled()
  })

  it('updates a connected provider from a repeat prompt reply', async () => {
    handleRequest.mockResolvedValue(['NQ11 WALLET', 'NQ11 HTLC'])
    const listener = vi.fn()
    window.nimiq!.on('accountsChanged', listener)
    await window.nimiq!.listAccounts()
    expect(listener).not.toHaveBeenCalled()

    // The page wiped its storage, so this call prompts again while #accounts still holds the old list.
    sessionStorage.clear()
    handleRequest.mockResolvedValue(['NQ11 WALLET', 'NQ22 HTLC'])
    await expect(window.nimiq!.request({ method: 'listAccounts' })).resolves.toEqual(['NQ11 WALLET', 'NQ22 HTLC'])

    await expect(window.nimiq!.listAccounts()).resolves.toEqual(['NQ11 WALLET', 'NQ22 HTLC'])
    expect(listener).toHaveBeenCalledExactlyOnceWith(['NQ11 WALLET', 'NQ22 HTLC'])
    expect(handleRequest).toHaveBeenCalledTimes(2)
  })

  it('keeps accounts pushed while a listAccounts reply is pending', async () => {
    let reply!: (accounts: string[]) => void
    handleRequest.mockReturnValue(new Promise((resolve) => {
      reply = resolve
    }))
    const listener = vi.fn()
    window.nimiq!.on('accountsChanged', listener)
    const pending = Promise.all([window.nimiq!.listAccounts(), window.nimiq!.listAccounts()])
    await vi.waitFor(() => expect(handleRequest).toHaveBeenCalledOnce())

    emitNimiqAccountsChanged(['NQ11 WALLET', 'NQ22 HTLC'])
    await vi.waitFor(() => expect(listener).toHaveBeenCalledWith(['NQ11 WALLET', 'NQ22 HTLC']))
    reply(['NQ11 WALLET', 'NQ11 HTLC'])

    await expect(pending).resolves.toEqual([['NQ11 WALLET', 'NQ22 HTLC'], ['NQ11 WALLET', 'NQ22 HTLC']])
    await expect(window.nimiq!.listAccounts()).resolves.toEqual(['NQ11 WALLET', 'NQ22 HTLC'])
    await expect(window.nimiq!.request({ method: 'listAccounts' })).resolves.toEqual(['NQ11 WALLET', 'NQ22 HTLC'])
    expect(handleRequest).toHaveBeenCalledOnce()
  })
})

describe('injected provider errors', () => {
  it.each([
    ['getBalance', () => window.nimiq!.getBalance('NQ11 UNRELATED')],
    ['request(getBalance)', () => window.nimiq!.request({ method: 'getBalance', params: { address: 'NQ11 UNRELATED' } })],
  ])('forwards %s to the native bridge', async (_name, call) => {
    handleRequest.mockResolvedValue(12_345_678)

    await expect(call()).resolves.toBe(12_345_678)
    expect(handleRequest).toHaveBeenCalledWith({
      network: 'nimiq',
      name: 'getBalance',
      params: { address: 'NQ11 UNRELATED' },
      object: { address: 'NQ11 UNRELATED' },
    })
  })

  it('preserves type and RPC fields for concurrent Nimiq account requests', async () => {
    const error = { code: 4001, type: 'PERMISSION_DENIED', message: 'Permission denied' }
    handleRequest.mockRejectedValue(error)

    const results = await Promise.allSettled([
      window.nimiq!.listAccounts(),
      window.nimiq!.listAccounts(),
    ])

    expect(results).toEqual([
      { status: 'rejected', reason: error },
      { status: 'rejected', reason: error },
    ])
    expect(handleRequest).toHaveBeenCalledTimes(1)
    expect(window.nimiq!.connected).toBe(false)
  })

  it('preserves Nimiq signing rejection without an unhandled native promise', async () => {
    const error = { code: 4001, type: 'PERMISSION_DENIED', message: 'Permission denied' }
    handleRequest.mockRejectedValue(error)

    await expect(window.nimiq!.sign('hello')).rejects.toEqual(error)
  })

  it('preserves the reconciliation hash without resolving an uncertain Nimiq payment', async () => {
    const error = {
      code: -32001,
      type: 'TRANSACTION_OUTCOME_UNKNOWN',
      message: 'The transaction outcome is unknown. It may have been submitted; do not retry.',
      data: { hash: 'staged-hash' },
    }
    handleRequest.mockRejectedValue(error)

    await expect(window.nimiq!.request({
      method: 'sendBasicTransactionWithData',
      params: { recipient: 'NQ22 RECIPIENT', value: 100000, fee: 0, data: 'Payment reference' },
    })).rejects.toEqual(error)
  })

  it('keeps the Ethereum rejection payload unchanged', async () => {
    handleRequest.mockRejectedValue({ code: 4001, type: 'PERMISSION_DENIED', message: 'Permission denied' })

    await expect(window.ethereum!.request({ method: 'eth_requestAccounts' })).rejects.toEqual({
      code: 4001,
      message: 'Permission denied',
    })
  })
})

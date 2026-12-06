import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

const { get, remove, set, preferences, warn } = vi.hoisted(() => ({ get: vi.fn(), remove: vi.fn(), set: vi.fn(), preferences: { get: vi.fn(), set: vi.fn(), remove: vi.fn() }, warn: vi.fn() }))
const app = reactive({ entropy: '', address: 'NQ07 AAAA' })
vi.mock('@aparajita/capacitor-secure-storage', async () => {
  const actual = await vi.importActual<typeof import('@aparajita/capacitor-secure-storage')>('@aparajita/capacitor-secure-storage')
  return { ...actual, SecureStorage: { get, remove, set } }
})
vi.mock('@capacitor/preferences', () => ({ Preferences: preferences }))
vi.mock('@/composables/useLogger', () => ({ useLogger: () => ({ log: vi.fn(), warn, error: vi.fn() }) }))
vi.mock('@/stores/local-wallet', () => ({ useLocalWallet: () => ({ hasLocalWallet: !!app.entropy, localAddress: { toUserFriendlyAddress: () => app.address } }) }))

const { KeychainAccess, StorageError, StorageErrorType } = await import('@aparajita/capacitor-secure-storage')
const { accountKey, currentAccountKey, currentMyAppsKey, installId, myAppsAccountKey, readSavedCopy, readSavedWidgets, saveCopy, widgetAccountKey } = await import('./mini-app-widget-accounts')

beforeEach(() => {
  vi.useRealTimers()
  get.mockReset()
  remove.mockReset().mockResolvedValue(true)
  preferences.get.mockReset().mockResolvedValue({ value: null })
  preferences.set.mockReset().mockResolvedValue(undefined)
  preferences.remove.mockReset().mockResolvedValue(undefined)
  set.mockReset().mockResolvedValue(true)
  warn.mockReset()
  app.entropy = ''
  app.address = 'NQ07 AAAA'
})

describe('the key', () => {
  it('differs by account and does not hold the address', () => {
    const a = widgetAccountKey('NQ07 AAAA')
    expect(a).toMatch(/^miniAppWidgets:v1:[0-9a-f]{64}$/)
    expect(widgetAccountKey('NQ07 BBBB')).not.toBe(a)
    expect(a).not.toContain('AAAA')
  })

  it('is the unlocked wallet\'s, and none while no wallet is unlocked', () => {
    expect(currentAccountKey()).toBeUndefined()
    app.entropy = 'abc'
    expect(currentAccountKey()).toBe(widgetAccountKey('NQ07 AAAA'))
  })

  it('waits for the wallet, which is read after the database opens', async () => {
    const key = accountKey()
    await Promise.resolve()
    app.entropy = 'abc'
    await expect(key).resolves.toBe(widgetAccountKey('NQ07 AAAA'))
  })

  it('gives up waiting for the wallet after 5 s', async () => {
    vi.useFakeTimers()
    const key = accountKey().then(() => 'answered', () => 'failed')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await key).toBe('failed')
  })
})

describe('the install', () => {
  it('gets an id the first time it is asked for, kept where deleting the app clears it, also without crypto.randomUUID', async () => {
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) })
    try {
      const id = await installId()
      expect(id).toMatch(/^[0-9a-f]{32}$/)
      expect(preferences.set).toHaveBeenCalledWith({ key: 'miniAppWidgetsInstall', value: id })
      expect(await installId()).not.toBe(id)
    }
    finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps the id it has', async () => {
    preferences.get.mockResolvedValue({ value: 'this' })
    await expect(installId()).resolves.toBe('this')
    expect(preferences.get).toHaveBeenCalledWith({ key: 'miniAppWidgetsInstall' })
    expect(preferences.set).not.toHaveBeenCalled()
  })

  it('fails when the id cannot be read', async () => {
    preferences.get.mockRejectedValue(new Error('bridge'))
    await expect(installId()).rejects.toThrow('bridge')
    expect(preferences.set).not.toHaveBeenCalled()
  })

  it('fails when a new id cannot be kept, as the next start would have another', async () => {
    preferences.set.mockRejectedValue(new Error('full'))
    await expect(installId()).rejects.toThrow('full')
  })

  it('fails after 5 s without an answer', async () => {
    vi.useFakeTimers()
    preferences.get.mockReturnValue(new Promise(() => {}))
    const id = installId().catch(error => error)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await id).toBeInstanceOf(Error)
  })

  it('gives callers that ask at once on a fresh install one id, kept once', async () => {
    const ids = await Promise.all([installId(), installId()])
    expect(ids[0]).toMatch(/^[0-9a-f]{32}$/)
    expect(ids[1]).toBe(ids[0])
    expect(preferences.set).toHaveBeenCalledExactlyOnceWith({ key: 'miniAppWidgetsInstall', value: ids[0] })
  })

  it('asks again after a failure', async () => {
    preferences.set.mockRejectedValueOnce(new Error('full'))
    await expect(installId()).rejects.toThrow('full')
    const id = await installId()
    expect(id).toMatch(/^[0-9a-f]{32}$/)
    expect(preferences.set).toHaveBeenLastCalledWith({ key: 'miniAppWidgetsInstall', value: id })
  })
})

describe('reading', () => {
  it('asks the device\'s store only, never iCloud, and answers this install\'s copy', async () => {
    get.mockResolvedValue({ install: 'this', widgets: [{ widgetId: 'swap' }] })
    await expect(readSavedWidgets('k', 'this')).resolves.toEqual([{ widgetId: 'swap' }])
    expect(get).toHaveBeenCalledWith('k', false, false)
    expect(remove).not.toHaveBeenCalled()
  })

  it.each([
    ['nothing saved', () => get.mockResolvedValue(null)],
    ['a copy whose widgets are not a list', () => get.mockResolvedValue({ install: 'this', widgets: { widgetId: 'swap' } })],
    ['an entry it can never read', () => get.mockRejectedValue(new StorageError('Invalid data', StorageErrorType.invalidData))],
  ])('answers none for %s, and deletes nothing', async (_, given) => {
    given()
    await expect(readSavedWidgets('k', 'this')).resolves.toEqual([])
    expect(remove).not.toHaveBeenCalled()
  })

  it.each([
    ['a copy from another install', { install: 'old', widgets: [{ widgetId: 'swap' }] }],
    ['a copy in the old shape, a bare list', [{ widgetId: 'swap' }]],
    ['a copy in another shape', { widgetId: 'swap' }],
  ])('ignores and deletes %s', async (_, copy) => {
    get.mockResolvedValue(copy)
    await expect(readSavedWidgets('k', 'this')).resolves.toEqual([])
    expect(remove).toHaveBeenCalledWith('k', false)
  })

  it('takes nothing found where this install saved a copy for a failed read, until the third start in a row', async () => {
    get.mockResolvedValue(null)
    const misses = (value: string | null) => preferences.get.mockImplementation(async ({ key }: { key: string }) => ({ value: key === 'k:misses' ? value : null }))
    misses('0')
    await expect(readSavedWidgets('k', 'this')).rejects.toThrow()
    expect(preferences.set).toHaveBeenLastCalledWith({ key: 'k:misses', value: '1' })
    misses('1')
    await expect(readSavedWidgets('k', 'this')).rejects.toThrow()
    expect(preferences.set).toHaveBeenLastCalledWith({ key: 'k:misses', value: '2' })
    misses('2')
    await expect(readSavedWidgets('k', 'this')).resolves.toEqual([])
    expect(preferences.remove).toHaveBeenCalledWith({ key: 'k:misses' })
    expect(warn).toHaveBeenCalledOnce()
    expect(remove).not.toHaveBeenCalled()
  })

  it('fails when a copy from another install cannot be deleted', async () => {
    get.mockResolvedValue({ install: 'old', widgets: [] })
    remove.mockRejectedValue(new Error('locked'))
    await expect(readSavedWidgets('k', 'this')).rejects.toThrow('locked')
  })

  it.each([
    ['an error of the system', new StorageError('busy', StorageErrorType.osError)],
    ['an unknown error', new StorageError('?', StorageErrorType.unknownError)],
    ['another failure', new Error('bridge')],
  ])('fails on %s, which may pass', async (_, error) => {
    get.mockRejectedValue(error)
    await expect(readSavedWidgets('k', 'this')).rejects.toBe(error)
  })

  it.each([
    ['reading', () => get.mockReturnValue(new Promise(() => {}))],
    ['deleting a copy from another install', () => {
      get.mockResolvedValue({ install: 'old', widgets: [] })
      remove.mockReturnValue(new Promise(() => {}))
    }],
  ])('fails after 5 s without an answer when %s', async (_, given) => {
    vi.useFakeTimers()
    given()
    const read = readSavedWidgets('k', 'this').catch(error => error)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await read).toBeInstanceOf(Error)
  })
})

describe('saving', () => {
  it('saves on this device only, and notes that this install saved a copy', async () => {
    await saveCopy('k', 'this', { widgets: [] })
    expect(set).toHaveBeenCalledWith('k', { install: 'this', widgets: [] }, false, false, KeychainAccess.whenUnlockedThisDeviceOnly)
    expect(preferences.set).toHaveBeenCalledWith({ key: 'k:misses', value: '0' })
  })

  it('notes nothing when the copy could not be saved', async () => {
    set.mockRejectedValue(new Error('locked'))
    await expect(saveCopy('k', 'this', { widgets: [] })).rejects.toThrow('locked')
    expect(preferences.set).not.toHaveBeenCalled()
  })
})

describe('the layout copy', () => {
  it('has a key of its own that differs by account, does not hold the address, and is none while no wallet is unlocked', () => {
    const a = myAppsAccountKey('NQ07 AAAA')
    expect(a).toMatch(/^myApps:v1:[0-9a-f]{64}$/)
    expect(myAppsAccountKey('NQ07 BBBB')).not.toBe(a)
    expect(a).not.toContain('AAAA')
    expect(a).not.toBe(widgetAccountKey('NQ07 AAAA'))
    expect(currentMyAppsKey()).toBeUndefined()
    app.entropy = 'abc'
    expect(currentMyAppsKey()).toBe(a)
  })

  it('saves and reads a layout copy under its own key', async () => {
    await saveCopy('m', 'this', { layout: { pages: [] } })
    expect(set).toHaveBeenCalledWith('m', { install: 'this', layout: { pages: [] } }, false, false, KeychainAccess.whenUnlockedThisDeviceOnly)
    expect(preferences.set).toHaveBeenCalledWith({ key: 'm:misses', value: '0' })
    get.mockResolvedValue({ install: 'this', layout: { pages: [] } })
    await expect(readSavedCopy('m', 'this')).resolves.toEqual({ install: 'this', layout: { pages: [] } })
    expect(get).toHaveBeenCalledWith('m', false, false)
  })

  it('deletes a layout copy from another install', async () => {
    get.mockResolvedValue({ install: 'old', layout: {} })
    await expect(readSavedCopy('m', 'this')).resolves.toBeUndefined()
    expect(remove).toHaveBeenCalledWith('m', false)
  })

  it('counts misses for the layout key apart from the widgets key', async () => {
    get.mockResolvedValue(null)
    preferences.get.mockImplementation(async ({ key }: { key: string }) => ({ value: key === 'm:misses' ? '0' : null }))
    await expect(readSavedCopy('m', 'this')).rejects.toThrow()
    expect(preferences.set).toHaveBeenLastCalledWith({ key: 'm:misses', value: '1' })
    await expect(readSavedWidgets('k', 'this')).resolves.toEqual([])
    expect(preferences.set).toHaveBeenCalledTimes(1)
  })
})

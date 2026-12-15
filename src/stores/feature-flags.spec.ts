import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { isWidgetOriginBlocked, useFeatureFlags } from './feature-flags'

const posthog = vi.hoisted(() => ({
  getFeatureFlag: vi.fn(),
  getFeatureFlagPayload: vi.fn(),
  isFeatureEnabled: vi.fn(),
  reloadFeatureFlags: vi.fn(async () => undefined),
}))

vi.mock('@capawesome/capacitor-posthog', () => ({ Posthog: posthog }))
const preferences = vi.hoisted(() => ({ get: vi.fn(async () => ({ value: null as string | null })), set: vi.fn(async () => undefined) }))
vi.mock('@capacitor/preferences', () => ({ Preferences: preferences }))
const logger = vi.hoisted(() => ({ log: vi.fn(), warn: vi.fn(), error: vi.fn() }))
vi.mock('@/composables/useLogger', () => ({ useLogger: () => logger }))
vi.mock('@/i18n/i18n-setup', () => ({ i18n: { t: (message: string) => message } }))
const lib = vi.hoisted(() => ({ isTestnet: true, isMiniAppsEnabled: true }))
vi.mock('@/lib', () => lib)

describe('maintenance flag for USDT', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    posthog.getFeatureFlag.mockResolvedValue({ value: null })
    posthog.getFeatureFlagPayload.mockResolvedValue({ value: null })
    posthog.isFeatureEnabled.mockResolvedValue({ enabled: false })
  })

  afterEach(() => {
    useFeatureFlags().$dispose()
  })

  it('keeps payments available when the flag is missing', async () => {
    const flags = useFeatureFlags()
    await flushPromises()

    expect(flags.isUsdtMaintenanceActive).toBe(false)
    expect(posthog.getFeatureFlagPayload).not.toHaveBeenCalledWith({ key: 'usdt-maintenance' })
  })

  it('uses the built-in notice when maintenance has no payload', async () => {
    posthog.getFeatureFlag.mockResolvedValue({ value: true })
    const flags = useFeatureFlags()
    await flushPromises()

    expect(flags.isUsdtMaintenanceActive).toBe(true)
    expect(flags.usdtMaintenanceNotice).toBe('USDT payments are temporarily unavailable due to maintenance. Please try again later.')
  })

  it('uses the PostHog notice and clears it when maintenance ends', async () => {
    posthog.getFeatureFlag.mockResolvedValue({ value: true })
    posthog.getFeatureFlagPayload.mockResolvedValue({ value: '  USDT upgrades in progress  ' })
    const flags = useFeatureFlags()
    await flushPromises()

    expect(flags.usdtMaintenanceNotice).toBe('USDT upgrades in progress')

    posthog.getFeatureFlag.mockResolvedValue({ value: false })
    await flags.refreshUsdtMaintenance()
    expect(flags.isUsdtMaintenanceActive).toBe(false)
    expect(flags.usdtMaintenanceNotice).toBe('USDT payments are temporarily unavailable due to maintenance. Please try again later.')
  })

  it('keeps maintenance active if only the payload read fails', async () => {
    posthog.getFeatureFlag.mockResolvedValue({ value: true })
    posthog.getFeatureFlagPayload.mockRejectedValue(new Error('payload unavailable'))
    const flags = useFeatureFlags()
    await flushPromises()

    expect(flags.isUsdtMaintenanceActive).toBe(true)
    expect(flags.usdtMaintenanceNotice).toContain('temporarily unavailable')
  })

  it('keeps payments available if the flag read fails', async () => {
    posthog.getFeatureFlag.mockRejectedValue(new Error('flags unavailable'))
    const flags = useFeatureFlags()
    await flushPromises()

    expect(flags.isUsdtMaintenanceActive).toBe(false)
  })

  it('keeps the last active maintenance state if a later flag read fails', async () => {
    posthog.getFeatureFlag.mockResolvedValue({ value: true })
    posthog.getFeatureFlagPayload.mockResolvedValue({ value: 'Scheduled downtime' })
    const flags = useFeatureFlags()
    await flushPromises()

    posthog.getFeatureFlag.mockRejectedValue(new Error('flags unavailable'))
    await flags.refreshUsdtMaintenance()

    expect(flags.isUsdtMaintenanceActive).toBe(true)
    expect(flags.usdtMaintenanceNotice).toBe('Scheduled downtime')
  })
})

describe('cryptocity points flag', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    posthog.getFeatureFlag.mockResolvedValue({ value: null })
    posthog.getFeatureFlagPayload.mockResolvedValue({ value: null })
  })

  afterEach(() => {
    useFeatureFlags().$dispose()
  })

  it('hides points when the flag is missing', async () => {
    const flags = useFeatureFlags()
    await flushPromises()

    expect(flags.isCryptocityPointsEnabled).toBe(false)
  })

  it('shows points when the flag is on and hides them once it is turned off', async () => {
    posthog.getFeatureFlag.mockImplementation(async ({ key }) => ({ value: key === 'cryptocity-points' }))
    const flags = useFeatureFlags()
    await flushPromises()

    expect(flags.isCryptocityPointsEnabled).toBe(true)

    posthog.getFeatureFlag.mockResolvedValue({ value: false })
    await flags.refreshCryptocityPoints()
    expect(flags.isCryptocityPointsEnabled).toBe(false)
  })

  it('hides points if the flag read fails', async () => {
    posthog.getFeatureFlag.mockRejectedValue(new Error('flags unavailable'))
    const flags = useFeatureFlags()
    await flushPromises()

    expect(flags.isCryptocityPointsEnabled).toBe(false)
  })
})

describe('blocked widget origins', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    lib.isMiniAppsEnabled = true
    posthog.getFeatureFlag.mockResolvedValue({ value: null })
    posthog.getFeatureFlagPayload.mockResolvedValue({ value: null })
    posthog.isFeatureEnabled.mockResolvedValue({ enabled: false })
    preferences.get.mockResolvedValue({ value: null })
    preferences.set.mockResolvedValue(undefined)
  })

  afterEach(() => {
    useFeatureFlags().$dispose()
  })

  function payload(value: unknown) {
    posthog.getFeatureFlagPayload.mockImplementation(async ({ key }: { key: string }) => ({ value: key === 'mini-app-widgets' ? value : null }))
  }

  it('blocks nothing when the flag is missing', async () => {
    const flags = useFeatureFlags()
    await flushPromises()
    expect(flags.blockedWidgetOrigins).toEqual([])
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it.each([
    ['an object', { blockedOrigins: ['https://bad.example'] }],
    ['a JSON string', '{"blockedOrigins":["https://bad.example"]}'],
  ])('reads them from %s', async (_name, value) => {
    payload(value)
    const flags = useFeatureFlags()
    await flushPromises()
    expect(flags.blockedWidgetOrigins).toEqual(['https://bad.example'])
  })

  it.each([
    ['a list', '{blockedOrigins=[https://Bad.Example/app/, *]}', ['https://bad.example', '*']],
    ['an empty list', '{blockedOrigins=[]}', []],
    ['other keys', '{note=incident 12, blockedOrigins=[https://bad.example]}', ['https://bad.example']],
    ['a subdomain entry', '{blockedOrigins=[*.Evil.Example, *]}', ['*.evil.example', '*']],
  ])('reads %s from the text Android hands over for an object payload', async (_name, value, expected) => {
    payload(value)
    const flags = useFeatureFlags()
    await flushPromises()
    expect(flags.blockedWidgetOrigins).toEqual(expected)
  })

  it.each([
    ['in JSON', '["*"]', ['*']],
    ['in JSON, or as the text Android hands over', '[]', []],
    ['in JSON', '["https://A.Example/app/","*"]', ['https://a.example', '*']],
    ['as the text Android hands over', '[*]', ['*']],
    ['as the text Android hands over', '[https://A.Example/app/, *]', ['https://a.example', '*']],
    ['as a list', ['https://A.Example/app/', '*'], ['https://a.example', '*']],
  ])('takes a bare list %s, %j, as the list', async (_form, value, expected) => {
    payload({ blockedOrigins: ['https://bad.example'] })
    const flags = useFeatureFlags()
    await flushPromises()
    payload(value)
    await flags.refreshBlockedWidgetOrigins()
    expect(flags.blockedWidgetOrigins).toEqual(expected)
    expect(logger.warn).not.toHaveBeenCalled()
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('normalises them, keeping *', async () => {
    payload({ blockedOrigins: ['https://Bad.Example/app/', 'https://Other.Example.:443/x', '*.Evil.Example..', '*'] })
    const flags = useFeatureFlags()
    await flushPromises()
    expect(flags.blockedWidgetOrigins).toEqual(['https://bad.example', 'https://other.example', '*.evil.example', '*'])
  })

  it('blocks a host and all its subdomains with a *. entry, on any scheme and port', () => {
    const entries = ['*.evil.example']
    expect(['https://evil.example', 'https://a.b.evil.example:8443', 'http://x.evil.example', 'https://x.evil.example.', 'https://x.evil.example..'].map(origin => isWidgetOriginBlocked(origin, entries))).toEqual([true, true, true, true, true])
    expect(['https://notevil.example', 'https://evil.example.com', 'not a site'].map(origin => isWidgetOriginBlocked(origin, entries))).toEqual([false, false, false])
  })

  it('blocks exact origins only on their scheme and port, and every site with *', () => {
    const entries = ['https://bad.example']
    expect(['https://bad.example', 'http://bad.example', 'https://bad.example:8443', 'https://a.bad.example'].map(origin => isWidgetOriginBlocked(origin, entries))).toEqual([true, false, false, false])
    // The URL parser keeps a trailing dot, the same host in DNS.
    expect(['https://bad.example.', 'https://bad.example..', new URL('https://bad.example.:443/app').origin, 'https://bad.example.:8443'].map(origin => isWidgetOriginBlocked(origin, entries))).toEqual([true, true, true, false])
    expect(isWidgetOriginBlocked('https://bad.example.:8443', ['https://bad.example:8443'])).toBe(true)
    expect(isWidgetOriginBlocked('https://any.example', ['*'])).toBe(true)
  })

  it('takes any URL of the site, a widget\'s folder among them', () => {
    expect(['https://bad.example/app/', 'https://bad.example./app/?x=1#y', 'https://a.evil.example/app/'].map(url => isWidgetOriginBlocked(url, ['https://bad.example', '*.evil.example']))).toEqual([true, true, true])
    expect(isWidgetOriginBlocked('https://good.example/app/', ['https://bad.example', '*.evil.example'])).toBe(false)
  })

  it.each([
    [['*.', 'https://ok.example']],
    [['*.exa mple']],
    [['*.evil.example/app']],
    [['*.evil.example:8443']],
    // The URL parser accepts these hosts, but no site has them, so such a list would only lift blocks.
    [['*.*']],
    [['*.*.evil.example']],
    [['*.evil..example']],
    [['https://*.evil.example']],
    [['https://evil..example']],
    [['https://.evil.example']],
  ])('keeps the last list and logs once for %j', async (entries) => {
    payload({ blockedOrigins: ['https://bad.example'] })
    const flags = useFeatureFlags()
    await flushPromises()
    payload({ blockedOrigins: entries })
    await flags.refreshBlockedWidgetOrigins()
    expect(flags.blockedWidgetOrigins).toEqual(['https://bad.example'])
    expect(logger.warn).toHaveBeenCalledOnce()
    expect(logger.warn).toHaveBeenCalledWith('The blocked widget origins hold an invalid entry; keeping the last list')
  })

  it.each([
    [{ blockedOrigins: 'https://evil.example' }],
    [{ blockedOrigins: null }],
    ['{"blockedOrigins": "https://evil.example"}'],
    ['{"blockedOrigins": ["https://evil.example",]}'],
    ['{blockedOrigins=https://evil.example}'],
    [['evil.example']],
    ['["https://evil.example",]'],
  ])('keeps the last list and logs once for %j, which names a list but holds none', async (value) => {
    payload({ blockedOrigins: ['https://bad.example'] })
    const flags = useFeatureFlags()
    await flushPromises()
    payload(value)
    await flags.refreshBlockedWidgetOrigins()
    await flags.refreshBlockedWidgetOrigins()
    expect(flags.blockedWidgetOrigins).toEqual(['https://bad.example'])
    expect(logger.warn).toHaveBeenCalledExactlyOnceWith('The blocked widget origins hold an invalid entry; keeping the last list')
  })

  it.each([[null], [{}], [{ note: 'incident 12' }], ['{note=incident 12}']])('logs no refused list for %j, which names none', async (value) => {
    payload(value)
    const flags = useFeatureFlags()
    await flushPromises()
    await flags.refreshBlockedWidgetOrigins()
    expect(flags.blockedWidgetOrigins).toEqual([])
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it('logs a refused list once, not on every read, and again for another one', async () => {
    const flags = useFeatureFlags()
    await flushPromises()
    payload({ blockedOrigins: ['bad.example'] })
    await flags.refreshBlockedWidgetOrigins()
    await flags.refreshBlockedWidgetOrigins()
    await flags.refreshBlockedWidgetOrigins()
    expect(logger.warn).toHaveBeenCalledOnce()
    payload('{"blockedOrigins":["*.exa mple"]}')
    await flags.refreshBlockedWidgetOrigins()
    await flags.refreshBlockedWidgetOrigins()
    expect(logger.warn).toHaveBeenCalledTimes(2)
  })

  it('keeps the last list when PostHog cannot answer', async () => {
    payload({ blockedOrigins: ['https://bad.example'] })
    const flags = useFeatureFlags()
    await flushPromises()
    posthog.getFeatureFlagPayload.mockRejectedValue(new Error('offline'))
    await flags.refreshBlockedWidgetOrigins()
    expect(flags.blockedWidgetOrigins).toEqual(['https://bad.example'])
  })

  it.each([
    [null],
    ['not JSON'],
    ['{note=no list}'],
    ['{blockedOrigins=[null]}'],
    ['{blockedOrigins=[42, https://other.example]}'],
    ['{blockedOrigins=[{origin=https://other.example}]}'],
    [42],
    [{ blockedOrigins: 'https://bad.example' }],
    [{ blockedOrigins: [{ origin: 'https://other.example' }] }],
    [{ blockedOrigins: ['other.example'] }],
    [{ blockedOrigins: ['javascript:alert(1)'] }],
    [{}],
  ])('keeps the last list for the payload %j', async (value) => {
    payload({ blockedOrigins: ['https://bad.example'] })
    const flags = useFeatureFlags()
    await flushPromises()
    payload(value)
    await flags.refreshBlockedWidgetOrigins()
    expect(flags.blockedWidgetOrigins).toEqual(['https://bad.example'])
  })

  it('lifts the block only with an empty list', async () => {
    payload({ blockedOrigins: ['https://bad.example'] })
    const flags = useFeatureFlags()
    await flushPromises()
    payload({ blockedOrigins: [] })
    await flags.refreshBlockedWidgetOrigins()
    expect(flags.blockedWidgetOrigins).toEqual([])
  })

  it('saves each list PostHog sends on the device', async () => {
    payload({ blockedOrigins: ['https://Bad.Example/app/'] })
    useFeatureFlags()
    await flushPromises()
    expect(preferences.set).toHaveBeenCalledWith({ key: 'blockedWidgetOrigins', value: JSON.stringify({ blockedOrigins: ['https://bad.example'] }) })
    payload(null)
    preferences.set.mockClear()
    await useFeatureFlags().refreshBlockedWidgetOrigins()
    expect(preferences.set).not.toHaveBeenCalled()
  })

  it('starts from the saved list while PostHog has no answer, also after a restart', async () => {
    preferences.get.mockResolvedValue({ value: JSON.stringify({ blockedOrigins: ['https://bad.example', '*.evil.example'] }) })
    const flags = useFeatureFlags()
    await flushPromises()
    expect(preferences.get).toHaveBeenCalledWith({ key: 'blockedWidgetOrigins' })
    expect(flags.blockedWidgetOrigins).toEqual(['https://bad.example', '*.evil.example'])
  })

  it('lets an answer from PostHog win over a saved list read after it', async () => {
    const saved = Promise.withResolvers<{ value: string }>()
    preferences.get.mockReturnValue(saved.promise)
    payload({ blockedOrigins: ['https://new.example'] })
    const flags = useFeatureFlags()
    await flushPromises()
    expect(flags.blockedWidgetOriginsKnown).toBe(true)
    saved.resolve({ value: JSON.stringify({ blockedOrigins: ['https://old.example'] }) })
    await flushPromises()
    expect(flags.blockedWidgetOrigins).toEqual(['https://new.example'])
  })

  it('saves the latest list when refreshes overlap', async () => {
    preferences.get.mockResolvedValue({ value: JSON.stringify({ blockedOrigins: ['https://bad.example'] }) })
    const flags = useFeatureFlags()
    await flushPromises()
    const firstSave = Promise.withResolvers<undefined>()
    preferences.set.mockReturnValueOnce(firstSave.promise)
    payload({ blockedOrigins: [] })
    const lifting = flags.refreshBlockedWidgetOrigins()
    await flushPromises()
    payload({ blockedOrigins: ['https://bad.example'] })
    const blocking = flags.refreshBlockedWidgetOrigins()
    await flushPromises()
    firstSave.resolve(undefined)
    await Promise.all([lifting, blocking])
    expect(flags.blockedWidgetOrigins).toEqual(['https://bad.example'])
    expect(preferences.set).toHaveBeenLastCalledWith({ key: 'blockedWidgetOrigins', value: JSON.stringify({ blockedOrigins: ['https://bad.example'] }) })
  })

  it('neither saves nor replaces a list that did not change', async () => {
    preferences.get.mockResolvedValue({ value: JSON.stringify({ blockedOrigins: ['https://bad.example'] }) })
    payload({ blockedOrigins: ['https://bad.example'] })
    const flags = useFeatureFlags()
    await flushPromises()
    const list = flags.blockedWidgetOrigins
    await flags.refreshBlockedWidgetOrigins()
    expect(flags.blockedWidgetOrigins).toBe(list)
    expect(preferences.set).not.toHaveBeenCalled()
  })

  it('knows the block once the saved list is read, or could not be read', async () => {
    preferences.get.mockResolvedValue({ value: JSON.stringify({ blockedOrigins: ['https://bad.example'] }) })
    const flags = useFeatureFlags()
    expect(flags.blockedWidgetOriginsKnown).toBe(false)
    await flushPromises()
    expect(flags.blockedWidgetOriginsKnown).toBe(true)
    expect(flags.blockedWidgetOrigins).toEqual(['https://bad.example'])
    flags.$dispose()
    setActivePinia(createPinia())
    preferences.get.mockRejectedValue(new Error('storage'))
    const failed = useFeatureFlags()
    await flushPromises()
    expect(failed.blockedWidgetOriginsKnown).toBe(true)
  })

  it('stops waiting for the saved list after 5 s, and still applies it when it comes', async () => {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const saved = Promise.withResolvers<{ value: string }>()
    preferences.get.mockReturnValue(saved.promise)
    const flags = useFeatureFlags()
    await vi.advanceTimersByTimeAsync(4_999)
    expect(flags.blockedWidgetOriginsKnown).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(flags.blockedWidgetOriginsKnown).toBe(true)
    saved.resolve({ value: JSON.stringify({ blockedOrigins: ['https://bad.example'] }) })
    await flushPromises()
    expect(flags.blockedWidgetOrigins).toEqual(['https://bad.example'])
  })

  it('saves new lists even when the saved one never comes back', async () => {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    preferences.get.mockReturnValue(new Promise(() => {}))
    const flags = useFeatureFlags()
    await vi.advanceTimersByTimeAsync(5_000)
    payload({ blockedOrigins: ['https://bad.example'] })
    await flags.refreshBlockedWidgetOrigins()
    expect(preferences.set).toHaveBeenCalledWith({ key: 'blockedWidgetOrigins', value: JSON.stringify({ blockedOrigins: ['https://bad.example'] }) })
  })

  it('does not let a late read of the saved list hide a newer save', async () => {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const saved = Promise.withResolvers<{ value: string }>()
    preferences.get.mockReturnValue(saved.promise)
    const flags = useFeatureFlags()
    await vi.advanceTimersByTimeAsync(5_000)
    payload({ blockedOrigins: ['https://new.example'] })
    await flags.refreshBlockedWidgetOrigins()
    saved.resolve({ value: JSON.stringify({ blockedOrigins: ['https://old.example'] }) })
    await vi.advanceTimersByTimeAsync(0)
    payload({ blockedOrigins: ['https://old.example'] })
    await flags.refreshBlockedWidgetOrigins()
    expect(preferences.set).toHaveBeenLastCalledWith({ key: 'blockedWidgetOrigins', value: JSON.stringify({ blockedOrigins: ['https://old.example'] }) })
  })

  it('never lets an older answer replace a newer one', async () => {
    const flags = useFeatureFlags()
    await flushPromises()
    const older = Promise.withResolvers<{ value: unknown }>()
    posthog.getFeatureFlagPayload.mockReturnValueOnce(older.promise)
    const first = flags.refreshBlockedWidgetOrigins()
    payload({ blockedOrigins: ['https://new.example'] })
    await flags.refreshBlockedWidgetOrigins()
    older.resolve({ value: { blockedOrigins: ['https://old.example'] } })
    await first
    expect(flags.blockedWidgetOrigins).toEqual(['https://new.example'])
  })

  it('switches widgets off for everyone with *, and only once the list is known', async () => {
    const saved = Promise.withResolvers<{ value: string | null }>()
    preferences.get.mockReturnValue(saved.promise)
    posthog.getFeatureFlagPayload.mockReturnValue(new Promise(() => {}))
    const flags = useFeatureFlags()
    await flushPromises()
    expect(flags.blockedWidgetOriginsKnown).toBe(false)
    expect(flags.widgetsSwitchedOff).toBe(false)
    saved.resolve({ value: JSON.stringify({ blockedOrigins: ['*'] }) })
    await flushPromises()
    expect(flags.widgetsSwitchedOff).toBe(true)
    payload({ blockedOrigins: ['https://a.example'] })
    await flags.refreshBlockedWidgetOrigins()
    expect(flags.widgetsSwitchedOff).toBe(false)
    payload({ blockedOrigins: [] })
    await flags.refreshBlockedWidgetOrigins()
    expect(flags.widgetsSwitchedOff).toBe(false)
  })

  it('keeps working when the saved list cannot be read or written', async () => {
    preferences.get.mockRejectedValue(new Error('storage'))
    preferences.set.mockRejectedValue(new Error('storage'))
    payload({ blockedOrigins: ['https://bad.example'] })
    const flags = useFeatureFlags()
    await flushPromises()
    expect(flags.blockedWidgetOrigins).toEqual(['https://bad.example'])
  })

  describe('reloading the flags', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    // PostHog's reload resolves once its request has started, so the new list only reaches the cache later.
    function payloadChangingAt(at: number) {
      posthog.getFeatureFlagPayload.mockImplementation(async ({ key }: { key: string }) => ({ value: key === 'mini-app-widgets' ? { blockedOrigins: [performance.now() < at ? 'https://old.example' : 'https://new.example'] } : null }))
    }

    it('applies a change that the SDK\'s own fetch at a cold start brings within 30 s, without fetching the flags again', async () => {
      payloadChangingAt(performance.now() + 10_000)
      const flags = useFeatureFlags()
      await vi.advanceTimersByTimeAsync(10_000)
      expect(flags.blockedWidgetOrigins).toEqual(['https://old.example'])
      await vi.advanceTimersByTimeAsync(20_000)
      expect(flags.blockedWidgetOrigins).toEqual(['https://new.example'])
      expect(posthog.reloadFeatureFlags).not.toHaveBeenCalled()
    })

    it('applies a change that lands after a resume\'s reload within 30 s, also soon after start', async () => {
      payloadChangingAt(Number.POSITIVE_INFINITY)
      const flags = useFeatureFlags()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(performance.now()).toBe(60_000)
      payloadChangingAt(performance.now() + 10_000)
      flags.reloadFlags({ force: true })
      expect(posthog.reloadFeatureFlags).toHaveBeenCalledOnce()
      await vi.advanceTimersByTimeAsync(10_000)
      expect(flags.blockedWidgetOrigins).toEqual(['https://old.example'])
      await vi.advanceTimersByTimeAsync(20_000)
      expect(flags.blockedWidgetOrigins).toEqual(['https://new.example'])
    })

    it('reads every flag after a resume\'s reload, and again 5 s and 30 s later', async () => {
      const flags = useFeatureFlags()
      await vi.advanceTimersByTimeAsync(60_000)
      const at = performance.now() + 10_000
      posthog.getFeatureFlag.mockImplementation(async () => ({ value: performance.now() >= at }))
      posthog.getFeatureFlagPayload.mockImplementation(async ({ key }: { key: string }) => ({ value: key === 'usdt-maintenance' && performance.now() >= at ? 'Back soon' : null }))
      flags.reloadFlags({ force: true })
      await vi.advanceTimersByTimeAsync(5_000)
      expect([flags.isUsdtMaintenanceActive, flags.isCryptocityPointsEnabled]).toEqual([false, false])
      await vi.advanceTimersByTimeAsync(25_000)
      expect([flags.isUsdtMaintenanceActive, flags.usdtMaintenanceNotice, flags.isCryptocityPointsEnabled]).toEqual([true, 'Back soon', true])
    })

    it('sets no timers once the store is disposed', async () => {
      const flags = useFeatureFlags()
      flags.$dispose()
      await vi.advanceTimersByTimeAsync(0)
      flags.reloadFlags({ force: true })
      expect(vi.getTimerCount()).toBe(0)
    })

    it('asks PostHog once per forced reload, and resolves once PostHog has', async () => {
      const flags = useFeatureFlags()
      await vi.advanceTimersByTimeAsync(0)
      const reload = Promise.withResolvers<undefined>()
      posthog.reloadFeatureFlags.mockReturnValueOnce(reload.promise)
      let reloaded = false
      void flags.reloadFlags({ force: true }).then(() => reloaded = true)
      await vi.advanceTimersByTimeAsync(0)
      expect(reloaded).toBe(false)
      reload.resolve(undefined)
      await vi.advanceTimersByTimeAsync(0)
      expect(reloaded).toBe(true)
      expect(posthog.reloadFeatureFlags).toHaveBeenCalledOnce()
    })

    it('neither reloads nor reads again at a cold start without Mini Apps', async () => {
      lib.isMiniAppsEnabled = false
      useFeatureFlags()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(posthog.reloadFeatureFlags).not.toHaveBeenCalled()
      expect(posthog.getFeatureFlagPayload.mock.calls.filter(([{ key }]) => key === 'mini-app-widgets')).toHaveLength(1)
    })

    it('still reads the list again when the reload fails', async () => {
      const flags = useFeatureFlags()
      await vi.advanceTimersByTimeAsync(60_000)
      posthog.reloadFeatureFlags.mockRejectedValueOnce(new Error('offline'))
      payloadChangingAt(performance.now() + 10_000)
      flags.reloadFlags({ force: true })
      await vi.advanceTimersByTimeAsync(30_000)
      expect(flags.blockedWidgetOrigins).toEqual(['https://new.example'])
    })

    it('refetches at most every 15 minutes while Home is visible, the first time 15 minutes after start, and never while it is hidden', async () => {
      const flags = useFeatureFlags()
      await vi.advanceTimersByTimeAsync(0)
      // Home ticks every 15 s for an hour, then is hidden for an hour.
      for (let tick = 1; tick < 60; tick++) {
        await vi.advanceTimersByTimeAsync(15_000)
        flags.reloadFlags()
      }
      expect(posthog.reloadFeatureFlags).not.toHaveBeenCalled()
      for (let tick = 60; tick <= 240; tick++) {
        await vi.advanceTimersByTimeAsync(15_000)
        flags.reloadFlags()
      }
      expect(posthog.reloadFeatureFlags).toHaveBeenCalledTimes(4)
      await vi.advanceTimersByTimeAsync(60 * 60_000)
      expect(posthog.reloadFeatureFlags).toHaveBeenCalledTimes(4)
    })

    it('refetches within 15 minutes after the clock is moved back', async () => {
      const flags = useFeatureFlags()
      await vi.advanceTimersByTimeAsync(60_000)
      vi.setSystemTime(Date.now() - 2 * 60 * 60_000)
      for (let tick = 0; tick < 60; tick++) {
        await vi.advanceTimersByTimeAsync(15_000)
        flags.reloadFlags()
      }
      expect(posthog.reloadFeatureFlags).toHaveBeenCalledOnce()
    })
  })
})

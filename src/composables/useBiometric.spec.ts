import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  biometricAuth: {
    authenticate: vi.fn(async () => {}),
    checkBiometry: vi.fn(async () => ({
      isAvailable: true,
      strongBiometryIsAvailable: true,
      biometryType: 'faceId',
      biometryTypes: ['faceId'],
      deviceIsSecure: true,
      reason: '',
      code: 'none',
      strongReason: '',
      strongCode: 'none',
    })),
    addResumeListener: vi.fn(async () => ({ remove: vi.fn() })),
  },
  isBiometricEnabled: { value: true },
  allowFaceUnlock: { value: false },
  platform: 'android',
  logger: { error: vi.fn() },
  secureStorage: {
    get: vi.fn(async () => null),
    set: vi.fn(async () => {}),
  },
}))

vi.mock('@aparajita/capacitor-biometric-auth', () => ({
  AndroidBiometryStrength: { strong: 'strong', weak: 'weak' },
  BiometricAuth: state.biometricAuth,
  BiometryError: class BiometryError extends Error {},
  BiometryErrorType: { none: 'none', userCancel: 'userCancel' },
  BiometryType: { none: 'none' },
}))

vi.mock('@aparajita/capacitor-secure-storage', () => ({
  SecureStorage: state.secureStorage,
  StorageError: class StorageError extends Error {},
}))

vi.mock('pinia', () => ({
  storeToRefs: (store: object) => store,
}))

vi.mock('@/composables/useLogger', () => ({
  useLogger: () => state.logger,
}))

vi.mock('@/composables/useDevice', () => ({
  useDevice: () => ({ isAndroid: state.platform === 'android' }),
}))

vi.mock('@/i18n/i18n-setup', () => ({
  i18n: { t: (message: string) => message },
}))

vi.mock('@/stores/app', () => ({
  useApp: () => ({ isBiometricEnabled: state.isBiometricEnabled, allowFaceUnlock: state.allowFaceUnlock }),
}))

const faceOnlyPhone = {
  isAvailable: true,
  strongBiometryIsAvailable: false,
  biometryType: 'faceAuthentication',
  biometryTypes: ['faceAuthentication'],
  deviceIsSecure: true,
  reason: '',
  code: 'none',
  strongReason: 'no strong biometry',
  strongCode: 'biometryNotAvailable',
}

async function loadBiometric() {
  const { useBiometric } = await import('./useBiometric')
  const biometric = useBiometric()
  await biometric.updateBiometryInfo()
  return biometric
}

describe('useBiometric', () => {
  beforeEach(() => {
    vi.resetModules()
    state.biometricAuth.authenticate.mockClear()
    state.isBiometricEnabled.value = true
    state.allowFaceUnlock.value = false
    state.platform = 'android'
  })

  it('disables biometric and asks to re-enable it when auth succeeds without a stored PIN', async () => {
    const { useBiometric } = await import('./useBiometric')
    const biometric = useBiometric()

    await biometric.updateBiometryInfo()
    const result = await biometric.getPinFromSecureStorage()

    expect(result).toEqual({
      success: false,
      error: 'Something went wrong, please re-enable biometric login',
    })
    expect(state.isBiometricEnabled.value).toBe(false)
  })

  it('unlocks with strong biometry only by default, and offers the app PIN as the way out', async () => {
    const biometric = await loadBiometric()
    state.secureStorage.get.mockResolvedValueOnce('1234' as never)

    await biometric.getPinFromSecureStorage()

    expect(state.biometricAuth.authenticate).toHaveBeenCalledWith(expect.objectContaining({
      androidBiometryStrength: 'strong',
      allowDeviceCredential: false,
      cancelTitle: 'Use PIN',
    }))
  })

  it('unlocks with face, fingerprint or the screen lock on Android once allowed', async () => {
    state.allowFaceUnlock.value = true
    const biometric = await loadBiometric()
    state.secureStorage.get.mockResolvedValueOnce('1234' as never)

    await biometric.getPinFromSecureStorage()

    expect(state.biometricAuth.authenticate).toHaveBeenCalledWith(expect.objectContaining({
      androidBiometryStrength: 'weak',
      allowDeviceCredential: true,
    }))
  })

  it('enables with face, fingerprint or the screen lock once allowed', async () => {
    state.allowFaceUnlock.value = true
    const biometric = await loadBiometric()

    await biometric.setPinToSecureStorage('1234')

    expect(state.biometricAuth.authenticate).toHaveBeenCalledWith(expect.objectContaining({
      androidBiometryStrength: 'weak',
      allowDeviceCredential: true,
    }))
  })

  it('supports a phone with only face unlock once face unlock is allowed', async () => {
    state.biometricAuth.checkBiometry.mockResolvedValueOnce(faceOnlyPhone as never)
    state.allowFaceUnlock.value = true
    const biometric = await loadBiometric()

    expect(biometric.isBiometricSupported.value).toBe(true)
  })

  it('does not support a phone with only face unlock by default', async () => {
    state.biometricAuth.checkBiometry.mockResolvedValueOnce(faceOnlyPhone as never)
    const biometric = await loadBiometric()

    expect(biometric.canUseFaceUnlock.value).toBe(true)
    expect(biometric.isBiometricSupported.value).toBe(false)
  })

  it('does not offer face unlock on a phone with only a screen lock', async () => {
    state.biometricAuth.checkBiometry.mockResolvedValueOnce({ ...faceOnlyPhone, isAvailable: false, biometryType: 'none', biometryTypes: [] } as never)
    state.allowFaceUnlock.value = true
    const biometric = await loadBiometric()

    expect(biometric.canUseFaceUnlock.value).toBe(false)
    expect(biometric.isBiometricSupported.value).toBe(false)
  })

  it('keeps strong biometry on iOS even if the setting is stored as allowed', async () => {
    state.platform = 'ios'
    state.allowFaceUnlock.value = true
    const biometric = await loadBiometric()
    state.secureStorage.get.mockResolvedValueOnce('1234' as never)

    await biometric.getPinFromSecureStorage()

    expect(biometric.canUseFaceUnlock.value).toBe(false)
    expect(state.biometricAuth.authenticate).toHaveBeenCalledWith(expect.objectContaining({ androidBiometryStrength: 'strong' }))
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

const state = vi.hoisted(() => {
  const strongPhone = {
    isAvailable: true,
    strongBiometryIsAvailable: true,
    biometryType: 'faceId',
    biometryTypes: ['faceId'],
    deviceIsSecure: true,
    reason: '',
    code: 'none',
    strongReason: '',
    strongCode: 'none',
  }
  return {
    strongPhone,
    biometricAuth: {
      authenticate: vi.fn(async () => {}),
      checkBiometry: vi.fn(async () => strongPhone),
      addResumeListener: vi.fn(async () => ({ remove: vi.fn() })),
    },
    isBiometricEnabled: { value: true },
    isAndroid: true,
    logger: { error: vi.fn() },
    secureStorage: {
      get: vi.fn(async (): Promise<string | null> => null),
      set: vi.fn(async () => {}),
    },
  }
})

vi.mock('@aparajita/capacitor-biometric-auth', () => ({
  AndroidBiometryStrength: { weak: 'weak', strong: 'strong' },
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

vi.mock('@/composables/useDevice', () => ({
  useDevice: () => ({ isAndroid: state.isAndroid }),
}))

vi.mock('@/composables/useLogger', () => ({
  useLogger: () => state.logger,
}))

vi.mock('@/i18n/i18n-setup', () => ({
  i18n: { t: (message: string) => message },
}))

const allowAnyPhoneUnlock = ref(false)

vi.mock('@/stores/app', () => ({
  useApp: () => ({ isBiometricEnabled: state.isBiometricEnabled, allowAnyPhoneUnlock }),
}))

const faceOnlyPhone = {
  ...state.strongPhone,
  strongBiometryIsAvailable: false,
  biometryType: 'faceAuthentication',
  biometryTypes: ['faceAuthentication'],
  strongReason: 'No strong biometry',
  strongCode: 'biometryNotEnrolled',
}

async function freshBiometric() {
  vi.resetModules()
  const { useBiometric } = await import('./useBiometric')
  const biometric = useBiometric()
  await biometric.updateBiometryInfo()
  return biometric
}

describe('useBiometric', () => {
  beforeEach(() => {
    state.isBiometricEnabled.value = true
    state.isAndroid = true
    allowAnyPhoneUnlock.value = false
    state.biometricAuth.authenticate.mockClear()
    state.secureStorage.set.mockClear()
  })

  it('disables biometric and asks to re-enable it when auth succeeds without a stored PIN', async () => {
    allowAnyPhoneUnlock.value = true
    const biometric = await freshBiometric()

    const result = await biometric.getPinFromSecureStorage()

    expect(result).toEqual({
      success: false,
      error: 'Something went wrong, please re-enable biometric login',
    })
    expect(state.isBiometricEnabled.value).toBe(false)
    expect(allowAnyPhoneUnlock.value).toBe(false)
  })

  it('asks for strong biometry only, without the screen lock, by default', async () => {
    state.secureStorage.get.mockResolvedValueOnce('1234')
    const biometric = await freshBiometric()

    await biometric.getPinFromSecureStorage()

    expect(state.biometricAuth.authenticate).toHaveBeenCalledWith(expect.objectContaining({
      allowDeviceCredential: false,
      androidBiometryStrength: 'strong',
    }))
  })

  it('offers face unlock and the screen lock once any phone unlock is allowed', async () => {
    state.biometricAuth.checkBiometry.mockResolvedValueOnce(faceOnlyPhone)
    state.secureStorage.get.mockResolvedValueOnce('1234')
    allowAnyPhoneUnlock.value = true
    const biometric = await freshBiometric()

    expect(biometric.isBiometricSupported.value).toBe(true)
    const result = await biometric.getPinFromSecureStorage()

    expect(result).toEqual({ success: true, pinCode: '1234' })
    expect(state.biometricAuth.authenticate).toHaveBeenCalledWith(expect.objectContaining({
      allowDeviceCredential: true,
      androidBiometryStrength: 'weak',
    }))
  })

  it('treats a face-only phone as unsupported while any phone unlock is off', async () => {
    state.biometricAuth.checkBiometry.mockResolvedValueOnce(faceOnlyPhone)
    const biometric = await freshBiometric()

    expect(biometric.isBiometricSupported.value).toBe(false)
    expect(biometric.canAllowAnyPhoneUnlock.value).toBe(true)
    expect(await biometric.setPinToSecureStorage('1234')).toEqual({ success: false, error: 'Biometric is not supported on this device' })
    expect(state.biometricAuth.authenticate).not.toHaveBeenCalled()
  })

  it('prompts with the requested unlock methods before the setting is saved', async () => {
    state.biometricAuth.checkBiometry.mockResolvedValueOnce(faceOnlyPhone)
    const biometric = await freshBiometric()

    const result = await biometric.setPinToSecureStorage('1234', true)

    expect(result).toEqual({ success: true })
    expect(state.biometricAuth.authenticate).toHaveBeenCalledWith(expect.objectContaining({
      allowDeviceCredential: true,
      androidBiometryStrength: 'weak',
    }))
    expect(state.secureStorage.set).toHaveBeenCalledWith('pin', '1234')
  })

  it('stores the PIN without a biometric prompt when auth is skipped', async () => {
    state.biometricAuth.checkBiometry.mockResolvedValueOnce(faceOnlyPhone)
    const biometric = await freshBiometric()

    const result = await biometric.setPinToSecureStorage('5678', false, { skipAuth: true })

    expect(result).toEqual({ success: true })
    expect(state.biometricAuth.authenticate).not.toHaveBeenCalled()
    expect(state.secureStorage.set).toHaveBeenCalledWith('pin', '5678')
  })

  it('does not offer any phone unlock on iOS', async () => {
    state.isAndroid = false
    const biometric = await freshBiometric()

    expect(biometric.canAllowAnyPhoneUnlock.value).toBe(false)
  })
})

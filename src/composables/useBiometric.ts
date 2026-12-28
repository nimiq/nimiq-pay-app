import type { CheckBiometryResult } from '@aparajita/capacitor-biometric-auth'
import type { PluginListenerHandle } from '@capacitor/core'
import { AndroidBiometryStrength, BiometricAuth, BiometryError, BiometryErrorType, BiometryType } from '@aparajita/capacitor-biometric-auth'
import { SecureStorage, StorageError } from '@aparajita/capacitor-secure-storage'
import { createSharedComposable } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, ref } from 'vue'
import { useDevice } from '@/composables/useDevice'
import { useLogger } from '@/composables/useLogger'
import { i18n } from '@/i18n/i18n-setup'
import { useApp } from '@/stores/app'

const logger = useLogger('useBiometric')
const pinKey = 'pin'

function _useBiometric() {
  const { isBiometricEnabled, allowAnyPhoneUnlock } = storeToRefs(useApp())
  const { isAndroid } = useDevice()
  const biometry = ref<CheckBiometryResult>({
    isAvailable: false,
    strongBiometryIsAvailable: false,
    biometryType: BiometryType.none,
    biometryTypes: [],
    deviceIsSecure: false,
    reason: '',
    code: BiometryErrorType.none,
    strongReason: '',
    strongCode: BiometryErrorType.none,
  })

  /**
   * On iOS, isAvailable and strongBiometryIsAvailable will always have the same value.
   * On Android, isAvailable will be true if any type of biometry is available, but strongBiometryIsAvailable will be true only if strong biometry is available.
   * For example, on a typical device, if the device supports both fingerprint and face authentication, isAvailable will be true if either is enrolled,
   * but strongBiometryIsAvailable will be true only if fingerprint authentication is enrolled.
   */
  function supportsBiometric(anyPhoneUnlock: boolean) {
    return anyPhoneUnlock ? biometry.value.isAvailable : biometry.value.strongBiometryIsAvailable
  }
  const isBiometricSupported = computed(() => supportsBiometric(allowAnyPhoneUnlock.value))
  const canAllowAnyPhoneUnlock = computed(() => isAndroid && biometry.value.isAvailable)
  const biometricNotSupportedReason = computed(() => biometry.value.reason)
  let appListener: PluginListenerHandle | undefined

  function authenticate(anyPhoneUnlock: boolean) {
    return BiometricAuth.authenticate({
      reason: i18n.t('Unlock Nimiq Pay with your biometric data'),
      cancelTitle: i18n.t('Cancel'),
      androidTitle: i18n.t('Biometric Authentication'),
      androidSubtitle: '',
      androidConfirmationRequired: true,
      allowDeviceCredential: anyPhoneUnlock,
      androidBiometryStrength: anyPhoneUnlock ? AndroidBiometryStrength.weak : AndroidBiometryStrength.strong,
    })
  }

  async function updateBiometryInfo() {
    try {
      biometry.value = await BiometricAuth.checkBiometry()
    }
    catch (error) {
      logger.error('Error checking biometry', error)
    }
  }

  /**
   * Because the availability of biometry can change while the app is in the background, it’s important to check availability when the app resumes.
   * updateBiometryInfo() must be called at least once before calling this method.
   */
  async function addBiometricResumeListener() {
    try {
      appListener = await BiometricAuth.addResumeListener(updateBiometryInfo)
    }
    catch (error) {
      if (error instanceof Error)
        logger.error('Biometric listener error', error.message)
    }
  }

  async function removeBiometricResumeListener() {
    if (appListener) {
      await appListener.remove()
      appListener = undefined
    }
  }

  async function setPinToSecureStorage(pinCode: string, anyPhoneUnlock = allowAnyPhoneUnlock.value, { skipAuth = false } = {}) {
    try {
      if (!skipAuth) {
        if (!supportsBiometric(anyPhoneUnlock))
          return { success: false, error: i18n.t('Biometric is not supported on this device') }

        await authenticate(anyPhoneUnlock)
      }
      await SecureStorage.set(pinKey, pinCode)
      return { success: true }
    }
    catch (error) {
      if (error instanceof BiometryError) {
        logger.error(`BiometryError: ${error.code} - ${error.message}`, { biometry: biometry.value })
        return { success: false, error: `${i18n.t('Error using BiometricAuth')}: ${error.message}` }
      }
      else if (error instanceof StorageError) {
        logger.error(`StorageError: ${error.code} - ${error.message}`, { biometry: biometry.value })
        return { success: false, error: `${i18n.t('Error using SecureStorage')}: ${error.message}` }
      }
      else {
        logger.error(error, { biometry: biometry.value })
        return { success: false, error: i18n.t('An unknown error occurred, biometric cannot be used') }
      }
    }
  }

  async function getPinFromSecureStorage() {
    try {
      if (!isBiometricSupported.value)
        return { success: false, error: i18n.t('Biometric is not supported on this device') }

      if (!isBiometricEnabled.value)
        return { success: false, error: null }

      await authenticate(allowAnyPhoneUnlock.value)
      const pinCode = await SecureStorage.get(pinKey)
      if (!pinCode) {
        isBiometricEnabled.value = false
        allowAnyPhoneUnlock.value = false
        return { success: false, error: i18n.t('Something went wrong, please re-enable biometric login') }
      }
      return { success: true, pinCode }
    }
    catch (error) {
      if (error instanceof BiometryError) {
        logger.error(`BiometryError: ${error.code} - ${error.message}`, { biometry: biometry.value })
        // This error message are already in the phone's language
        return { success: false, error: error.message, errorType: error.code }
      }
      else if (error instanceof StorageError) {
        logger.error(`StorageError: ${error.code} - ${error.message}`, { biometry: biometry.value })
        return { success: false, error: `${i18n.t('Error using SecureStorage')}: ${error.message}`, errorType: error.code }
      }
      else {
        logger.error(error, { biometry: biometry.value })
        return { success: false, error: i18n.t('An unknown error ocurred, please manually input your PIN') }
      }
    }
  }

  return {
    isBiometricEnabled,
    allowAnyPhoneUnlock,
    isBiometricSupported,
    canAllowAnyPhoneUnlock,
    biometricNotSupportedReason,
    updateBiometryInfo,
    addBiometricResumeListener,
    removeBiometricResumeListener,
    setPinToSecureStorage,
    getPinFromSecureStorage,
    BiometryErrorType,
  }
}

export const useBiometric = createSharedComposable(_useBiometric)

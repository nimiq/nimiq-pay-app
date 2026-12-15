import { Haptics, NotificationType } from '@capacitor/haptics'
import { toastController } from '@ionic/vue'
import { createSharedComposable } from '@vueuse/core'
import { ref } from 'vue'
import { toastError, toastSpinner, toastSuccess, toastWarning } from '@/components/icons'
import { useLogger } from '@/composables/useLogger'

const logger = useLogger('useToast.ts')

function _useToast() {
  const toast = ref<HTMLIonToastElement | null>(null)
  const toastMessage = ref('')
  let toastSubtitle: string | undefined
  let toastHasAction = false
  let presentPromise: Promise<void> | null = null
  let toastId = 0

  async function setToast({ message, subtitle, type = 'success', keepOpen, duration = 3 * 1e3, action, position = 'top', positionAnchor, htmlAttributes, onDidDismiss }: Toast) {
    if (message === toastMessage.value && subtitle === toastSubtitle && !action && !toastHasAction)
      return
    const previousCleared = clearToast()
    const id = ++toastId
    toastMessage.value = message
    toastSubtitle = subtitle
    toastHasAction = !!action

    if (type === 'error')
      logger.error(message)
    else logger.log(message)

    await previousCleared
    const newToast = await toastController.create({
      header: subtitle === undefined ? undefined : message,
      message: subtitle ?? message,
      buttons: action && [{ text: action.label, handler: action.run }],
      duration: keepOpen ? undefined : duration,
      icon: {
        success: toastSuccess,
        warning: toastWarning,
        error: toastError,
        spinner: toastSpinner,
      }[type],
      cssClass: subtitle === undefined ? 'notification-alert-toast' : ['notification-alert-toast', 'two-line-alert-toast'],
      position,
      // Ionic measures a hidden anchor at the top of the screen and puts the toast off screen above it
      positionAnchor: positionAnchor && document.getElementById(positionAnchor)?.offsetParent ? positionAnchor : undefined,
      swipeGesture: 'vertical',
      htmlAttributes,
    })
    if (id !== toastId) {
      // Never presented, so dismiss() would be a no-op and leave the element in the DOM
      newToast.remove()
      onDidDismiss?.()
      return
    }
    toast.value = newToast
    presentPromise = newToast.present()

    const hapticType = {
      success: NotificationType.Success,
      warning: NotificationType.Warning,
      error: NotificationType.Error,
      spinner: undefined,
    }[type]
    if (hapticType)
      Haptics.notification({ type: hapticType })

    await newToast.onDidDismiss()
    onDidDismiss?.()
    if (toast.value === newToast) {
      toast.value = null
      presentPromise = null
    }
    if (id === toastId) {
      toastMessage.value = ''
      toastSubtitle = undefined
      toastHasAction = false
    }
  }

  async function clearToast(message?: string) {
    if (message !== undefined && message !== toastMessage.value)
      return
    toastId++
    toastMessage.value = ''
    toastSubtitle = undefined
    toastHasAction = false
    const t = toast.value
    if (!t)
      return
    // Wait for present() to finish before dismissing. Without this, dismiss()
    // called mid-present is dropped on iOS and the toast lingers.
    if (presentPromise) {
      try {
        await presentPromise
      }
      catch {}
    }
    await t.dismiss()
  }

  return {
    toast,
    setToast,
    clearToast,
  }
}

export const useToast = createSharedComposable(_useToast)

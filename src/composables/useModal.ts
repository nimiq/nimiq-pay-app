import type { ComponentProps, ComponentRef } from '@ionic/core'
import type { FeatureName } from '@/lib/analytics'
import { createAnimation, modalController } from '@ionic/vue'
import { createSharedComposable } from '@vueuse/core'
import { defineAsyncComponent } from 'vue'
import { useLogger } from '@/composables/useLogger'
import { trackFeatureOpened } from '@/lib/analytics'

const logger = useLogger('useModal')

export type CloseRole = 'confirm' | 'cancel'

export enum Modal {
  AutoDepositThreshold = '@/modals/AutoDepositThresholdModal.vue',
  DeletePoints = '@/modals/DeletePointsModal.vue',
  Disclaimer = '@/modals/DisclaimerModal.vue',
  Dev = '@/modals/DevModal.vue',
  EnableBiometric = '@/modals/EnableBiometricModal.vue',
  ExpiringPoints = '@/modals/ExpiringPointsModal.vue',
  HtlcHistoryCheck = '@/modals/HtlcHistoryCheckModal.vue',
  LogoutConfirm = '@/modals/LogOutModal/Confirm.vue',
  LogoutWarning = '@/modals/LogOutModal/Warning.vue',
  LongTimeNoSee = '@/modals/LongTimeNoSeeModal.vue',
  Menu = '@/modals/MenuModal.vue',
  Points = '@/modals/PointsModal.vue',
  MiniApps = '@/modals/MiniAppsModal.vue',
  MiniAppWarning = '@/modals/MiniAppWarningModal.vue',
  Task = '@/modals/TaskModal.vue',
  Referral = '@/modals/ReferralModal.vue',
  SecretFeatures = '@/modals/SecretFeaturesModal.vue',
  Changelog = '@/modals/ChangelogModal.vue',
}

function push(leaving: boolean) {
  return (baseEl: HTMLElement) => {
    const root = baseEl.shadowRoot ?? baseEl
    const behind = baseEl.parentElement?.querySelector<HTMLElement>(':scope > ion-router-outlet')
    const span = (hidden: string | number, shown: string | number) => (leaving ? [shown, hidden] : [hidden, shown]) as [string | number, string | number]
    const animation = createAnimation()
      .duration(leaving ? 300 : 500)
      .easing(leaving ? 'cubic-bezier(0.4,0,0.2,1)' : 'cubic-bezier(0.32,0.72,0,1)')
      .addAnimation([
        createAnimation().addElement(root.querySelector('ion-backdrop')!).fromTo('opacity', ...span(0.01, 0.12)),
        createAnimation().addElement(root.querySelector('.modal-wrapper')!).beforeStyles({ 'box-shadow': '-12px 0 32px #1f234833' }).afterClearStyles(['box-shadow']).fromTo('transform', ...span('translateX(100%)', 'translateX(0)')).fromTo('opacity', 1, 1),
      ])
    if (behind)
      animation.addAnimation(createAnimation().addElement(behind).fill('none').fromTo('transform', ...span('translateX(0)', 'translateX(-28%)')))
    return animation
  }
}

interface ModalAnalyticsOptions {
  featureName: FeatureName
  source: string
}

function _useModal() {
  const allModals: HTMLIonModalElement[] = []

  async function showModal(modal: Modal, options?: { isOnTop?: boolean, isFullscreen?: boolean, isSmall?: boolean, showHandle?: boolean, componentProps?: ComponentProps<ComponentRef>, canDismiss?: boolean, analytics?: ModalAnalyticsOptions, push?: boolean }): Promise<HTMLIonModalElement | undefined> {
    const { isOnTop, isFullscreen, isSmall, showHandle, componentProps, canDismiss = true, analytics, push: pushed } = options || {}
    if (import.meta.env.MODE === 'development')
      logger.log('showModal', modal)

    let component: ComponentRef = null
    if (!isOnTop && (await modalController.getTop())?.canDismiss !== false)
      await closeModal()

    // Lazy loading of modals, we need to do this because dynamic import is not supported by Vite
    switch (modal) {
      case Modal.AutoDepositThreshold:
        component = defineAsyncComponent(() => import(Modal.AutoDepositThreshold))
        break
      case Modal.DeletePoints:
        component = defineAsyncComponent(() => import(Modal.DeletePoints))
        break
      case Modal.Disclaimer:
        component = defineAsyncComponent(() => import(Modal.Disclaimer))
        break
      case Modal.EnableBiometric:
        component = defineAsyncComponent(() => import(Modal.EnableBiometric))
        break
      case Modal.ExpiringPoints:
        component = defineAsyncComponent(() => import(Modal.ExpiringPoints))
        break
      case Modal.LogoutConfirm:
        component = defineAsyncComponent(() => import(Modal.LogoutConfirm))
        break
      case Modal.LogoutWarning:
        component = defineAsyncComponent(() => import(Modal.LogoutWarning))
        break
      case Modal.LongTimeNoSee:
        component = defineAsyncComponent(() => import(Modal.LongTimeNoSee))
        break
      case Modal.HtlcHistoryCheck:
        component = defineAsyncComponent(() => import(Modal.HtlcHistoryCheck))
        break
      case Modal.Menu:
        component = defineAsyncComponent(() => import(Modal.Menu))
        break
      case Modal.Points:
        component = defineAsyncComponent(() => import(Modal.Points))
        break
      case Modal.MiniApps:
        component = (await import(Modal.MiniApps)).default
        break
      case Modal.MiniAppWarning:
        component = defineAsyncComponent(() => import(Modal.MiniAppWarning))
        break
      case Modal.Task:
        component = defineAsyncComponent(() => import(Modal.Task))
        break
      case Modal.Referral:
        component = defineAsyncComponent(() => import(Modal.Referral))
        break
      case Modal.Dev:
        component = defineAsyncComponent(() => import(Modal.Dev))
        break
      case Modal.SecretFeatures:
        component = defineAsyncComponent(() => import(Modal.SecretFeatures))
        break
      case Modal.Changelog:
        component = defineAsyncComponent(() => import(Modal.Changelog))
        break
    }

    const modalToShow = await modalController.create({
      component,
      handle: showHandle ?? false,
      handleBehavior: showHandle ? 'cycle' : undefined,
      canDismiss,
      initialBreakpoint: isFullscreen ? undefined : 1,
      breakpoints: isFullscreen ? undefined : [0, 1],
      componentProps,
      ...(pushed && (await import('@/stores/app')).useApp().showAnimations
        ? { enterAnimation: push(false), leaveAnimation: push(true) }
        : {}),
    })
    if (isSmall) {
      modalToShow.style.setProperty('--height', 'auto')
      // Ionic 9 caps content-sized sheets at the screen height so ion-content can scroll. Small sheets have no
      // ion-content, so the cap clips their bottom buttons; keep Ionic 8's uncapped height.
      modalToShow.style.setProperty('--max-height', 'auto')
    }
    if (isFullscreen) {
      modalToShow.style.setProperty('--border-radius', '0')
      modalToShow.style.setProperty('--width', '100%')
      modalToShow.style.setProperty('--height', '100%')
    }

    allModals.unshift(modalToShow)
    await modalToShow.present()

    if (analytics) {
      const { useApp } = await import('@/stores/app')
      trackFeatureOpened({
        featureName: analytics.featureName,
        source: analytics.source,
        channel: 'modal',
        activeAsset: useApp().activeAsset,
      })
    }

    return modalToShow
  }

  async function closeModal({ modal: modalToClose, data = null, role = 'confirm' }: { modal?: HTMLIonModalElement, data?: any, role?: CloseRole } = {}) {
    const modal = modalToClose || await modalController.getTop()

    if (import.meta.env.MODE === 'development')
      logger.log('closeModal', modal)

    if (modal) {
      if (typeof modal.canDismiss !== 'function')
        modal.canDismiss = true
      await modal.dismiss(data, role)
    }
  }

  async function closeAllModals() {
    const modal = await modalController.getTop()

    allModals.forEach(async (modal) => {
      if (modal)
        await modal.dismiss()
    })
    if (modal)
      await modal.dismiss()
  }

  return {
    closeModal,
    closeAllModals,
    showModal,
  }
}

export const useModal = createSharedComposable(_useModal)

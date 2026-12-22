import type { Slots } from 'vue'
import type { FeatureName } from '@/lib/analytics'
import type { Flow, FlowHookCb, FlowInit, PaymentRequestData, State, StepInitOptions } from '@/lib/flows/steps.types'
import type { PartialSendTxArgs } from '@/types/transactions'
import { modalController } from '@ionic/vue'
import { h, ref } from 'vue'

import FlowCmp from '@/components/Flow.vue'

import { useLogger } from '@/composables/useLogger'
import { Modal, useModal } from '@/composables/useModal'
import { i18n } from '@/i18n/i18n-setup'
import {
  buildPaymentAnalyticsProps,
  finishPaymentAnalytics,
  reportCriticalError,
  trackFeatureOpened,
  trackPaymentCancelled,
  trackPaymentCompleted,
  trackPaymentFailed,
  trackPaymentUnknown,
  trackWalletCreated,
  trackWalletImported,
} from '@/lib/analytics'
import { Asset, assetToPaymentMethod } from '@/lib/assets'
import { FlowName, StepName } from '@/lib/flows/steps.types'
import { isPaymentTransferType, PaymentMethod, Rail, Transfer } from '@/types/transactions'

const logger = useLogger('flows/index.ts')

const LIGHTNING_SETTLEMENT_WAIT_MS = 45_000
const CPL_ORDER_RECHECK_TIMEOUT_MS = 15_000

const FEATURE_FLOW_MAP: Partial<Record<FlowName, FeatureName>> = {
  [FlowName.Payment]: 'pay',
  [FlowName.NimTopUp]: 'top_up',
  [FlowName.NimWithdraw]: 'withdraw',
  [FlowName.Backup]: 'backup',
  [FlowName.VerifyPhone]: 'verify_phone',
}

async function completeWalletSetup(
  state: State,
  entryMethod: 'create' | 'create_with_promo_code',
  { err }: Parameters<NonNullable<Flow['onDone']>>[1],
) {
  const [
    { default: router },
    { useDecrypt },
    { useApp },
  ] = await Promise.all([import('@/router'), import('@/composables/useDecrypt'), import('@/stores/app')])
  if (!useDecrypt().decrypted.value)
    return err(i18n.t('Something went wrong decrypting the database'))

  state[StepName.PinCode] = ''
  state[StepName.PinCodeConfirm] = ''

  await router.replace('/app')
  trackWalletCreated({
    entryMethod,
    hasReferralCode: entryMethod === 'create_with_promo_code',
  })

  const { phoneNumberVerified } = useApp()
  if (phoneNumberVerified) {
    await useModal().showModal(Modal.Points)
    return { prevent: true }
  }
}

const loginFlow: FlowInit = async () => {
  const { recoveryWordsStep, pinCodeStep, pinCodeConfirmStep, enableBiometricStep, getNotifiedStep } = await import('./steps')
  const flowName = FlowName.Login
  const steps = await Promise.all([
    recoveryWordsStep,
    pinCodeStep,
    pinCodeConfirmStep,
    enableBiometricStep,
    getNotifiedStep,
  ].map(s => s({ flowName })))
  const onDone: Flow['onDone'] = async (state, { err }) => {
    const [
      { default: router },
      { useDecrypt },
      { useApp },
    ] = await Promise.all([import('@/router'), import('@/composables/useDecrypt'), import('@/stores/app')])
    if (!useDecrypt().decrypted.value) {
      err(i18n.t('Something went wrong decrypting the database'))
      return
    }

    state[StepName.PinCode] = ''

    await router.replace('/app')
    trackWalletImported()
    const { phoneNumberVerified } = useApp()
    if (phoneNumberVerified) {
      await useModal().showModal(Modal.Points)
      return { prevent: true }
    }
  }
  const onCancel: Flow['onCancel'] = async () => {
    const [
      { default: router },
      { useApp },
    ] = await Promise.all([import('@/router'), import('@/stores/app')])
    const hasLocalWallet = !!useApp().entropy
    if (hasLocalWallet)
      await router.replace('/app')
  }
  return { flowName, steps, onDone, onCancel }
}

const setupFlow: FlowInit = async () => {
  const { pinCodeStep, pinCodeConfirmStep, enableBiometricStep, getNotifiedStep } = await import('./steps')
  const flowName = FlowName.Setup
  const steps = await Promise.all([
    pinCodeStep,
    pinCodeConfirmStep,
    enableBiometricStep,
    getNotifiedStep,
  ].map(s => s({ flowName })))
  const onDone: FlowHookCb = async (state, options) => completeWalletSetup(state, 'create', options)
  const onCancel: Flow['onCancel'] = async () => {
    const [
      { default: router },
      { useApp },
    ] = await Promise.all([import('@/router'), import('@/stores/app')])
    const hasLocalWallet = !!useApp().entropy
    if (hasLocalWallet)
      await router.replace('/app')
  }
  return { flowName, steps, onDone, onCancel }
}

const verifyPhoneFlow: FlowInit = async () => {
  const { phoneNumberStep, phoneNumberConfirmStep } = await import('./steps')
  const flowName = FlowName.VerifyPhone
  const steps = await Promise.all([
    phoneNumberStep,
    phoneNumberConfirmStep,
  ].map(s => s({ flowName })))
  const onDone: Flow['onDone'] = async () => {
    useModal().showModal(Modal.Points)
    return { prevent: true }
  }
  return { flowName, steps, onDone }
}

const setupWithPromoCodeFlow: FlowInit = async () => {
  const { promoCodeStep, pinCodeStep, pinCodeConfirmStep, enableBiometricStep, phoneNumberStep, phoneNumberConfirmStep, getNotifiedStep } = await import('./steps')
  const flowName = FlowName.SetupWithPromoCode
  const stepOptions: StepInitOptions = { goBackBy: 2, skipAheadBy: 2 }
  const steps = await Promise.all([
    promoCodeStep,
    pinCodeStep,
    pinCodeConfirmStep,
    enableBiometricStep,
    (options: StepInitOptions) => phoneNumberStep({ ...options, ...stepOptions }),
    phoneNumberConfirmStep,
    getNotifiedStep,
  ].map(s => s({ flowName })))
  const onDone: FlowHookCb = async (state, options) => completeWalletSetup(state, 'create_with_promo_code', options)
  const onCancel: Flow['onCancel'] = async () => {
    const [
      { default: router },
      { useApp },
    ] = await Promise.all([import('@/router'), import('@/stores/app')])
    const hasLocalWallet = !!useApp().entropy
    if (hasLocalWallet)
      await router.replace('/app')
  }
  return { flowName, steps, onDone, onCancel }
}

const onBoardingPointsFlow: FlowInit = async () => {
  const { onBoardingPoints } = await import('./steps')
  const flowName = FlowName.OnBoardingPoints
  const steps = [await onBoardingPoints({ flowName })]
  const onDone: Flow['onDone'] = async () => {
    const { useApp } = await import('@/stores/app')
    const { phoneNumberVerified } = useApp()
    if (phoneNumberVerified)
      await useModal().showModal(Modal.Points)
    else
      await initializeFlow(FlowName.VerifyPhone)
    return { prevent: true }
  }
  return { flowName, steps, onDone }
}

const onBoardingBluecodeFlow: FlowInit = async () => {
  const { onBoardingBluecode1, onBoardingBluecode2, onBoardingBluecode3 } = await import('./steps')
  const flowName = FlowName.OnBoardingBluecode
  const steps = (await Promise.all([onBoardingBluecode1, onBoardingBluecode2, onBoardingBluecode3].map(s => s({ flowName }))))
  return { flowName, steps }
}

const paymentFlow: FlowInit = async () => {
  const [
    { qrCodeScannerStep, bluecodeNotAvailableStep, paymentRequestManualInputStep, paymentAmountInputStep, paymentPreviewStep, pinCodeStep },
    { QRDataFormat },
    { useApp },
  ] = await Promise.all([import('./steps'), import('@/composables/useStringParser'), import('@/stores/app')])

  if (!useApp().isNimiqAsset) {
    const { usePolygonUsdt } = await import('@/stores/polygon-usdt')
    const polygonUsdt = usePolygonUsdt()
    polygonUsdt.primeTransferFee().catch(error => logger.error('Failed to warm Polygon transfer fee snapshot', error))
  }

  const flowName = FlowName.Payment
  const steps = (await Promise.all([
    (options: StepInitOptions) => qrCodeScannerStep({ ...options, allowGoBack: false, props: { expect: QRDataFormat.PaymentRequest } }),
    __ENABLE_BLUECODE__ ? (options: StepInitOptions) => bluecodeNotAvailableStep({ ...options, allowGoBack: false }) : undefined,
    paymentRequestManualInputStep,
    paymentAmountInputStep,
    paymentPreviewStep,
    pinCodeStep,
  ].filter(s => s !== undefined).map(s => s({ flowName }))))

  const onDone: Flow['onDone'] = async (state, { err }) => {
    const { markAsUnknownTransactionTitle } = await import('@/types/transactions')

    const nimPaymentRequest = state[StepName.QRCodeScanner]
    const payWithPuntos = state[StepName.PaymentPreview]?.payWithPuntos

    const objectHasData = (obj: Record<string, unknown>) => typeof obj === 'object' && Object.keys(obj).length > 0

    if (typeof nimPaymentRequest === 'string' || !nimPaymentRequest)
      throw new Error(`${flowName} flow expected a parsed payment request`)

    const isNimPaymentRequest = objectHasData(nimPaymentRequest)

    if (payWithPuntos && !isNimPaymentRequest) {
      const msg = 'User can only pay with puntos if they have scanned a payment request'
      const error = new Error(msg)
      reportCriticalError(error, { flow: flowName })
      throw error
    }

    let payment: { method: PaymentMethod.NIM | PaymentMethod.USDT | PaymentMethod.Points, request: PaymentRequestData }
    if (isNimPaymentRequest)
      payment = { method: (payWithPuntos ? PaymentMethod.Points : assetToPaymentMethod(nimPaymentRequest.asset || Asset.NIM)) as PaymentMethod.NIM | PaymentMethod.USDT | PaymentMethod.Points, request: nimPaymentRequest }
    else
      throw new Error(`Unexpected payment method. Expected one of ${JSON.stringify({ payWithPuntos })}`)

    const request = 'request' in payment ? payment.request : undefined
    const previewState = state[StepName.PaymentPreview]
    const analyticsProps = buildPaymentAnalyticsProps({
      asset: request?.asset || Asset.NIM,
      paymentMethod: payment.method,
      payWithPuntos: payment.method === PaymentMethod.Points,
      rail: request?.rail,
      amount: request?.amount || 0,
      transfer: request?.transfer,
      cplRecipientCheck: request?.cplRecipientCheck,
      hasMessage: !!request?.message,
    })
    const setPaymentAnalyticsStatus = (status: 'completed' | 'failed' | 'cancelled' | 'unknown') => {
      if (previewState?.paymentAnalytics)
        previewState.paymentAnalytics = finishPaymentAnalytics(previewState.paymentAnalytics, status)
    }
    const failPayment = (errorMessage: string) => {
      setPaymentAnalyticsStatus('failed')
      trackPaymentFailed({ ...analyticsProps, error_reason: errorMessage })
      return err(errorMessage)
    }
    const settleWithinWait = <T>(settlement: Promise<T>) => Promise.race([
      settlement,
      new Promise<undefined>(resolve => setTimeout(resolve, LIGHTNING_SETTLEMENT_WAIT_MS)),
    ])
    const showSettlementPending = async (reason: string) => {
      setPaymentAnalyticsStatus('unknown')
      trackPaymentUnknown({
        ...analyticsProps,
        error_reason: reason,
        duration_ms: Date.now() - (previewState?.paymentAnalytics?.startedAt || Date.now()),
      })
      const { useToast } = await import('@/composables/useToast')
      useToast().setToast({
        message: i18n.t('Payment sent. Waiting for Lightning confirmation; it will be refunded automatically if it fails.'),
      })
    }

    if (payment.request.rail === Rail.CryptoPaymentLink && payment.request.paymentRef) {
      const [{ isCplOrderPayable, useCplApi }, { promiseWithTimeout }] = await Promise.all([import('@/composables/useApi'), import('@/lib/utils')])
      const recheck = await promiseWithTimeout(useCplApi().getOrderById({ id: payment.request.paymentRef }), CPL_ORDER_RECHECK_TIMEOUT_MS).catch(() => undefined)
      const order = recheck && !recheck.error ? recheck.data : undefined
      if (!order)
        return failPayment(i18n.t('Invalid CPLink. Could not fetch payment details.'))
      if (!isCplOrderPayable(order.status))
        return failPayment(i18n.t('This order is already paid.'))
    }

    logger.log(`🤑  Initializing payment process with ${payment.method}`, payment)
    switch (payment.method) {
      case PaymentMethod.NIM: {
        const { useTransactions } = await import('@/stores/transactions')
        const result = await useTransactions().sendTx({
          ...payment.request,
          title: payment.request.merchantName
            ? markAsUnknownTransactionTitle(payment.request.merchantName)
            : 'Payment',
        } as PartialSendTxArgs)
        switch (result.outcome) {
          case 'rejected':
            return failPayment(result.error)
          case 'unknown': {
            setPaymentAnalyticsStatus('unknown')
            trackPaymentUnknown({
              ...analyticsProps,
              error_reason: result.error,
              duration_ms: Date.now() - (previewState?.paymentAnalytics?.startedAt || Date.now()),
            })
            const { useToast } = await import('@/composables/useToast')
            useToast().setToast({
              message: i18n.t('The transaction may have been sent and is still pending. Do not retry.'),
            })
            return
          }
          case 'submitted':
            if (result.swapSettlement) {
              const settled = await settleWithinWait(result.swapSettlement)
              if (!settled)
                return showSettlementPending(settled === false ? 'lightning_settlement_failed' : 'lightning_settlement_pending')
            }
            break
        }
        break
      }
      case PaymentMethod.USDT: {
        const { useFeatureFlags } = await import('@/stores/feature-flags')
        const featureFlags = useFeatureFlags()
        if (featureFlags.isUsdtMaintenanceActive)
          return failPayment(featureFlags.usdtMaintenanceNotice)

        const request = payment.request
        const polygonQuote = state[StepName.PaymentPreview]?.polygonQuote
        if (!isPaymentTransferType(request.transfer)) {
          const errorMsg = i18n.t('USDT staking requests are not supported')
          return failPayment(errorMsg)
        }

        const polygonRequest = {
          ...request,
          transfer: request.transfer,
        }

        const { usePolygonUsdt } = await import('@/stores/polygon-usdt')
        const polygonTitle = request.merchantName
          ? markAsUnknownTransactionTitle(request.merchantName)
          : 'Payment'

        if (request.transfer === Transfer.UserPaymentToAtomicSwap) {
          let markFunded = () => {}
          const funded = new Promise<void>(resolve => markFunded = resolve)
          const swapPayment = usePolygonUsdt().sendSwapPayment(
            polygonRequest,
            polygonTitle,
            {
              maxFee: state[StepName.PaymentPreview]?.usdtFeeAllowance,
              onSubmitted: async () => markFunded(),
              onFundingUncertain: async () => markFunded(),
            },
          )
          const swapResult = await Promise.race([swapPayment, funded.then(() => settleWithinWait(swapPayment))])
          if (!swapResult)
            return showSettlementPending('lightning_settlement_pending')
          if (swapResult.error && !swapResult.rejected)
            return showSettlementPending('lightning_settlement_failed')
          if (swapResult.error)
            return failPayment(swapResult.error)
        }
        else {
          const result = await usePolygonUsdt().sendPayment(
            polygonRequest,
            polygonTitle,
            { quote: polygonQuote },
          )
          if (result.outcome === 'rejected')
            return failPayment(result.error)
          if (result.outcome === 'unknown' || result.outcome === 'previous-resolved') {
            const { useToast } = await import('@/composables/useToast')
            useToast().setToast({ message: result.error })
            return
          }
        }
        break
      }
      case PaymentMethod.Points: {
        if (!payment.request.rail || !payment.request.paymentRef) {
          const msg = `You cannot pay with points without a rail nor paymentRef. Request: ${JSON.stringify(payment.request)}`
          const error = new Error(msg)
          reportCriticalError(error, { flow: flowName })
          throw error
        }

        const { usePoints } = await import('@/stores/points')
        const { error } = await usePoints().payWithPoints(payment.request)
        if (error)
          return failPayment(error)
        break
      }
      default: {
        throw new Error(`Unknown payment method: ${payment.method}`)
      }
    }

    const paymentStartedAt = previewState?.paymentAnalytics?.startedAt || Date.now()
    setPaymentAnalyticsStatus('completed')
    trackPaymentCompleted({ ...analyticsProps, duration_ms: Date.now() - paymentStartedAt })

    const { useToast } = await import('@/composables/useToast')
    setTimeout(() => {
      useToast().setToast({ message: i18n.t('Payment successful') })
    }, 1000)
  }
  const onCancel: Flow['onCancel'] = async (state) => {
    document.body.classList.remove('native-qr-scanner-modal-open')
    logger.log('🤑  Cancelling payment process')

    const previewState = state[StepName.PaymentPreview]
    if (previewState?.paymentAnalytics.status === 'started') {
      const qrData = state[StepName.QRCodeScanner]
      const request = typeof qrData === 'object' && qrData
      if (request) {
        const payWithPuntos = !!previewState.payWithPuntos
        const method = payWithPuntos
          ? PaymentMethod.Points
          : assetToPaymentMethod(request.asset || Asset.NIM)
        trackPaymentCancelled({
          ...buildPaymentAnalyticsProps({
            asset: request.asset || Asset.NIM,
            paymentMethod: method,
            payWithPuntos,
            rail: request.rail,
            amount: request.amount || 0,
            transfer: request.transfer,
            cplRecipientCheck: request.cplRecipientCheck,
            hasMessage: !!request.message,
          }),
          cancelled_at_step: 'pin',
        })
        previewState.paymentAnalytics = finishPaymentAnalytics(previewState.paymentAnalytics, 'cancelled')
      }
    }
  }

  return { flowName, steps, onDone, onCancel } satisfies Flow
}

const nimWithdrawFlow: FlowInit = async () => {
  const [
    { nimWithdrawalAmountSelectionStep, nimWithdrawalConfirmStep, pinCodeStep },
  ] = await Promise.all([import('./steps')])
  const flowName = FlowName.NimWithdraw
  const steps = (await Promise.all([nimWithdrawalAmountSelectionStep, nimWithdrawalConfirmStep, pinCodeStep].map(s => s({ flowName }))))
  const onDone: Flow['onDone'] = async ({ nimWithdrawalAmountSelectionStep: { amount, recipient }, nimWithdrawalConfirmStep }, { err, setToast }) => {
    const [{ Transfer }, { useApp }, { usePolygonUsdt }, { sendTx }] = await Promise.all([
      import('@/types/transactions'),
      import('@/stores/app'),
      import('@/stores/polygon-usdt'),
      import('@/stores/transactions').then(t => t.useTransactions()),
    ])

    const title = 'Withdrawal'
    if (useApp().isNimiqAsset) {
      const result = await sendTx({ transfer: Transfer.UserPayment, recipient, amount, fee: 0, title })
      if (result.outcome === 'rejected')
        return err(`${i18n.t('Something went wrong')}.\n${result.error}`)
      if (result.outcome === 'unknown') {
        setToast({ message: i18n.t('The transaction may have been sent and is still pending. Do not retry.') })
        return
      }
    }
    else {
      const result = await usePolygonUsdt().sendPayment({ transfer: Transfer.UserPayment, recipient, amount, fee: 0 }, title, { quote: nimWithdrawalConfirmStep?.polygonQuote })
      if (result.outcome === 'rejected')
        return err(`${i18n.t('Something went wrong')}.\n${result.error}`)
      if (result.outcome === 'unknown' || result.outcome === 'previous-resolved') {
        setToast({ message: result.error })
        return
      }
    }

    setToast({ message: i18n.t('Withdrawal successful') })
  }
  return { flowName, steps, onDone }
}

const addressSelectionFlow: FlowInit = async () => {
  const [
    { nimWithdrawalAddressSelectionStep, nimAddressInputStep, qrCodeScannerStep },
    { QRDataFormat },
  ] = await Promise.all([import('./steps'), import('@/composables/useStringParser')])
  const flowName = FlowName.AddressSelection
  const steps = (await Promise.all([
    nimWithdrawalAddressSelectionStep,
    (options: StepInitOptions) => nimAddressInputStep({ ...options, props: { overrideHeight: 'h-full' } }),
    (options: StepInitOptions) => qrCodeScannerStep({ ...options, props: { expect: QRDataFormat.AssetAddress, overrideHeight: 'h-full' } }),
  ].map(s => s({ flowName }))))

  const onCancel: Flow['onCancel'] = async () => {
    document.body.classList.remove('native-qr-scanner-modal-open')
  }

  return { flowName, steps, onCancel }
}

const settingsFlow: FlowInit = async () => {
  const { settingsRootStep, settingsGeneralStep, settingsSecurityStep, settingsPaymentsStep, settingsSavedAddressesStep, settingsMiniAppsStep, settingsExperimentalStep, settingsAccountStep } = await import('./steps')
  const flowName = FlowName.Settings
  const steps = await Promise.all([settingsRootStep, settingsGeneralStep, settingsSecurityStep, settingsPaymentsStep, settingsSavedAddressesStep, settingsMiniAppsStep, settingsExperimentalStep, settingsAccountStep].map(s => s({ flowName })))
  return { flowName, steps, backButtonNavigates: true }
}

const addressDeletionFlow: FlowInit = async () => {
  const { confirmAddressDeletionStep } = await import('./steps')
  const flowName = FlowName.AddressDeletion
  const steps = (await Promise.all([confirmAddressDeletionStep].map(s => s({ flowName }))))
  return { flowName, steps }
}

const saveAddressFlow: FlowInit = async () => {
  const { nimAddressInputStep } = await import('./steps')
  const flowName = FlowName.SaveAddress
  const steps = (await Promise.all([
    (options: StepInitOptions) => nimAddressInputStep({ ...options, props: { overrideHeight: 'h-max', saveContact: true } }),
  ].map(s => s({ flowName }))))
  const onDone: Flow['onDone'] = async (_state, { setToast }) => {
    setToast({ message: i18n.t('Address saved') })
  }
  return { flowName, steps, onDone }
}

const nimTopUpFlow: FlowInit = async () => {
  const [
    { nimAddressDisplay, qrCodeDisplayStep, qrCodeScannerStep },
    { QRDataFormat },
    { useApp },
  ] = await Promise.all([import('./steps'), import('@/composables/useStringParser'), import('@/stores/app')])
  const flowName = FlowName.NimTopUp
  const steps = !useApp().isNimiqAsset
    ? (await Promise.all([
        nimAddressDisplay,
        qrCodeDisplayStep,
      ].map(s => s({ flowName }))))
    : (await Promise.all([
        nimAddressDisplay,
        qrCodeDisplayStep,
        (options: StepInitOptions) => qrCodeScannerStep({ ...options, props: { expect: QRDataFormat.NimCashlink } }),
      ].map(s => s({ flowName }))))

  const onCancel: Flow['onCancel'] = async () => {
    document.body.classList.remove('native-qr-scanner-modal-open')
  }

  return { flowName, steps, onCancel }
}

const viewTransactionsFlow: FlowInit = async () => {
  const { transactionList, transactionDetail } = await import('./steps')
  const flowName = FlowName.ViewTransactions
  const steps = (await Promise.all([transactionList, transactionDetail].map(s => s({ flowName }))))
  return { flowName, steps }
}

const viewTransactionDetailFlow: FlowInit = async () => {
  const { transactionDetail } = await import('./steps')
  const flowName = FlowName.ViewTransactions
  const steps = (await Promise.all([transactionDetail({ flowName })]))
  return { flowName, steps }
}

const backupFlow: FlowInit = async () => {
  const { backupIntroductionStep, showWordsStep, validateWordsStep } = await import('./steps')
  const flowName = FlowName.Backup
  const steps = (await Promise.all([backupIntroductionStep, showWordsStep, validateWordsStep].map(s => s({ flowName }))))
  const onDone: Flow['onDone'] = async () => {
    const { useApp } = await import('@/stores/app')
    useApp().hasDoneBackup = true
    const { useToast } = await import('@/composables/useToast')
    setTimeout(() => useToast().setToast({ message: i18n.t('Backup successful') }), 400)
  }
  return { flowName, steps, onDone }
}

const changePinFlow: FlowInit = async () => {
  const { pinCodeChange, pinCodeStep, pinCodeConfirmStep } = await import('./steps')
  const flowName = FlowName.ChangePin
  const stepOptions: StepInitOptions = { goBackBy: -1 }
  const steps = (await Promise.all([
    pinCodeChange,
    (options: StepInitOptions) => pinCodeStep({ ...options, ...stepOptions }),
    pinCodeConfirmStep,
  ].map(s => s({ flowName }))))
  const onDone: Flow['onDone'] = async (state, { err }) => {
    if (state[StepName.PinCode] !== state[StepName.PinCodeConfirm])
      return err(i18n.t('The PINs do not match'))

    const { useDecrypt } = await import('@/composables/useDecrypt')
    const error = await useDecrypt().changePin(state[StepName.PinCode], state[StepName.PinCodeChange])
    if (error)
      return err(error)

    const { useBiometric } = await import('@/composables/useBiometric')
    const { isBiometricEnabled, allowAnyPhoneUnlock, setPinToSecureStorage } = useBiometric()
    const { useToast } = await import('@/composables/useToast')
    if (isBiometricEnabled.value) {
      const { success } = await setPinToSecureStorage(state[StepName.PinCode], allowAnyPhoneUnlock.value, { skipAuth: true })
      if (!success) {
        isBiometricEnabled.value = false
        allowAnyPhoneUnlock.value = false
        useToast().setToast({ message: i18n.t('PIN changed, but biometric unlock was turned off. Turn it on again in Settings.'), type: 'error' })
        return
      }
    }

    useToast().setToast({ message: i18n.t('PIN change successful') })
  }
  return { flowName, steps, onDone }
}

const comingSoonFlow: FlowInit = async () => {
  const { comingSoonStep } = await import('./steps')
  const flowName = FlowName.ComingSoon
  const steps = (await Promise.all([comingSoonStep].map(s => s({ flowName }))))
  return { flowName, steps }
}

const askForPinFlow: FlowInit = async () => {
  const [
    { pinCodeStep },
  ] = await Promise.all([import('./steps')])
  const flowName = FlowName.AskForPin
  const steps = (await Promise.all([pinCodeStep].map(s => s({ flowName }))))
  return { flowName, steps }
}

const flows = {
  [FlowName.Login]: loginFlow,
  [FlowName.Setup]: setupFlow,
  [FlowName.VerifyPhone]: verifyPhoneFlow,
  [FlowName.SetupWithPromoCode]: setupWithPromoCodeFlow,
  [FlowName.OnBoardingPoints]: onBoardingPointsFlow,
  [FlowName.OnBoardingBluecode]: onBoardingBluecodeFlow,
  [FlowName.Payment]: paymentFlow,
  [FlowName.NimWithdraw]: nimWithdrawFlow,
  [FlowName.NimTopUp]: nimTopUpFlow,
  [FlowName.ViewTransactions]: viewTransactionsFlow,
  [FlowName.ViewTransactionDetail]: viewTransactionDetailFlow,
  [FlowName.Backup]: backupFlow,
  [FlowName.ChangePin]: changePinFlow,
  [FlowName.ComingSoon]: comingSoonFlow,
  [FlowName.AddressSelection]: addressSelectionFlow,
  [FlowName.AddressDeletion]: addressDeletionFlow,
  [FlowName.Settings]: settingsFlow,
  [FlowName.SaveAddress]: saveAddressFlow,
  [FlowName.AskForPin]: askForPinFlow,
}

export type flowHeightOptions = 'h-full' | 'h-max'

interface InitializeFlowOptions {
  initialState?: Partial<State>

  height?: flowHeightOptions
  isFullscreen?: boolean
  preventSwipe?: boolean
  isOnTop?: boolean
  analyticsSource?: string
}

export async function initializeFlow(name: FlowName, options: InitializeFlowOptions = {}) {
  const { initialState, height = 'h-full', isFullscreen = false, preventSwipe = false, isOnTop = false, analyticsSource } = options

  if (!isOnTop)
    await useModal().closeModal()

  const flow = await flows[name]()

  logger.log(`🌊 Initializing flow ${name}`, flow)

  const isClosing = ref(false)

  function processEventProps(props: any) {
    const newProps = { ...props }
    for (const key in props) {
      if (key.startsWith('on:')) {
        const eventName = key.slice(3)
        newProps[`on${eventName.charAt(0).toUpperCase()}${eventName.slice(1)}`] = props[key]
      }
    }
    return newProps
  }

  const slots = flow.slotComponent !== undefined
    ? {
      default: (slotProps) => {
        const newSlotProps = processEventProps(slotProps)
        return [h(flow.slotComponent!, newSlotProps)]
      },
    } satisfies Slots
    : {}

  const modal = await modalController.create({
    // Pass a render function that includes props for FlowCmp, instead of FlowCmp as component and the component's props
    // via componentProps, to make the props reactive. Passing the props to componentProps as reactive() did not work.
    component: () => h(FlowCmp, { flow, initialState, isClosing: isClosing.value, height }, slots),
    cssClass: `nimiq-modal-${height}`,
    handle: false,

    canDismiss: async (data?: any, role?) => {
      if (preventSwipe && role === 'gesture')
        return false

      logger.log('🌊 Dismissing flow', flow)
      isClosing.value = true
      if (role === 'gesture') {
        // Close modal immediately on swipe gesture, instead of waiting for snap-back animation to finish animating the
        // gesture back, see handleCanDismiss in ion-modal.js. We don't await modal.dismiss() here, to avoid a deadlock
        // if canDismiss itself was called by an outer modal.dismiss(), as dismiss includes a lock that only allows one
        // parallel execution, which would block this recursive call of modal.dismiss(), until the outer call terminates
        modal.dismiss()
      }
      return true
    },
    initialBreakpoint: isFullscreen ? undefined : 1,
    breakpoints: isFullscreen ? undefined : [0, 1],
  })
  if (isFullscreen) {
    modal.style.setProperty('--border-radius', '0')
  }

  await modal.present()

  const featureName = FEATURE_FLOW_MAP[name]
  if (analyticsSource && featureName) {
    const { useApp } = await import('@/stores/app')
    trackFeatureOpened({
      featureName,
      source: analyticsSource,
      channel: 'flow',
      activeAsset: useApp().activeAsset,
    })
  }

  return modal
}

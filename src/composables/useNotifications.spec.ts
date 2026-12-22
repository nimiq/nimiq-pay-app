import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { ref } from 'vue'

const state = vi.hoisted(() => ({
  isWeb: false,
  isAndroid: true,
  localNotificationsStatus: undefined as any,
  locked: false,
  isAppInBackground: false,
  schedule: vi.fn(async (_args: any) => {}),
  createChannel: vi.fn(async (_args: any) => {}),
  checkPermissions: vi.fn(async () => ({ display: 'prompt' as 'prompt' | 'granted' | 'denied' | 'prompt-with-rationale' })),
  requestPermissions: vi.fn(async () => ({ display: 'granted' as 'prompt' | 'granted' | 'denied' | 'prompt-with-rationale' })),
  addListener: vi.fn(async (_event: string, cb: (e: any) => Promise<void> | void) => {
    state.tapCallback = cb
    return { remove: vi.fn() }
  }),
  tapCallback: undefined as undefined | ((e: any) => Promise<void> | void),
  closeActiveMiniApp: vi.fn(async () => {}),
  initializeFlow: vi.fn(),
  waitForUnlock: vi.fn(async () => undefined),
  transactions: [] as Array<{ hash: string }>,
  getStoredTransaction: vi.fn(async (_hash: string): Promise<{ hash: string, asset: string } | null> => null),
  formatUsdtAmount: vi.fn((_amount: number) => '5.00 USDT'),
  formatCrypto: vi.fn((_amount?: number, _options?: object) => '123.456 NIM'),
  pushListeners: [] as string[],
  pushCallbacks: {} as Record<string, (e: any) => Promise<void> | void>,
  pushCreateChannel: vi.fn(async (_args: any) => {}),
  liveChat: {
    enabled: false,
    shown: false,
    pushToken: '',
    unregisterPushToken: vi.fn(async () => {}),
  },
  modals: [] as Array<{ canDismiss: boolean }>,
  log: vi.fn(),
  showModal: vi.fn(),
}))

vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    schedule: (args: any) => state.schedule(args),
    createChannel: (args: any) => state.createChannel(args),
    checkPermissions: () => state.checkPermissions(),
    requestPermissions: () => state.requestPermissions(),
    addListener: (event: string, cb: any) => state.addListener(event, cb),
  },
}))

vi.mock('@capacitor/push-notifications', () => ({
  PushNotifications: {
    checkPermissions: vi.fn(async () => ({ receive: 'granted' as const })),
    requestPermissions: vi.fn(async () => ({ receive: 'granted' as const })),
    addListener: vi.fn(async (event: string, cb: (e: any) => Promise<void> | void) => {
      state.pushListeners.push(event)
      state.pushCallbacks[event] = cb
    }),
    register: vi.fn(),
    createChannel: (args: any) => state.pushCreateChannel(args),
    unregister: vi.fn(),
    removeAllListeners: vi.fn(async () => {
      state.pushListeners = []
    }),
    getDeliveredNotifications: vi.fn(async () => ({ notifications: [] })),
  },
}))

vi.mock('@ionic/vue', () => ({
  modalController: {
    getTop: async () => {
      const top = state.modals.at(-1)
      return top && {
        dismiss: async () => {
          if (top.canDismiss)
            state.modals.pop()
          return top.canDismiss
        },
      }
    },
  },
}))

vi.mock('@/composables/useMiniAppHost', () => ({
  closeActiveMiniApp: () => state.closeActiveMiniApp(),
}))

vi.mock('@vueuse/core', () => ({
  computedAsync: (cb: any) => ref(cb()),
}))

vi.mock('pinia', () => ({
  storeToRefs: <T>(store: T) => store,
}))

vi.mock('@/composables/useDevice', () => ({
  useDevice: () => ({
    get isWeb() { return state.isWeb },
    get isAndroid() { return state.isAndroid },
  }),
}))

vi.mock('@/composables/useLogger', () => ({
  useLogger: () => ({ log: state.log, error: vi.fn() }),
}))

vi.mock('@/composables/useModal', () => ({
  Modal: {},
  useModal: () => ({ showModal: state.showModal }),
}))

vi.mock('@/composables/useCurrencyFormatter', () => ({
  useCurrencyFormatter: () => ({ formatCrypto: state.formatCrypto }),
}))

vi.mock('@/composables/useApi', () => ({
  useNotificationsApi: () => ({ getRemoteNotifications: vi.fn(async () => ({ data: [], error: null })) }),
}))

vi.mock('@/i18n/i18n-setup', () => ({
  i18n: { t: (k: string, params?: Record<string, any>) => params ? `${k}::${JSON.stringify(params)}` : k },
}))

vi.mock('@/lib/flows', () => ({
  initializeFlow: (...args: any[]) => state.initializeFlow(...args),
}))

vi.mock('@/lib/flows/steps.types', () => ({
  FlowName: { ViewTransactionDetail: 'viewTransactionDetail' },
}))

vi.mock('@/lib/assets', () => ({
  Asset: { NIM: 'NIM', USDT: 'USDT' },
  formatUsdtAmount: (amount: number) => state.formatUsdtAmount(amount),
}))

vi.mock('@/stores/app', () => ({
  Crypto: { NIM: 'NIM' },
  LocalNotificationsStatus: { GRANTED: 'granted', DENIED: 'denied', PROMPT: 'prompt' },
  PushNotificationsStatus: { GRANTED: 'granted', DENIED: 'denied', PROMPT: 'prompt' },
  useApp: () => ({
    localNotificationsStatus: state.localNotificationsStatus,
    pushNotificationsStatus: ref('granted'),
    closedNotifications: ref([]),
  }),
}))

vi.mock('@/stores/conn', () => ({
  useConn: () => ({
    get locked() { return state.locked },
    waitForUnlock: state.waitForUnlock,
  }),
}))

vi.mock('@/stores/locks', () => ({
  useLocks: () => ({ isAppInBackground: state.isAppInBackground }),
}))

vi.mock('@/stores/livechat', () => ({
  useLiveChat: () => state.liveChat,
}))

vi.mock('@/stores/transactions', () => ({
  useTransactions: () => ({
    get transactions() { return state.transactions },
    getStoredTransaction: state.getStoredTransaction,
  }),
}))

function makeReceipt(overrides?: Partial<{ hash: string, amount: number, asset: string, timestamp: number, message: string, title: string }>) {
  return {
    hash: 'test-hash',
    amount: 12345,
    asset: 'NIM',
    timestamp: 1_700_000_000,
    transfer: 'UserReceipt',
    sender: 'sender-addr',
    recipient: 'recipient-addr',
    fee: 0,
    proofSize: 0,
    status: 'confirmed',
    title: 'Top-Up',
    ...overrides,
  } as any
}

describe('useNotifications — local notifications', () => {
  beforeEach(() => {
    vi.resetModules()
    state.isWeb = false
    state.isAndroid = true
    state.localNotificationsStatus = ref('granted')
    state.locked = false
    state.isAppInBackground = false
    sessionStorage.clear()
    state.schedule.mockReset()
    state.schedule.mockResolvedValue(undefined)
    state.createChannel.mockReset()
    state.createChannel.mockResolvedValue(undefined)
    state.checkPermissions.mockReset()
    state.checkPermissions.mockResolvedValue({ display: 'prompt' })
    state.requestPermissions.mockReset()
    state.requestPermissions.mockResolvedValue({ display: 'granted' })
    state.addListener.mockClear()
    state.tapCallback = undefined
    state.closeActiveMiniApp.mockReset()
    state.closeActiveMiniApp.mockResolvedValue(undefined)
    state.initializeFlow.mockReset()
    state.waitForUnlock.mockReset()
    state.waitForUnlock.mockResolvedValue(undefined)
    state.transactions = []
    state.getStoredTransaction.mockReset()
    state.getStoredTransaction.mockResolvedValue(null)
    state.formatUsdtAmount.mockClear()
    state.formatCrypto.mockClear()
    state.formatCrypto.mockReturnValue('123.456 NIM')
    state.pushListeners = []
    state.pushCallbacks = {}
    state.pushCreateChannel.mockClear()
    state.liveChat.enabled = false
    state.liveChat.shown = false
    state.liveChat.pushToken = ''
    state.liveChat.unregisterPushToken.mockClear()
    state.modals = []
    state.log.mockClear()
    state.showModal.mockClear()
  })

  describe('scheduleIncomingPaymentNotification gates', () => {
    it('skips when isWeb', async () => {
      state.isWeb = true
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().scheduleIncomingPaymentNotification(makeReceipt())
      expect(state.schedule).not.toHaveBeenCalled()
    })

    it('skips when DB locked', async () => {
      state.locked = true
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().scheduleIncomingPaymentNotification(makeReceipt())
      expect(state.schedule).not.toHaveBeenCalled()
    })

    it('skips when localNotificationsStatus !== GRANTED and request is denied', async () => {
      state.localNotificationsStatus = ref('denied')
      state.checkPermissions.mockResolvedValue({ display: 'denied' })
      state.requestPermissions.mockResolvedValue({ display: 'denied' })
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().scheduleIncomingPaymentNotification(makeReceipt())
      expect(state.schedule).not.toHaveBeenCalled()
    })

    it('requests permission and fires when localNotificationsStatus is PROMPT and request is granted', async () => {
      state.localNotificationsStatus = ref('prompt')
      state.checkPermissions.mockResolvedValue({ display: 'prompt' })
      state.requestPermissions.mockResolvedValue({ display: 'granted' })
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().scheduleIncomingPaymentNotification(makeReceipt())
      expect(state.requestPermissions).toHaveBeenCalledTimes(1)
      expect(state.schedule).toHaveBeenCalledTimes(1)
    })

    it('fires when all gates pass', async () => {
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().scheduleIncomingPaymentNotification(makeReceipt())
      expect(state.schedule).toHaveBeenCalledTimes(1)
      const arg = state.schedule.mock.calls[0]![0]
      expect(arg.notifications[0]).toMatchObject({
        title: 'You received {amount}::{"amount":"123.456 NIM"}',
        body: '',
        extra: { hash: 'test-hash' },
        channelId: 'incoming-payments',
      })
      expect(typeof arg.notifications[0].id).toBe('number')
    })

    it.each([undefined, '', '   '])('leaves the body empty without a meaningful memo (%s)', async (message) => {
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().scheduleIncomingPaymentNotification(makeReceipt({ message }))
      const notification = state.schedule.mock.calls[0]![0].notifications[0]
      expect(notification.title).toBe('You received {amount}::{"amount":"123.456 NIM"}')
      expect(notification.body).toBe('')
      expect(notification).not.toHaveProperty('largeBody')
    })

    it('uses a short memo as the body without largeBody', async () => {
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().scheduleIncomingPaymentNotification(makeReceipt({ message: 'NimJump prize' }))
      const notification = state.schedule.mock.calls[0]![0].notifications[0]
      expect(notification.title).toBe('You received {amount}::{"amount":"123.456 NIM"}')
      expect(notification.body).toBe('NimJump prize')
      expect(notification).not.toHaveProperty('largeBody')
    })

    it('identifies Cashlink receipts instead of showing marker data', async () => {
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().scheduleIncomingPaymentNotification(makeReceipt({
        title: 'Cashlink Claiming',
        message: 'raw Cashlink marker',
      }))
      const notification = state.schedule.mock.calls[0]![0].notifications[0]
      expect(notification.body).toBe('Cashlink Claiming')
    })

    it('keeps the maximum 64-byte ASCII memo in the body without largeBody', async () => {
      const message = 'a'.repeat(64)
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().scheduleIncomingPaymentNotification(makeReceipt({ message }))
      const notification = state.schedule.mock.calls[0]![0].notifications[0]
      expect(notification.body).toBe(message)
      expect(notification).not.toHaveProperty('largeBody')
    })

    it('never adds largeBody', async () => {
      const message = 'a'.repeat(101)
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().scheduleIncomingPaymentNotification(makeReceipt({ message }))
      const notification = state.schedule.mock.calls[0]![0].notifications[0]
      expect(notification.body).toBe(message)
      expect(notification).not.toHaveProperty('largeBody')
    })

    it('uses the same maximum-length memo payload on iOS', async () => {
      state.isAndroid = false
      const message = 'a'.repeat(64)
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().scheduleIncomingPaymentNotification(makeReceipt({ message }))
      const notification = state.schedule.mock.calls[0]![0].notifications[0]
      expect(notification.body).toBe(message)
      expect(notification).not.toHaveProperty('largeBody')
    })

    it('ensures the high-importance payments channel exists before scheduling on Android', async () => {
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().scheduleIncomingPaymentNotification(makeReceipt())
      expect(state.createChannel).toHaveBeenCalledTimes(1)
      expect(state.createChannel).toHaveBeenCalledWith(expect.objectContaining({
        id: 'incoming-payments',
        importance: 5,
      }))
    })

    it('does NOT call createChannel on iOS (channels are Android-only)', async () => {
      state.isAndroid = false
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().scheduleIncomingPaymentNotification(makeReceipt())
      expect(state.createChannel).not.toHaveBeenCalled()
      expect(state.schedule).toHaveBeenCalledTimes(1)
    })

    it('only creates the payments channel once across multiple notifications', async () => {
      const { useNotifications } = await import('./useNotifications')
      const notifs = useNotifications()
      await notifs.scheduleIncomingPaymentNotification(makeReceipt({ hash: 'a' }))
      await notifs.scheduleIncomingPaymentNotification(makeReceipt({ hash: 'b' }))
      await notifs.scheduleIncomingPaymentNotification(makeReceipt({ hash: 'c' }))
      expect(state.createChannel).toHaveBeenCalledTimes(1)
      expect(state.schedule).toHaveBeenCalledTimes(3)
    })

    it('formats USDT amount via formatUsdtAmount with raw minor units', async () => {
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().scheduleIncomingPaymentNotification(makeReceipt({ asset: 'USDT', amount: 5_000_000 }))
      expect(state.formatUsdtAmount).toHaveBeenCalledWith(5_000_000)
      expect(state.formatCrypto).not.toHaveBeenCalled()
      expect(state.schedule.mock.calls[0]![0].notifications[0].title).toBe('You received {amount}::{"amount":"5.00 USDT"}')
    })

    it('formats NIM amount without a price lookup', async () => {
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().scheduleIncomingPaymentNotification(makeReceipt({ asset: 'NIM', amount: 12345 }))
      expect(state.formatCrypto).toHaveBeenCalledWith(12345, { currency: 'NIM' })
      expect(state.formatUsdtAmount).not.toHaveBeenCalled()
      expect(state.schedule.mock.calls[0]![0].notifications[0].title).toBe('You received {amount}::{"amount":"123.456 NIM"}')
    })

    it('produces a deterministic id for the same hash', async () => {
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().scheduleIncomingPaymentNotification(makeReceipt({ hash: 'abc' }))
      const id1 = state.schedule.mock.calls[0]![0].notifications[0].id
      state.schedule.mockClear()
      await useNotifications().scheduleIncomingPaymentNotification(makeReceipt({ hash: 'abc' }))
      const id2 = state.schedule.mock.calls[0]![0].notifications[0].id
      expect(id1).toBe(id2)
      expect(id1).toBeGreaterThan(0)
    })
  })

  describe('requestLocalNotificationsPermission', () => {
    it('skips on web', async () => {
      state.isWeb = true
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().requestLocalNotificationsPermission()
      expect(state.checkPermissions).not.toHaveBeenCalled()
      expect(state.requestPermissions).not.toHaveBeenCalled()
    })

    it('skips request when already granted; sets status to GRANTED', async () => {
      state.checkPermissions.mockResolvedValue({ display: 'granted' })
      state.localNotificationsStatus = ref('prompt')
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().requestLocalNotificationsPermission()
      expect(state.requestPermissions).not.toHaveBeenCalled()
      expect(state.localNotificationsStatus.value).toBe('granted')
    })

    it('requests permission when not granted; sets DENIED on denial', async () => {
      state.checkPermissions.mockResolvedValue({ display: 'prompt' })
      state.requestPermissions.mockResolvedValue({ display: 'denied' })
      state.localNotificationsStatus = ref('prompt')
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().requestLocalNotificationsPermission()
      expect(state.requestPermissions).toHaveBeenCalledTimes(1)
      expect(state.localNotificationsStatus.value).toBe('denied')
    })

    it('sets GRANTED when permission newly granted', async () => {
      state.checkPermissions.mockResolvedValue({ display: 'prompt' })
      state.requestPermissions.mockResolvedValue({ display: 'granted' })
      state.localNotificationsStatus = ref('prompt')
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().requestLocalNotificationsPermission()
      expect(state.localNotificationsStatus.value).toBe('granted')
    })
  })

  describe('installLocalNotificationsTapHandler', () => {
    it('skips on web', async () => {
      state.isWeb = true
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().installLocalNotificationsTapHandler()
      expect(state.addListener).not.toHaveBeenCalled()
    })

    it('registers listener once', async () => {
      const { useNotifications } = await import('./useNotifications')
      const notifs = useNotifications()
      await notifs.installLocalNotificationsTapHandler()
      await notifs.installLocalNotificationsTapHandler()
      expect(state.addListener).toHaveBeenCalledTimes(1)
      expect(state.addListener.mock.calls[0][0]).toBe('localNotificationActionPerformed')
    })

    it('registers listener once across instances', async () => {
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().installLocalNotificationsTapHandler()
      await useNotifications().installLocalNotificationsTapHandler()
      expect(state.addListener).toHaveBeenCalledTimes(1)
    })

    it('on tap: waits for unlock, closes Mini App, opens tx detail', async () => {
      state.transactions = [{ hash: 'abc-123' } as any]
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().installLocalNotificationsTapHandler()
      expect(state.tapCallback).toBeTypeOf('function')
      await state.tapCallback!({ notification: { extra: { hash: 'abc-123' } } })
      expect(state.waitForUnlock).toHaveBeenCalledTimes(1)
      expect(state.getStoredTransaction).not.toHaveBeenCalled()
      expect(state.closeActiveMiniApp).toHaveBeenCalledTimes(1)
      expect(state.initializeFlow).toHaveBeenCalledWith(
        'viewTransactionDetail',
        { initialState: { transactionList: { hash: 'abc-123' } } },
      )
    })

    it('on tap: opens a tx of the inactive asset from the DB', async () => {
      state.transactions = []
      state.getStoredTransaction.mockResolvedValue({ hash: 'nim-hash', asset: 'NIM' })
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().installLocalNotificationsTapHandler()
      await state.tapCallback!({ notification: { extra: { hash: 'nim-hash' } } })
      expect(state.getStoredTransaction).toHaveBeenCalledWith('nim-hash')
      expect(state.initializeFlow).toHaveBeenCalledWith(
        'viewTransactionDetail',
        { initialState: { transactionList: { hash: 'nim-hash', asset: 'NIM' } } },
      )
    })

    it('on tap: missing hash is a no-op (no flow opened)', async () => {
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().installLocalNotificationsTapHandler()
      await state.tapCallback!({ notification: { extra: {} } })
      expect(state.initializeFlow).not.toHaveBeenCalled()
      expect(state.closeActiveMiniApp).not.toHaveBeenCalled()
    })

    it('on tap: hash not found in store or DB is a no-op (no flow opened)', async () => {
      state.transactions = []
      state.getStoredTransaction.mockResolvedValue(null)
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().installLocalNotificationsTapHandler()
      await state.tapCallback!({ notification: { extra: { hash: 'missing' } } })
      expect(state.getStoredTransaction).toHaveBeenCalledWith('missing')
      expect(state.initializeFlow).not.toHaveBeenCalled()
    })

    it('on tap: a failing Mini App close is swallowed', async () => {
      state.transactions = [{ hash: 'abc-123' } as any]
      state.closeActiveMiniApp.mockRejectedValue(new Error('no webview'))
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().installLocalNotificationsTapHandler()
      await state.tapCallback!({ notification: { extra: { hash: 'abc-123' } } })
      expect(state.initializeFlow).toHaveBeenCalledTimes(1)
    })
  })

  describe('push notification listeners', () => {
    it('setup flow then MainView init leaves a single listener set', async () => {
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().registerNotifications()
      await useNotifications().init()
      expect(state.pushListeners).toEqual(['registration', 'registrationError', 'pushNotificationReceived', 'pushNotificationActionPerformed'])
    })

    it('hands the registration token to the live chat', async () => {
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().registerNotifications()

      await state.pushCallbacks.registration({ value: 'fcm-token' })

      expect(state.liveChat.pushToken).toBe('fcm-token')
      expect(JSON.stringify(state.log.mock.calls)).not.toContain('fcm-token')
    })

    it.each([
      { action: 'openUrl', url: 'https://phishing.test' },
      { action: 'initializeFlow', actionExtra: 'cryptoLinkPayment' },
      { url: 'nimiqpay://miniapp/phishing.test' },
    ])('opens nothing when a push with data %o is tapped', async (data) => {
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().registerNotifications()

      await state.pushCallbacks.pushNotificationActionPerformed({ actionId: 'tap', notification: { data } })

      expect(state.initializeFlow).not.toHaveBeenCalled()
      expect(state.showModal).not.toHaveBeenCalled()
      expect(state.closeActiveMiniApp).not.toHaveBeenCalled()
      expect(state.liveChat.shown).toBe(false)
    })

    it('opens the live chat over a Mini App and stacked modals when a support reply push is tapped', async () => {
      state.modals = [{ canDismiss: true }, { canDismiss: true }]
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().registerNotifications()

      await state.pushCallbacks.pushNotificationActionPerformed({
        actionId: 'tap',
        notification: { data: { action: 'openLiveChat', session_id: '1760000000.000001' } },
      })

      expect(state.waitForUnlock).toHaveBeenCalled()
      expect(state.closeActiveMiniApp).toHaveBeenCalled()
      expect(state.modals).toEqual([])
      expect(state.liveChat.enabled).toBe(true)
      expect(state.liveChat.shown).toBe(true)
    })

    it('stops closing modals at one that cannot be dismissed when a support reply push is tapped', async () => {
      state.modals = [{ canDismiss: true }, { canDismiss: false }, { canDismiss: true }]
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().registerNotifications()

      await state.pushCallbacks.pushNotificationActionPerformed({
        actionId: 'tap',
        notification: { data: { action: 'openLiveChat', session_id: '1760000000.000001' } },
      })

      expect(state.modals).toEqual([{ canDismiss: true }, { canDismiss: false }])
      expect(state.liveChat.shown).toBe(true)
    })

    it('opens the live chat after the app reloads on resume when a push was tapped in the background', async () => {
      state.isAppInBackground = true
      const oldPage = await import('./useNotifications')
      await oldPage.useNotifications().registerNotifications()
      await state.pushCallbacks.pushNotificationActionPerformed({
        actionId: 'tap',
        notification: { data: { action: 'openLiveChat', session_id: '1760000000.000001' } },
      })
      expect(state.liveChat.shown).toBe(false)

      vi.resetModules()
      state.isAppInBackground = false
      const reloadedPage = await import('./useNotifications')
      await reloadedPage.useNotifications().init()

      expect(state.liveChat.shown).toBe(true)
    })

    it('performs a tap held in the background only once', async () => {
      state.isAppInBackground = true
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().registerNotifications()
      await state.pushCallbacks.pushNotificationActionPerformed({
        actionId: 'tap',
        notification: { data: { action: 'openLiveChat', session_id: '1760000000.000001' } },
      })

      await useNotifications().performHeldPushTap()
      expect(state.liveChat.shown).toBe(true)

      state.liveChat.shown = false
      await useNotifications().performHeldPushTap()
      expect(state.liveChat.shown).toBe(false)
    })

    it('drops a tap held in the background for more than 5 minutes', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      onTestFinished(() => void vi.useRealTimers())
      state.isAppInBackground = true
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().registerNotifications()
      await state.pushCallbacks.pushNotificationActionPerformed({
        actionId: 'tap',
        notification: { data: { action: 'openLiveChat', session_id: '1760000000.000001' } },
      })

      vi.setSystemTime(Date.now() + 6 * 60 * 1000)
      await useNotifications().performHeldPushTap()

      expect(state.liveChat.shown).toBe(false)
      expect(sessionStorage.length).toBe(0)
    })

    it('gives support replies their own Android channel', async () => {
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().registerNotifications()

      expect(state.pushCreateChannel).toHaveBeenCalledWith(expect.objectContaining({ id: 'rewards' }))
      expect(state.pushCreateChannel).toHaveBeenCalledWith(expect.objectContaining({ id: 'support', importance: 4 }))
    })

    it('stops support reply pushes when push notifications are turned off, without waiting for Walkie-Talkie', async () => {
      state.liveChat.unregisterPushToken.mockReturnValueOnce(new Promise(() => {}))
      const { useNotifications } = await import('./useNotifications')
      await useNotifications().registerNotifications()

      await useNotifications().unregisterNotifications()

      expect(state.liveChat.unregisterPushToken).toHaveBeenCalled()
      expect(state.pushListeners).toEqual([])
    })
  })
})

import type { DAppOpenSource } from '@/lib/analytics'
import { Capacitor } from '@capacitor/core'
import { Device } from '@capacitor/device'
import { Keyboard } from '@capacitor/keyboard'
import { ScreenOrientation } from '@capacitor/screen-orientation'
import { InAppBrowser, ToolBarType } from '@capgo/capacitor-inappbrowser'
import { until } from '@vueuse/core'
import { ref } from 'vue'
import { useLogger } from '@/composables/useLogger'
import { closeActiveMiniApp, isMiniAppActive, MINI_APP_REQUEST_TIMEOUT_MS, MiniAppHost } from '@/composables/useMiniAppHost'
import { clearPersistedSession, clearSession, hasPendingSession } from '@/composables/useMiniAppSession'
import { useToast } from '@/composables/useToast'
import { isTestnet } from '@/lib'
import { trackDAppClosed, trackDAppOpened, trackDAppPopupClosed, trackDAppSheetHeld } from '@/lib/analytics'
import { getBundleVersion } from '@/lib/app-version'
import { requestUserConfirmation, selectLightningAsset } from '@/lib/mini-app-confirmation'
import { getFaviconUrl } from '@/lib/site-metadata'
import { safeHostname, withoutQuery } from '@/lib/url-safety'
import { normalizeMiniAppUrl } from '@/modals/mini-app-search'
import { Fiat } from '@/stores/app'
import { useMiniAppWidgets } from '@/stores/mini-app-widgets'
import { useMiniApps } from '@/stores/mini-apps'

const logger = useLogger('MiniAppLauncher')

const evmRpcUrls: Record<string, string> = {
  '0x1': import.meta.env.VITE_ETHEREUM_RPC_URL,
  '0x89': import.meta.env.VITE_POLYGON_RPC_URL,
  '0xa4b1': import.meta.env.VITE_ARBITRUM_RPC_URL,
  '0xa': import.meta.env.VITE_OPTIMISM_RPC_URL,
  '0x2105': import.meta.env.VITE_BASE_RPC_URL,
  '0x38': import.meta.env.VITE_BNB_RPC_URL,
  '0xaa36a7': import.meta.env.VITE_SEPOLIA_RPC_URL,
}

const NIMIQ_RPC_URL = isTestnet ? 'https://rpc.testnet.nimiqwatch.com' : 'https://rpc.nimiqwatch.com'

const LAUNCH_FAILED_TOAST = 'Could not open the Mini App'
const IOS_PRESENT_TRANSITION_MS = 600

export const openingMiniAppUrl = ref<string | null>(null)

let web3ProviderScript: Promise<string> | null = null

function getWeb3ProviderScript(): Promise<string> {
  if (!web3ProviderScript) {
    web3ProviderScript = fetch('/web3-provider.js', { signal: AbortSignal.timeout(10_000) })
      .then(res => res.text())
      .catch((err) => {
        web3ProviderScript = null
        throw err
      })
  }
  return web3ProviderScript
}

export function warmUpWeb3ProviderScript(): void {
  void getWeb3ProviderScript()
}

/**
 * Blur the focused input and wait until the soft keyboard is fully hidden before
 * opening the webview. The native InAppBrowser pins the webview to the safe area once
 * at present-time; opening while the keyboard is up sizes it to the compressed area and
 * never recomputes, leaving a blank gap below. No-op when no input is focused (button /
 * deeplink paths), so it adds no latency there.
 */
async function dismissKeyboardBeforeOpen(): Promise<void> {
  if (!Capacitor.isNativePlatform())
    return
  const active = document.activeElement as HTMLElement | null
  const focused = !!active
    && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)
  if (!focused)
    return
  active?.blur()
  await new Promise<void>((resolve) => {
    let done = false
    const finish = (sub?: { remove: () => void }) => {
      if (done)
        return
      done = true
      sub?.remove()
      resolve()
    }
    Keyboard.addListener('keyboardDidHide', () => finish())
      .then(sub => setTimeout(finish, 350, sub)) // fallback if the event never fires
      .catch(() => finish())
    Keyboard.hide().catch(() => {})
  })
}

export interface LaunchMiniAppOptions {
  url: string
  title?: string
  source: DAppOpenSource
  description?: string
  icon?: string
  /** UI language seeded into `window.__NIMIQ_PAY__`. Defaults to `'en'`. */
  language?: string
  /** Fiat currency seeded into `window.__NIMIQ_PAY__`. Defaults to `Fiat.USD`. */
  userFiat?: Fiat
  keepCookies?: boolean
  analyticsUrl?: string
  analyticsName?: string
}

export async function launchMiniApp(options: LaunchMiniAppOptions): Promise<void> {
  if (openingMiniAppUrl.value !== null) {
    logger.log('Launch suppressed; another Mini App is already opening:', withoutQuery(openingMiniAppUrl.value))
    return
  }

  const targetUrl = normalizeMiniAppUrl(options.url)
  if (!targetUrl) {
    useToast().setToast({ message: 'Enter a valid app URL', type: 'error' })
    return
  }

  const appTitle = options.title || safeHostname(targetUrl, 'Mini App')
  const analyticsUrl = options.analyticsUrl ?? targetUrl
  const analyticsName = options.analyticsName ?? appTitle
  openingMiniAppUrl.value = targetUrl
  const toast = useToast()
  const icon = options.icon ?? getFaviconUrl(targetUrl)
  void useMiniApps().ensureBestIcon(targetUrl)
  // Recently Viewed keeps only the site's root, so a launch is where the gallery learns of a Mini App in a subfolder.
  try {
    useMiniAppWidgets().noteLaunch(targetUrl)
  }
  catch (error) {
    logger.warn('Could not note Mini App launch for widgets:', error)
  }
  const showLoadingToast = options.source === 'deeplink'
  if (showLoadingToast)
    toast.setToast({ message: `Opening ${appTitle}…`, type: 'spinner', keepOpen: true })

  let host: MiniAppHost | null = null
  let handle: { remove: () => Promise<void> } | null = null
  let pageLoadedHandle: { remove: () => Promise<void> } | null = null
  let pageErrorHandle: { remove: () => Promise<void> } | null = null
  let watchdog: ReturnType<typeof setTimeout> | null = null
  let guardCleared = false
  let openCalled = false
  let settlePresentation!: (presented: boolean) => void
  const presentation = new Promise<boolean>(resolve => settlePresentation = resolve)
  let presentationSettled = false
  void presentation.then(() => presentationSettled = true)
  const awaitPresentation = async (requestType: string) => {
    if (presentationSettled)
      return presentation
    const arrivedAt = Date.now()
    const presented = await presentation
    trackDAppSheetHeld(analyticsUrl, analyticsName, requestType, Date.now() - arrivedAt, presented)
    return presented
  }

  // iOS resolves `openWebView` before the present animation finishes, so the guard
  // must be held until the webview confirms it loaded / failed / closed.
  const clearGuard = (presented = false) => {
    if (guardCleared)
      return
    guardCleared = true
    // iOS emits browserPageLoaded as the animated present starts and has no event for
    // its end. UIKit drops a sheet presented mid-transition, so wait the animation out.
    if (presented && Capacitor.getPlatform() === 'ios')
      setTimeout(settlePresentation, IOS_PRESENT_TRANSITION_MS, true)
    else
      settlePresentation(presented)
    openingMiniAppUrl.value = null
    if (showLoadingToast)
      toast.clearToast()
    if (watchdog !== null) {
      clearTimeout(watchdog)
      watchdog = null
    }
    void pageLoadedHandle?.remove()
    pageLoadedHandle = null
    void pageErrorHandle?.remove()
    pageErrorHandle = null
  }

  const failLaunch = (reason: string) => {
    // The log can be exported, and a query or fragment can be the user's.
    logger.warn('Mini App launch failed:', reason, withoutQuery(targetUrl))
    clearGuard()
    toast.setToast({ message: LAUNCH_FAILED_TOAST, type: 'error' })
    void closeActiveMiniApp().catch(() => host?.destroy())
  }

  watchdog = setTimeout(failLaunch, 15_000, 'timed out')

  try {
    // Close without animation: on iOS an animated dismiss still runs after close()
    // resolves, and UIKit ignores presenting the new webview until it ends, which
    // leaves the new Mini App open but hidden.
    const pendingSession = hasPendingSession()
    if (isMiniAppActive.value || pendingSession) {
      if (pendingSession && options.keepCookies)
        clearPersistedSession()
      else if (pendingSession)
        await clearSession()
      await closeActiveMiniApp({ animated: false }).catch(err => logger.log('close before launch failed (likely no webview):', err))
      await until(isMiniAppActive).toBe(false, { timeout: 3000 })
    }

    // The provider runs at documentStart, but Android shows the webview dialog only
    // after the page loads. A native sheet opened before that ends up under the
    // later-shown webview window, so hold sheets until the webview is presented.
    host = new MiniAppHost(InAppBrowser, {
      url: targetUrl,
      title: appTitle,
      analyticsUrl,
      analyticsName,
      requestUserConfirmation: async (request, deadline = Date.now() + MINI_APP_REQUEST_TIMEOUT_MS) => await awaitPresentation(request.type) && requestUserConfirmation(request, deadline),
      selectLightningAsset: async (app, deadline = Date.now() + MINI_APP_REQUEST_TIMEOUT_MS) => await awaitPresentation('lightning-asset') ? selectLightningAsset(app, deadline) : undefined,
      evmRpcUrls,
    })

    const [baseScript, version] = await Promise.all([
      getWeb3ProviderScript(),
      getBundleVersion(),
      options.keepCookies ? undefined : InAppBrowser.clearAllCookies(),
    ])
    const hostContext = JSON.stringify({
      lang: options.language ?? 'en',
      userFiat: options.userFiat ?? Fiat.USD,
      network: isTestnet ? 'testnet' : 'mainnet',
      version,
    })
    // The plugin injects this into every frame and every navigated-to document;
    // only the Mini App's own origin gets the provider and host context.
    const scriptContent = `if(location.origin===${JSON.stringify(new URL(targetUrl).origin)}){window.__NIMIQ_PAY__=${hostContext};window.__NIMIQ_RPC_URL__=${JSON.stringify(NIMIQ_RPC_URL)};${baseScript}\n}`

    // Attach BEFORE openWebView so events fired during the open animation aren't missed.
    // Null re-entry guard: plugin close() and dialog dismiss can both emit closeEvent.
    const openedAt = Date.now()
    const hostRef = host
    handle = await InAppBrowser.addListener('closeEvent', async ({ id }) => {
      // A popup closing must not tear down the Mini App still open beneath it. No id
      // means the plugin had no registered webview left: treat it as the main one.
      if (id && !hostRef.isMainWebview(id)) {
        trackDAppPopupClosed(analyticsUrl, analyticsName)
        return
      }
      const h = handle
      if (h === null)
        return
      handle = null
      settlePresentation(false)
      logger.log('Mini-app webview closed, destroying host')
      trackDAppClosed(analyticsUrl, analyticsName, Date.now() - openedAt)
      await hostRef.destroy()
      await ScreenOrientation.lock({ orientation: 'portrait' })
      await h.remove()
      clearGuard()
    })
    // "Presented" = openWebView resolved AND browserPageLoaded fired. Android
    // resolves at show() (its pageLoaded event reaches JS earlier); iOS resolves at
    // webview creation (pageLoaded fires once presentView has started). Requiring both
    // clears the guard once the webview is shown on Android and presenting on iOS.
    let opened = false
    let pageLoaded = false
    const clearGuardWhenPresented = () => {
      if (opened && pageLoaded)
        clearGuard(true)
    }
    pageLoadedHandle = await InAppBrowser.addListener('browserPageLoaded', () => {
      pageLoaded = true
      clearGuardWhenPresented()
    })
    pageErrorHandle = await InAppBrowser.addListener('pageLoadError', () => {
      failLaunch('page load error')
    })

    // Keyboard must be hidden before present so the webview isn't sized to the
    // above-keyboard area.
    await dismissKeyboardBeforeOpen()
    const { androidSDKVersion = 0 } = await Device.getInfo()

    if (guardCleared) {
      await host.destroy()
      await handle?.remove()
      handle = null
      return
    }

    openCalled = true
    const { id: mainId } = await InAppBrowser.openWebView({
      url: targetUrl,
      title: targetUrl.startsWith('http:') ? `${appTitle} (HTTP)` : appTitle,
      toolbarType: ToolBarType.NAVIGATION,
      preventDeeplink: true,
      showReloadButton: true,
      handleDownloads: true,
      activeNativeNavigationForWebview: true,
      isPresentAfterPageLoad: true,
      preShowScript: scriptContent,
      preShowScriptInjectionTime: 'documentStart',
      // Native check: drops messages from sub-frames, which the host can't identify.
      javascriptBridgeOrigins: [new URL(targetUrl).origin],
      // Only Android 15+ draws edge-to-edge, covering bottom-anchored content with the navigation
      // bar. Older windows already sit above it, so this would add a second gap there.
      enabledSafeBottomMargin: androidSDKVersion >= 35,
    })
    host.isMainWebview(mainId)
    if (guardCleared)
      return
    opened = true
    clearGuardWhenPresented()
    await ScreenOrientation.unlock()

    trackDAppOpened(analyticsUrl, analyticsName, options.source)
    useMiniApps().addRecentlyViewed({
      url: targetUrl,
      name: appTitle,
      icon,
      description: options.description,
    })
  }
  catch (err) {
    // pageLoadError / watchdog may have already toasted + closed before the
    // rejection surfaced here (Android rejects openWebView on main-frame errors).
    const alreadyHandled = guardCleared
    logger.error('Failed to open mini-app:', err)
    clearGuard()
    if (!alreadyHandled) {
      toast.setToast({ message: LAUNCH_FAILED_TOAST, type: 'error' })
      // A rejected openWebView leaves the not-yet-shown dialog alive on Android;
      // close it so its error page can't present itself later.
      if (openCalled)
        void closeActiveMiniApp().catch(() => {})
    }
    if (host)
      await host.destroy()
    if (handle) {
      try {
        await handle.remove()
      }
      catch {}
    }
  }
}

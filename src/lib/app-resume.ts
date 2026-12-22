import { useLogger } from '@/composables/useLogger'

export const RELOAD_AFTER_BACKGROUND_TIMEOUT_MS = 2 * 60 * 1000
export const DEFERRED_DEEPLINK_KEY = 'deferredDeepLink'
export const DEFERRED_DEEPLINK_PAGE_KEY = 'deferredDeepLinkPage'
export const DEFERRED_DEEPLINK_HELD_AT_KEY = 'deferredDeepLinkHeldAt'
export const DEFERRED_DEEPLINK_MAX_AGE_MS = 5 * 60 * 1000
export const PAGE_LOAD_ID = Math.random().toString(36).slice(2)
/** sessionStorage key a resume reload leaves, so that the new page reloads the flags as a resume does. */
export const RELOADED_AFTER_BACKGROUND_KEY = 'reloadedAfterBackground'

const logger = useLogger('AppResume')

export function shouldReloadAppAfterBackground(
  lastPauseTimestamp: number,
  now = Date.now(),
  timeoutMs = RELOAD_AFTER_BACKGROUND_TIMEOUT_MS,
): boolean {
  return lastPauseTimestamp !== 0 && now - lastPauseTimestamp > timeoutMs
}

export function takeDeferredDeepLink(): { url: string, pageReloaded: boolean } | null {
  const url = sessionStorage.getItem(DEFERRED_DEEPLINK_KEY)
  const page = sessionStorage.getItem(DEFERRED_DEEPLINK_PAGE_KEY)
  const age = Date.now() - Number(sessionStorage.getItem(DEFERRED_DEEPLINK_HELD_AT_KEY))
  sessionStorage.removeItem(DEFERRED_DEEPLINK_KEY)
  sessionStorage.removeItem(DEFERRED_DEEPLINK_PAGE_KEY)
  sessionStorage.removeItem(DEFERRED_DEEPLINK_HELD_AT_KEY)
  if (!url)
    return null
  if (age > DEFERRED_DEEPLINK_MAX_AGE_MS) {
    logger.log(`Dropped held deeplink, held for ${Math.round(age / 1000)}s`)
    return null
  }
  return { url, pageReloaded: page !== PAGE_LOAD_ID }
}

export function shouldPreserveMiniAppSession(options: {
  hasActiveMiniAppSession: boolean
  reopenMiniAppWebviewAfterResume: boolean
}): boolean {
  return options.hasActiveMiniAppSession && options.reopenMiniAppWebviewAfterResume
}

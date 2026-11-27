export const RELOAD_AFTER_BACKGROUND_TIMEOUT_MS = 2 * 60 * 1000
export const DEFERRED_DEEPLINK_KEY = 'deferredDeepLink'
export const DEFERRED_DEEPLINK_PAGE_KEY = 'deferredDeepLinkPage'
export const PAGE_LOAD_ID = Math.random().toString(36).slice(2)
/** sessionStorage key a resume reload leaves, so that the new page reloads the flags as a resume does. */
export const RELOADED_AFTER_BACKGROUND_KEY = 'reloadedAfterBackground'

export function shouldReloadAppAfterBackground(
  lastPauseTimestamp: number,
  now = Date.now(),
  timeoutMs = RELOAD_AFTER_BACKGROUND_TIMEOUT_MS,
): boolean {
  return lastPauseTimestamp !== 0 && now - lastPauseTimestamp > timeoutMs
}

export function shouldPreserveMiniAppSession(options: {
  hasActiveMiniAppSession: boolean
  reopenMiniAppWebviewAfterResume: boolean
}): boolean {
  return options.hasActiveMiniAppSession && options.reopenMiniAppWebviewAfterResume
}

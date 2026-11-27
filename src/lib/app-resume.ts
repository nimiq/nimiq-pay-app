export const RELOAD_AFTER_BACKGROUND_TIMEOUT_MS = 2 * 60 * 1000
/** sessionStorage key for a deeplink held until resume; after a resume reload, PinView opens it after unlock. */
export const DEFERRED_DEEPLINK_KEY = 'deferredDeepLink'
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

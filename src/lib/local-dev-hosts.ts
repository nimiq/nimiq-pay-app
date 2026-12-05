import { ref } from 'vue'
import { isPrivateOrReservedIPv4 } from './url-safety'

export const LOCAL_DEV_HOSTS_KEY = 'nimiq-pay:allow-local-dev-hosts'

function readStoredSetting(): boolean {
  try {
    return globalThis.localStorage?.getItem(LOCAL_DEV_HOSTS_KEY) === 'true'
  }
  catch {
    return false
  }
}

const localDevHostsEnabled = ref(readStoredSetting())

export function isLocalDevHostsEnabled(): boolean {
  return localDevHostsEnabled.value
}

export function setLocalDevHostsEnabled(enabled: boolean): void {
  localDevHostsEnabled.value = enabled
  try {
    if (enabled)
      globalThis.localStorage?.setItem(LOCAL_DEV_HOSTS_KEY, 'true')
    else
      globalThis.localStorage?.removeItem(LOCAL_DEV_HOSTS_KEY)
  }
  catch (error) {
    console.warn('[local-dev-hosts] Failed to persist setting', error)
  }
}

export function isAllowedLocalDevUrl(url: URL): boolean {
  const hostname = url.hostname.toLowerCase()
  const isLocalHost = hostname === 'localhost' || hostname.endsWith('.local') || isPrivateOrReservedIPv4(hostname)
  return isLocalHost && (import.meta.env.DEV || isLocalDevHostsEnabled())
}

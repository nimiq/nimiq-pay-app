import type { LegacySize, WidgetDefinition, WidgetPermission, WidgetShape } from '@/lib/mini-app-widgets'
import type { NetworkMode } from '@/lib/network'
import { KeychainAccess, SecureStorage, StorageError, StorageErrorType } from '@aparajita/capacitor-secure-storage'
import { Preferences } from '@capacitor/preferences'
import { until } from '@vueuse/core'
import { useLogger } from '@/composables/useLogger'
import { sha256Hex } from '@/lib/crypto'
import { bytesToHex } from '@/lib/ethereum/hex-utils'
import { promiseWithTimeout } from '@/lib/utils'
import { useLocalWallet } from '@/stores/local-wallet'

/** What outlasts a logout: the user's choices, never what a Mini App sent. */
export interface SavedWidget {
  scope: string
  widgetId: string
  network: NetworkMode
  size: WidgetShape
  appUrl?: string
  isDefault?: true
  legacySize?: LegacySize
  definition: WidgetDefinition
  grants?: WidgetPermission[]
  stopped?: WidgetPermission[]
  /** It had a token, so it waits for the Mini App to send one again. */
  connected?: true
  /** Its server ended it: it stays ended. */
  gone?: true
}

export interface SavedCopy {
  install: string
  widgets: SavedWidget[]
  layout?: unknown
}

const logger = useLogger('MiniAppWidgetAccounts')

const WAIT_MS = 5_000
// In Preferences, which deleting the app clears: on iOS the keychain keeps the saved copies.
const INSTALL_KEY = 'miniAppWidgetsInstall'
// Also in Preferences: set once this install saved an account's copy, it counts the starts in a row that then read none.
const missesKey = (key: string) => `${key}:misses`
const MISSES_TO_GIVE_UP = 3

export function widgetAccountKey(address: string): string {
  // Hashed, as the keys of the store can be listed.
  return `miniAppWidgets:v1:${sha256Hex(`miniAppWidgets ${address}`)}`
}

export function currentAccountKey(): string | undefined {
  const wallet = useLocalWallet()
  return wallet.hasLocalWallet ? widgetAccountKey(wallet.localAddress.toUserFriendlyAddress()) : undefined
}

export function myAppsAccountKey(address: string): string {
  return `myApps:v1:${sha256Hex(`myApps ${address}`)}`
}

export function currentMyAppsKey(): string | undefined {
  const wallet = useLocalWallet()
  return wallet.hasLocalWallet ? myAppsAccountKey(wallet.localAddress.toUserFriendlyAddress()) : undefined
}

/** The database opens before the wallet is read from it. */
export async function accountKey(): Promise<string> {
  await until(() => useLocalWallet().hasLocalWallet).toBeTruthy({ timeout: WAIT_MS, throwOnTimeout: true })
  return currentAccountKey()!
}

let pendingInstallId: Promise<string> | undefined

/** Made the first time it is asked for. Fails unless it is kept, as a copy saved with an id the next start doesn't have is deleted. */
export function installId(): Promise<string> {
  pendingInstallId ??= (async () => {
    const { value } = await promiseWithTimeout(Preferences.get({ key: INSTALL_KEY }), WAIT_MS)
    if (value)
      return value
    // Not randomUUID, which needs a secure context and iOS 15.4.
    const id = bytesToHex(crypto.getRandomValues(new Uint8Array(16)), false)
    await promiseWithTimeout(Preferences.set({ key: INSTALL_KEY, value: id }), WAIT_MS)
    return id
  })().finally(() => pendingInstallId = undefined)
  return pendingInstallId
}

/** The saved body of this install's copy, such as { install, widgets } or { install, layout }. None for an entry that can never be read, or one from before this install, which is deleted; fails when it cannot be read now. */
export async function readSavedCopy(key: string, install: string): Promise<unknown | undefined> {
  let data
  try {
    data = await promiseWithTimeout(SecureStorage.get(key, false, false), WAIT_MS)
  }
  catch (error) {
    if (error instanceof StorageError && error.code === StorageErrorType.invalidData)
      return undefined
    throw error
  }
  // iOS answers a failed read with nothing, as if there were no copy: where this install saved one, the read failed, until the third start in a row.
  if (data == null) {
    const { value } = await promiseWithTimeout(Preferences.get({ key: missesKey(key) }), WAIT_MS)
    if (value == null)
      return undefined
    const misses = Number(value) + 1
    if (misses < MISSES_TO_GIVE_UP) {
      await promiseWithTimeout(Preferences.set({ key: missesKey(key), value: String(misses) }), WAIT_MS)
      throw new Error(`Found no saved copy where this install saved it, ${misses} starts in a row`)
    }
    logger.warn('Found no saved copy three starts in a row where this install saved it; starting without it')
    await promiseWithTimeout(Preferences.remove({ key: missesKey(key) }), WAIT_MS)
    return undefined
  }
  if ((data as Partial<SavedCopy>).install === install)
    return data
  // A reinstall starts empty: the copy would bring back widgets and their address grants. A bare list is from test builds before the install was saved.
  await promiseWithTimeout(SecureStorage.remove(key, false), WAIT_MS)
  return undefined
}

export async function readSavedWidgets(key: string, install: string): Promise<unknown[]> {
  const copy = await readSavedCopy(key, install) as Partial<SavedCopy> | undefined
  return Array.isArray(copy?.widgets) ? copy.widgets : []
}

/** Saved on this device only, and noted, so that a later read finding nothing is known to have failed. */
export async function saveCopy(key: string, install: string, body: object): Promise<void> {
  await SecureStorage.set(key, { install, ...body }, false, false, KeychainAccess.whenUnlockedThisDeviceOnly)
  await promiseWithTimeout(Preferences.set({ key: missesKey(key), value: '0' }), WAIT_MS)
}

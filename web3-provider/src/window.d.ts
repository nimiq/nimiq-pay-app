import type { NimiqProvider } from '@nimiq/web3-provider-nimiq'
import type { EthereumProvider } from '@trustwallet/web3-provider-ethereum'

interface EIP6963ProviderInfo {
  uuid: string
  name: string
  icon: string
  rdns: string
}

interface EIP6963ProviderDetail {
  info: EIP6963ProviderInfo
  provider: EthereumProvider
}

interface EIP6963AnnounceProviderEvent extends CustomEvent {
  detail: EIP6963ProviderDetail
}

/** Mirrors `Fiat` from `@nimiq/mini-app-sdk` — keep values in sync. */
type NimiqPayFiat = 'USD' | 'EUR' | 'CRC' | 'GMD'

/** Mirrors `Network` from `@nimiq/mini-app-sdk` — keep values in sync. */
type NimiqPayNetwork = 'mainnet' | 'testnet'

/**
 * Window interface extension for `mobileApp` injected by InAppBrowser plugin
 */
export declare global {
  interface Window {
    mobileApp?: {
      postMessage: (message: any) => void
    }
    nimiq?: NimiqProvider
    ethereum?: EthereumProvider
    /** Nimiq RPC URL injected by the host before this script runs. */
    __NIMIQ_RPC_URL__?: string
    /** Ethereum RPC URL injected by the host before this script runs. */
    __ETH_RPC_URL__?: string
    /** Set to true from a webview inspector to log provider traffic. */
    __NIMIQ_PAY_DEBUG__?: boolean
    /** Host context seeded by Nimiq Pay before the provider script runs. */
    __NIMIQ_PAY__?: { lang?: string, userFiat?: NimiqPayFiat, network?: NimiqPayNetwork, version?: string }
    /** Public host APIs exposed to mini apps. */
    nimiqPay?: {
      readonly language?: string
      /** Fiat currency selected by the user in Nimiq Pay. */
      readonly userFiat?: NimiqPayFiat
      /** Nimiq network Nimiq Pay is connected to. */
      readonly network?: NimiqPayNetwork
      /** Version of the running Nimiq Pay app, including OTA updates (e.g. "2.24.1"). */
      readonly version?: string
      /** Enter native fullscreen after the Mini App has asked the user. */
      requestFullscreen: () => Promise<void>
      exitFullscreen: () => Promise<void>
      getFullscreen: () => Promise<boolean>
      onFullscreenChange: (listener: (enabled: boolean) => void) => () => void
      /**
       * Request a pseudonymous, per-origin device identifier (64-char hex SHA-256).
       * Prompts the user on first call per origin; subsequent calls auto-resolve.
       * @param options.reason - shown to the user, truncated past 200 characters
       * @throws if the user denies the prompt
       */
      requestDeviceIdentifier: (options: { reason: string }) => Promise<string>
      /**
       * Home screen widgets declared in the Mini App's `nimiq-pay-widgets.json`. Nimiq Pay draws them;
       * the Mini App only sends states. Only in the top frame. See docs/MINI-APP-WIDGETS.md in the Nimiq Pay repo.
       */
      readonly widgets?: {
        /** Asks the user once per session; true when the widget is on Home. */
        add: (id: string) => Promise<boolean>
        /** Replaces the widget's state; false when not applied, e.g. not on Home. null clears its data and images on the whole site, but keeps the token and what the file shows with it: true once stored, also when not on Home. */
        update: (id: string, state: Record<string, unknown> | null) => Promise<boolean>
        /** Sent as a bearer token with this widget's refreshes and images; a different one clears what was linked to the one before. null clears as update(id, null) does, and the token with what came with it. True once stored. */
        setToken: (id: string, token: string | null) => Promise<boolean>
        remove: (id: string) => Promise<void>
        /** Ids of this Mini App's widgets on Home. */
        list: () => Promise<string[]>
      }
    }
  }

  interface WindowEventMap {
    'eip6963:announceProvider': EIP6963AnnounceProviderEvent
    'eip6963:requestProvider': Event
    'nimiqPay:fullscreenChange': CustomEvent<{ enabled: boolean }>
  }
}

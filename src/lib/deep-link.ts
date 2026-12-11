import type { URLOpenListenerEvent } from '@capacitor/app'
import { until } from '@vueuse/core'
import { useDecrypt } from '@/composables/useDecrypt'
import { useLogger } from '@/composables/useLogger'
import { initializeFlow } from '@/lib/flows'
import { FlowName } from '@/lib/flows/steps.types'
import { normalizeMiniAppUrl } from '@/modals/mini-app-search'
import { useApp } from '@/stores/app'
import { useMiniApps } from '@/stores/mini-apps'
import { isAllowedLocalDevUrl } from './local-dev-hosts'
import { launchMiniApp } from './mini-app-launcher'
import { confirmUntrustedMiniApp } from './mini-app-untrusted-confirm'
import { isExternalDeepLinkUrlSafe } from './url-safety'

const logger = useLogger('DeepLink')

export async function handleDeepLink(event: URLOpenListenerEvent): Promise<void> {
  let url: URL
  try {
    url = new URL(event.url)
  }
  catch {
    logger.error('Invalid deeplink URL:', event.url)
    return
  }

  switch (url.protocol) {
    case 'lightning:':
      await until(useDecrypt().decrypted).toBeTruthy()
      initializeFlow(FlowName.Payment, {
        initialState: { qrCodeScanner: url.toString(), startedFromDeepLink: true },
        analyticsSource: 'lightning_deeplink',
      })
      return

    case 'nimiq:':
      await until(useDecrypt().decrypted).toBeTruthy()
      initializeFlow(FlowName.Payment, {
        initialState: { qrCodeScanner: url.toString(), startedFromDeepLink: true },
        analyticsSource: 'nimiq_deeplink',
      })
      return

    case 'nimiqpay:': {
      if (url.host !== 'miniapp') {
        logger.warn('Unknown nimiqpay action:', url.host)
        return
      }
      const raw = url.searchParams.get('url')
      if (!raw) {
        logger.warn('nimiqpay://miniapp missing url param')
        return
      }
      await openMiniAppFromDeeplink(raw)
      return
    }

    case 'https:':
    case 'http:': {
      if (url.host !== 'nimpay.app') {
        logger.log('Unhandled deeplink host:', url.host)
        return
      }
      const match = url.pathname.match(/^\/miniapps\/open\/(.+)$/)
      if (!match) {
        logger.log('Unhandled nimpay.app path:', url.pathname)
        return
      }
      const raw = decodeURIComponent(match[1]) + url.search + url.hash
      await openMiniAppFromDeeplink(raw)
      return
    }

    default:
      logger.log('Unhandled deeplink protocol:', url.protocol)
  }
}

async function openMiniAppFromDeeplink(raw: string): Promise<void> {
  const normalized = normalizeMiniAppUrl(raw)
  if (!normalized) {
    logger.warn('Invalid mini-app url in deeplink:', raw)
    return
  }
  const safety = isExternalDeepLinkUrlSafe(normalized)
  const isLocalDevUrl = isAllowedLocalDevUrl(new URL(normalized))
  if (!safety.ok && !isLocalDevUrl) {
    logger.warn('Refused unsafe mini-app deeplink:', normalized, safety.reasons)
    return
  }
  await until(useDecrypt().decrypted).toBeTruthy()
  const store = useMiniApps()
  if (isLocalDevUrl || !store.isTrustedMiniAppUrl(normalized)) {
    const confirmed = await confirmUntrustedMiniApp({ normalizedUrl: normalized, rawUrl: raw })
    if (!confirmed) {
      logger.log('User declined untrusted mini-app deeplink:', normalized)
      return
    }
  }
  const app = useApp()
  await launchMiniApp({ url: normalized, source: 'deeplink', language: app.language, userFiat: app.selectedFiat })
}

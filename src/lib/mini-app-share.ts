import { Share } from '@capacitor/share'
import { i18n } from '@/i18n/i18n-setup'
import { miniAppOpenDeeplink } from '@/lib/mini-app-deeplink'

export function shareMiniApp({ name, url }: { name: string, url: string }) {
  Share.share({
    title: name,
    text: i18n.t('Check out {name}! You can try this Mini App in Nimiq Pay.', { name }),
    url: miniAppOpenDeeplink(url),
  }).catch(() => {}) // user dismissing the share sheet rejects; not an error
}

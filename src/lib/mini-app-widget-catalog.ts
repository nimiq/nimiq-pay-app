import { getFaviconUrl } from '@/lib/site-metadata'
import { safeOrigin } from '@/lib/url-safety'
import { stripTrailingSlash, useMiniApps } from '@/stores/mini-apps'

/** The catalog entry whose URL is exactly this widget folder. */
export function catalogEntry(scope: string) {
  return useMiniApps().popularDApps.find(app => stripTrailingSlash(app.url) === stripTrailingSlash(scope))
}

/** The icon every widget surface shows for this folder. */
export function widgetIcon(scope: string): string {
  const miniApps = useMiniApps()
  const catalogSite = miniApps.popularDApps.some(app => safeOrigin(app.url, '') === safeOrigin(scope))
  return catalogSite && !catalogEntry(scope) ? getFaviconUrl(scope) : miniApps.iconForUrl(scope)
}

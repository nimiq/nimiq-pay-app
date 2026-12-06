import { useMiniApps } from '@/stores/mini-apps'

function parsed(url: string): URL | undefined {
  try {
    return new URL(url)
  }
  catch {
    return undefined
  }
}

function folderOf(url: URL): string {
  return url.pathname.replace(/\/+$/, '')
}

/** The app in My Apps a page belongs to: the kept app or catalog entry whose path holds it, the deepest one, a kept app before a catalog entry for the same folder; or else the page without query and hash. */
export function appUrlFor(url: string, keptAppUrls: string[] = []): string {
  const page = parsed(url)
  if (!page)
    return url
  const folder = folderOf(page)
  let owner: { url: string, folder: string } | undefined
  for (const candidate of [...keptAppUrls, ...useMiniApps().popularDApps.map(app => app.url)]) {
    const app = parsed(candidate)
    const appFolder = app && folderOf(app)
    if (app?.origin === page.origin && appFolder !== undefined && (folder === appFolder || folder.startsWith(`${appFolder}/`)) && appFolder.length > (owner?.folder.length ?? -1))
      owner = { url: candidate, folder: appFolder }
  }
  return owner?.url ?? `${page.origin}${page.pathname}`
}

import { getGoogleFaviconUrl } from '@/lib/site-metadata'

export const MINI_APP_FALLBACK_ICON = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyNCIgaGVpZ2h0PSIyNCIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJub25lIiBzdHJva2U9IiMxZjIzNDgiIHN0cm9rZS13aWR0aD0iMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIiBjbGFzcz0ibHVjaWRlIGx1Y2lkZS1nbG9iZS1pY29uIGx1Y2lkZS1nbG9iZSI+PGNpcmNsZSBjeD0iMTIiIGN5PSIxMiIgcj0iMTAiLz48cGF0aCBkPSJNMTIgMmExNC41IDE0LjUgMCAwIDAgMCAyMCAxNC41IDE0LjUgMCAwIDAgMC0yMCIvPjxwYXRoIGQ9Ik0yIDEyaDIwIi8+PC9zdmc+'

export const CATALOG_ICON = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="2.5" y="2.5" width="8.5" height="8.5" rx="2.6"/><rect x="13" y="2.5" width="8.5" height="8.5" rx="2.6"/><rect x="2.5" y="13" width="8.5" height="8.5" rx="2.6"/><rect x="13" y="16" width="8.5" height="2.5" rx="1.25"/><rect x="16" y="13" width="2.5" height="8.5" rx="1.25"/></svg>'

export function applyIconFallback(event: Event, url: string) {
  const img = event.target as HTMLImageElement
  const google = getGoogleFaviconUrl(url)
  if (img.dataset.iconFallback === 'google' || !google) {
    img.src = MINI_APP_FALLBACK_ICON
    return
  }
  img.dataset.iconFallback = 'google'
  img.src = google
}

import type { MiniAppMenuContext } from '@/stores/mini-apps'
import { flushPromises, mount } from '@vue/test-utils'
import { heart, heartOutline } from 'ionicons/icons'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { miniAppOpenDeeplink } from '@/lib/mini-app-deeplink'
import MiniAppActionsSheet from './MiniAppActionsSheet.vue'

const REPORT_URL = 'https://nimpay.app/miniapps/evm/evm-mini-wallet/report'

const { browserOpen, shareShare } = vi.hoisted(() => ({
  browserOpen: vi.fn(() => Promise.resolve()),
  shareShare: vi.fn(() => Promise.resolve()),
}))

const backHandlers = vi.hoisted(() => [] as Array<{ priority: number, handler: (next: () => void) => void }>)
vi.mock('@ionic/vue', () => ({
  IonIcon: { props: ['icon'], template: '<i :data-icon="icon" />' },
  useBackButton: (priority: number, handler: (next: () => void) => void) => {
    backHandlers.push({ priority, handler })
    return { unregister: vi.fn() }
  },
}))
vi.mock('@capacitor/browser', () => ({ Browser: { open: browserOpen } }))
vi.mock('@capacitor/share', () => ({ Share: { share: shareShare } }))
vi.mock('@capacitor/haptics', () => ({
  Haptics: { impact: vi.fn(() => Promise.resolve()) },
  ImpactStyle: { Light: 'LIGHT' },
}))

const { translate } = vi.hoisted(() => {
  const german: Record<string, string> = {
    'Share': 'Teilen',
    'Report': 'Melden',
    'Remove from Recently Viewed': 'Aus Zuletzt angesehen entfernen',
    'Add to My Apps': 'Zu Meine Apps hinzufügen',
    'Added to My Apps': 'Zu Meine Apps hinzugefügt',
    'Cancel': 'Abbrechen',
    'Actions for {name}': 'Aktionen für {name}',
    'Check out {name}! You can try this Mini App in Nimiq Pay.': 'Schau dir {name} an! Du kannst diese Mini App in Nimiq Pay ausprobieren.',
  }
  return { translate: (message: string, params: Record<string, unknown> = {}) => Object.entries(params).reduce((text, [key, value]) => text.replace(`{${key}}`, String(value)), german[message] ?? message) }
})
vi.mock('@/i18n/i18n-setup', () => ({ i18n: { t: translate } }))

const app = { name: 'EVM Mini Wallet', url: 'https://evm-mini-wallet.vercel.app/', icon: '' }

let wrapper: ReturnType<typeof mount> | undefined

async function mountSheet(context: MiniAppMenuContext) {
  browserOpen.mockClear()
  shareShare.mockClear()
  wrapper = mount(MiniAppActionsSheet, { props: { open: true, context }, attachTo: document.body, global: { mocks: { $t: translate } } })
  await flushPromises()
  return wrapper
}

function action(testid: string): HTMLElement | null {
  // Reka portals the sheet content to document.body, outside the wrapper root.
  return document.body.querySelector<HTMLElement>(`[data-testid="${testid}"]`)
}

function actionIds() {
  return Array.from(document.body.querySelectorAll('[role="dialog"] button[data-testid]'), button => button.getAttribute('data-testid'))
}

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  document.body.replaceChildren()
})

describe('miniAppActionsSheet', () => {
  it('shows share and report but not remove when the app is reportable but not removable', async () => {
    await mountSheet({ app, reportUrl: REPORT_URL, removable: false })
    expect(action('mini-app-share-action')).not.toBeNull()
    expect(action('mini-app-report-action')).not.toBeNull()
    expect(action('mini-app-remove-action')).toBeNull()
  })

  it('shows its rows, Cancel and its screen reader text in the app language', async () => {
    await mountSheet({ app, reportUrl: REPORT_URL, removable: true })
    expect(action('mini-app-share-action')!.textContent).toContain('Teilen')
    expect(action('mini-app-report-action')!.textContent).toContain('Melden')
    expect(action('mini-app-remove-action')!.textContent).toContain('Aus Zuletzt angesehen entfernen')
    expect(document.body.textContent).toContain('Abbrechen')
    expect(document.body.textContent).toContain('Aktionen für EVM Mini Wallet')
  })

  it('always shows share, even without report or remove', async () => {
    await mountSheet({ app, reportUrl: undefined, removable: false })
    expect(action('mini-app-share-action')).not.toBeNull()
    expect(action('mini-app-report-action')).toBeNull()
    expect(action('mini-app-remove-action')).toBeNull()
  })

  it('shares the open-deeplink with a CTA via the system share sheet and closes', async () => {
    const w = await mountSheet({ app, reportUrl: REPORT_URL, removable: false })
    action('mini-app-share-action')!.click()
    await flushPromises()

    expect(shareShare).toHaveBeenCalledWith({
      title: 'EVM Mini Wallet',
      text: 'Schau dir EVM Mini Wallet an! Du kannst diese Mini App in Nimiq Pay ausprobieren.',
      url: miniAppOpenDeeplink('https://evm-mini-wallet.vercel.app/'),
    })
    expect(w.emitted('update:open')?.at(-1)).toEqual([false])
  })

  it('opens the report URL in the system browser and closes', async () => {
    const w = await mountSheet({ app, reportUrl: REPORT_URL, removable: false })
    action('mini-app-report-action')!.click()
    await flushPromises()

    expect(browserOpen).toHaveBeenCalledWith({ url: REPORT_URL, toolbarColor: '#0582CA' })
    expect(w.emitted('update:open')?.at(-1)).toEqual([false])
  })

  it('shows the remove action and emits remove when chosen', async () => {
    const w = await mountSheet({ app, reportUrl: REPORT_URL, removable: true })
    expect(action('mini-app-remove-action')).not.toBeNull()

    action('mini-app-remove-action')!.click()
    await flushPromises()

    expect(w.emitted('remove')).toHaveLength(1)
    expect(browserOpen).not.toHaveBeenCalled()
    expect(w.emitted('update:open')?.at(-1)).toEqual([false])
  })

  it.each([
    { kept: false, label: 'Zu Meine Apps hinzufügen', icon: heartOutline },
    { kept: true, label: 'Zu Meine Apps hinzugefügt', icon: heart },
  ])('puts the My Apps action first and emits keep when chosen (in My Apps already: $kept)', async ({ kept, label, icon }) => {
    const w = await mountSheet({ app, reportUrl: REPORT_URL, removable: true, kept })
    expect(actionIds()).toEqual(['mini-app-keep-action', 'mini-app-share-action', 'mini-app-report-action', 'mini-app-remove-action'])
    expect(action('mini-app-keep-action')!.textContent).toContain(label)
    const drawn = action('mini-app-keep-action')!.querySelector('[data-icon]')!
    expect(drawn.getAttribute('data-icon')).toBe(icon)
    expect(drawn.getAttribute('aria-hidden')).toBe('true')

    action('mini-app-keep-action')!.click()
    await flushPromises()

    expect(w.emitted('keep')).toHaveLength(1)
    expect(w.emitted('update:open')?.at(-1)).toEqual([false])
  })

  it('offers no sizes and no removal for a widget', async () => {
    await mountSheet({ app, removable: false, widget: {} })
    expect(actionIds()).toEqual(['mini-app-share-action'])
    expect(document.body.textContent).not.toContain('Remove')
  })

  it('names the widget\'s site under its name', async () => {
    await mountSheet({ app, removable: false, address: 'swapspace.example', widget: {} })
    expect(action('mini-app-address')!.textContent!.trim()).toBe('swapspace.example')
  })

  it('offers no Share for a blocked widget', async () => {
    await mountSheet({ app, removable: false, shareable: false, widget: {} })
    expect(action('mini-app-share-action')).toBeNull()
  })

  it('offers a widget\'s new name when there is one, and emits when chosen', async () => {
    await mountSheet({ app, removable: false, widget: {} })
    expect(action('mini-app-use-new-name-action')).toBeNull()
    wrapper?.unmount()
    await mountSheet({ app, removable: false, newName: 'SwapSpace', widget: {} })
    action('mini-app-use-new-name-action')!.click()
    expect(wrapper!.emitted('useNewName')).toHaveLength(1)
    expect(wrapper!.emitted('update:open')).toEqual([[false]])
  })

  it('offers to stop sharing addresses when the widget shares them, and emits when chosen', async () => {
    await mountSheet({ app, removable: false, widget: {} })
    expect(action('mini-app-stop-sharing-action')).toBeNull()
    wrapper?.unmount()
    await mountSheet({ app, removable: false, sharesAddresses: true, widget: {} })
    action('mini-app-stop-sharing-action')!.click()
    expect(wrapper!.emitted('stopSharing')).toHaveLength(1)
  })

  it('offers a permission waiting for the user, and emits when chosen', async () => {
    await mountSheet({ app, removable: false, newPermissions: true, widget: {} })
    action('mini-app-new-permissions-action')!.click()
    expect(wrapper!.emitted('usePermissions')).toHaveLength(1)
  })

  it('groups what waits for the user apart from the usual actions', async () => {
    await mountSheet({ app, removable: false, shareable: true, newName: 'New', newPermissions: true, sharesAddresses: true, widget: {} })
    const updates = action('mini-app-updates')!
    for (const testid of ['mini-app-use-new-name-action', 'mini-app-new-permissions-action'])
      expect(updates.querySelector(`[data-testid="${testid}"]`)).not.toBeNull()
    for (const testid of ['mini-app-share-action', 'mini-app-stop-sharing-action'])
      expect(updates.querySelector(`[data-testid="${testid}"]`)).toBeNull()
  })

  it('offers to share addresses again after the user stopped, among the usual actions', async () => {
    await mountSheet({ app, removable: false, stoppedPermissions: true, widget: {} })
    expect(action('mini-app-updates')).toBeNull()
    action('mini-app-share-again-action')!.click()
    expect(wrapper!.emitted('usePermissions')).toHaveLength(1)
  })

  it('closes on Android\'s back button while open, and lets it through while closed', async () => {
    await mountSheet({ app, removable: false, widget: {} })
    const next = vi.fn()
    backHandlers.at(-1)!.handler(next)
    expect(wrapper!.emitted('update:open')).toEqual([[false]])
    expect(next).not.toHaveBeenCalled()
    await wrapper!.setProps({ open: false })
    backHandlers.at(-1)!.handler(next)
    expect(next).toHaveBeenCalled()
  })

  it('has no updates block when nothing waits', async () => {
    await mountSheet({ app, removable: false, widget: {} })
    expect(action('mini-app-updates')).toBeNull()
  })

  it('lets a widget menu scroll within the screen', async () => {
    await mountSheet({ app, removable: false, widget: {} })
    const dialog = document.body.querySelector('[role="dialog"]')!
    expect(dialog.classList).toContain('max-h-[calc(100dvh-var(--ion-safe-area-top)-1rem)]')
    expect(dialog.classList).toContain('overflow-y-auto')
  })

  it('leaves the plain Mini App menu\'s height and title alone', async () => {
    await mountSheet({ app, removable: true })
    const dialog = document.body.querySelector('[role="dialog"]')!
    expect(Array.from(dialog.classList).filter(name => name.startsWith('max-h-') || name.startsWith('overflow-'))).toEqual([])
    expect(dialog.querySelector('h2')!.hasAttribute('dir')).toBe(false)
  })

  it('names the widget it acts on, on screen and for screen readers', async () => {
    await mountSheet({ app, removable: false, address: 'evm-mini-wallet.vercel.app', widget: { name: 'Bean subscription' } })
    expect(action('mini-app-widget-name')!.textContent!.trim()).toBe('Bean subscription')
    expect(document.body.textContent).toContain('Aktionen für Bean subscription')
    expect(document.body.textContent).not.toContain('Aktionen für EVM Mini Wallet')
  })

  it('names only the Mini App for a widget without a name of its own', async () => {
    await mountSheet({ app, removable: false, widget: {} })
    expect(action('mini-app-widget-name')).toBeNull()
    expect(document.body.textContent).toContain('Aktionen für EVM Mini Wallet')
  })

  it('lets right-to-left names in the header set their own direction', async () => {
    await mountSheet({ app: { ...app, name: 'مقهى لومن' }, removable: false, address: 'lumen.example', widget: { name: 'קפה' } })
    const dialog = document.body.querySelector('[role="dialog"]')!
    const title = Array.from(dialog.querySelectorAll('h2')).find(el => el.textContent!.trim() === 'مقهى لومن')!
    expect(title.getAttribute('dir')).toBe('auto')
    expect(action('mini-app-widget-name')!.getAttribute('dir')).toBe('auto')
    expect(action('mini-app-address')!.getAttribute('dir')).toBe('auto')
  })

  it('loads a widget\'s icon without cookies, and falls back to the generic icon, never to Google\'s favicon service', async () => {
    await mountSheet({ app: { ...app, icon: 'https://evm-mini-wallet.vercel.app/icon.png' }, removable: false, widget: {} })
    const icon = document.body.querySelector<HTMLImageElement>('[role="dialog"] img')!
    expect(icon.getAttribute('crossorigin')).toBe('anonymous')
    icon.dispatchEvent(new Event('error'))
    expect(icon.getAttribute('src')).toMatch(/^data:image\/svg\+xml/)
  })

  it('keeps the plain Mini App menu\'s icon and its fallback to Google\'s favicon service', async () => {
    await mountSheet({ app: { ...app, icon: 'https://evm-mini-wallet.vercel.app/icon.png' }, removable: true })
    const icon = document.body.querySelector<HTMLImageElement>('[role="dialog"] img')!
    expect(icon.hasAttribute('crossorigin')).toBe(false)
    icon.dispatchEvent(new Event('error'))
    expect(icon.getAttribute('src')).toContain('https://t2.gstatic.com/faviconV2?')
    icon.dispatchEvent(new Event('error'))
    expect(icon.getAttribute('src')).toMatch(/^data:image\/svg\+xml/)
  })
})

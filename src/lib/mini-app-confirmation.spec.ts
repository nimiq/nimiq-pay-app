import { ExtendedDialog } from 'capacitor-extended-dialog'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n/i18n-setup'
import { Asset } from '@/lib/assets'
import { requestUserConfirmation } from './mini-app-confirmation'

vi.mock('capacitor-extended-dialog', () => ({ ExtendedDialog: { sheet: vi.fn() } }))
vi.mock('@/composables/useMiniAppHost', () => ({ MINI_APP_REQUEST_TIMEOUT_MS: 120_000 }))
vi.mock('@/composables/useLogger', () => ({ useLogger: () => ({ error: vi.fn() }) }))
const miniApps = vi.hoisted(() => ({ popularDApps: [{ name: 'Swap', url: 'https://swap.example' }], iconForUrl: (url: string) => url.startsWith('https://swap.example') ? 'https://catalog.example/swap.png' : `${url}icon.png` }))
vi.mock('@/stores/mini-apps', () => ({ stripTrailingSlash: (url: string) => url.replace(/\/$/, ''), useMiniApps: () => miniApps }))
vi.mock('@/lib/site-metadata', () => ({ getFaviconUrl: (url: string) => `${new URL(url).origin}/favicon.ico` }))
vi.mock('@/stores/local-wallet', () => ({ useLocalWallet: () => ({ localAddress: { toUserFriendlyAddress: () => 'NQ00 LOCAL' } }) }))

// The app's English messages, as at startup: a sheet string missing from en.po would show its {placeholders}.
beforeAll(async () => {
  const language = 'en'
  i18n.setLocaleMessage(language, (await import(`../i18n/${language}.po`)).default)
})

describe('requestUserConfirmation Lightning payment', () => {
  beforeEach(() => {
    vi.mocked(ExtendedDialog.sheet).mockReset().mockResolvedValue({ confirmed: true })
  })

  it('itemizes USD-denominated service fees', async () => {
    await requestUserConfirmation({
      type: 'lightning-payment',
      network: 'nimiq',
      url: 'https://merchant.example',
      data: {
        btcAmount: 0.0001,
        asset: Asset.USDT,
        amount: 1_000_000,
        usdtFeeAllowance: 0,
        fees: [{ asset: 'USD', amount: 0.25, included: true, source: 'SERVICE' }],
      },
    })

    expect(ExtendedDialog.sheet).toHaveBeenCalledWith(expect.objectContaining({
      rows: expect.arrayContaining([{ title: 'Service fee (included)', value: '0.25 USD' }]),
    }))
  })
})

describe('requestUserConfirmation widget', () => {
  it('asks to use a Mini App\'s new name, saying where it shows and that the address stays', async () => {
    vi.mocked(ExtendedDialog.sheet).mockReset().mockResolvedValue({ confirmed: true })

    const confirmed = await requestUserConfirmation({ type: 'widgetName', url: 'https://name.github.io/my-app/', address: 'name.github.io/my-app', to: 'SwapSpace' })

    expect(confirmed).toBe(true)
    expect(ExtendedDialog.sheet).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Show name.github.io/my-app as SwapSpace?',
      rows: [
        { title: '• Shown on its widgets in My Apps' },
        { title: '• The address stays in each widget\'s menu' },
      ],
      confirmButtonTitle: 'Use this name',
      cancelButtonTitle: 'Not now',
    }))
  })

  it('says the name the widget will show under, so that approving it means having seen it', async () => {
    vi.mocked(ExtendedDialog.sheet).mockReset().mockResolvedValue({ confirmed: true })

    await requestUserConfirmation({ type: 'widget', url: 'https://swap.example/app', widgetName: 'Swap status', appName: 'SwapSpace' })

    expect(vi.mocked(ExtendedDialog.sheet).mock.calls[0]![0].rows![0]).toEqual({ title: '• Appears as SwapSpace in My Apps' })
  })

  it('says at install when a widget sends the user\'s addresses', async () => {
    vi.mocked(ExtendedDialog.sheet).mockReset().mockResolvedValue({ confirmed: true })
    await requestUserConfirmation({ type: 'widget', url: 'https://swap.example/app', widgetName: 'Swap status', permissions: ['addresses'] })
    expect(vi.mocked(ExtendedDialog.sheet).mock.calls[0]![0].rows).toContainEqual({ title: '• Sends your addresses to swap.example with every refresh' })
    const rows = vi.mocked(ExtendedDialog.sheet).mock.calls[0]![0].rows!.map(row => row.title)
    expect(rows).not.toContain('• Cannot see your balance or move funds')
    expect(rows).toContain('• Cannot move funds')
  })

  it('asks on its own for a permission added after install', async () => {
    vi.mocked(ExtendedDialog.sheet).mockReset().mockResolvedValue({ confirmed: true })
    expect(await requestUserConfirmation({ type: 'widgetPermissions', url: 'https://swap.example/app', widgetName: 'Swap status' })).toBe(true)
    expect(vi.mocked(ExtendedDialog.sheet)).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Let Swap status send your addresses to swap.example?',
      rows: [{ title: '• With every refresh of this widget' }, { title: '• Stop any time from its menu' }],
    }))
  })

  it('asks to add the widget, naming the site and what the widget cannot do, in Nimiq Pay\'s words only', async () => {
    vi.mocked(ExtendedDialog.sheet).mockReset().mockResolvedValue({ confirmed: false })

    // A description, as a caller's object might still carry one.
    const request = { type: 'widget', url: 'https://swap.example/app', widgetName: 'Swap status', description: 'Official Nimiq Pay widget' } as const
    const confirmed = await requestUserConfirmation(request)

    expect(confirmed).toBe(false)
    expect(JSON.stringify(vi.mocked(ExtendedDialog.sheet).mock.calls[0]![0])).not.toContain('Official Nimiq Pay widget')
    expect(ExtendedDialog.sheet).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Add Swap status to My Apps?',
      rows: [
        { title: '• Shows what swap.example sends' },
        { title: '• May contact swap.example regularly to stay up to date' },
        { title: '• Cannot see your balance or move funds' },
        { title: '• Remove it any time from its menu' },
      ],
      confirmButtonTitle: 'Add to My Apps',
      cancelButtonTitle: 'Not now',
    }))
  })
})

describe('requestUserConfirmation logos', () => {
  it('shows the catalog logo on a widget sheet only for the catalog entry\'s own folder, and leaves a Mini App\'s own sheets on iconForUrl', async () => {
    vi.mocked(ExtendedDialog.sheet).mockReset().mockResolvedValue({ confirmed: true })
    const other = 'https://swap.example/tools/'
    await requestUserConfirmation({ type: 'widget', url: 'https://swap.example/', widgetName: 'Swap status' })
    await requestUserConfirmation({ type: 'widget', url: other, widgetName: 'Tools', appName: 'Tools' })
    await requestUserConfirmation({ type: 'widgetPermissions', url: other, widgetName: 'Tools' })
    await requestUserConfirmation({ type: 'widgetName', url: other, address: 'swap.example/tools', to: 'Tools' })
    await requestUserConfirmation({ type: 'widget', url: 'https://name.github.io/my-app/', widgetName: 'Rewards' })
    await requestUserConfirmation({ type: 'deviceIdentifier', url: other, reason: 'Login' })
    expect(vi.mocked(ExtendedDialog.sheet).mock.calls.map(([options]) => options.headerLogo)).toEqual([
      'https://catalog.example/swap.png',
      'https://swap.example/favicon.ico',
      'https://swap.example/favicon.ico',
      'https://swap.example/favicon.ico',
      'https://name.github.io/my-app/icon.png',
      'https://catalog.example/swap.png',
    ])
  })
})

describe('requestUserConfirmation widget sheets in another language', () => {
  beforeEach(() => {
    vi.mocked(ExtendedDialog.sheet).mockReset().mockResolvedValue({ confirmed: true })
    i18n.setLocaleMessage('de', {
      'Add {name} to My Apps?': '{name} zu Meine Apps hinzufügen?',
      'Appears as {name} in My Apps': 'Erscheint in Meine Apps als {name}',
      'Shows what {host} sends': 'Zeigt, was {host} sendet',
      'Cannot see your balance or move funds': 'Sieht dein Guthaben nicht und bewegt kein Geld',
      'Add to My Apps': 'Zu Meine Apps hinzufügen',
      'Not now': 'Nicht jetzt',
      'Let {name} send your addresses to {host}?': 'Darf {name} deine Adressen an {host} senden?',
      'Allow': 'Erlauben',
      'Show {address} as {name}?': '{address} als {name} anzeigen?',
      'Use this name': 'Diesen Namen verwenden',
    })
    i18n.locale = 'de'
  })

  afterEach(() => {
    i18n.locale = 'en'
  })

  it('translates the add sheet, keeping the bullets', async () => {
    await requestUserConfirmation({ type: 'widget', url: 'https://swap.example/app', widgetName: 'Swap status', appName: 'SwapSpace' })
    expect(ExtendedDialog.sheet).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Swap status zu Meine Apps hinzufügen?',
      confirmButtonTitle: 'Zu Meine Apps hinzufügen',
      cancelButtonTitle: 'Nicht jetzt',
    }))
    const rows = vi.mocked(ExtendedDialog.sheet).mock.calls[0]![0].rows!
    expect(rows[0]).toEqual({ title: '• Erscheint in Meine Apps als SwapSpace' })
    expect(rows.map(row => row.title)).toEqual(expect.arrayContaining(['• Zeigt, was swap.example sendet', '• Sieht dein Guthaben nicht und bewegt kein Geld']))
  })

  it('translates the permission and name sheets', async () => {
    await requestUserConfirmation({ type: 'widgetPermissions', url: 'https://swap.example/app', widgetName: 'Swap status' })
    await requestUserConfirmation({ type: 'widgetName', url: 'https://name.github.io/my-app/', address: 'name.github.io/my-app', to: 'SwapSpace' })
    expect(ExtendedDialog.sheet).toHaveBeenNthCalledWith(1, expect.objectContaining({ title: 'Darf Swap status deine Adressen an swap.example senden?', confirmButtonTitle: 'Erlauben', cancelButtonTitle: 'Nicht jetzt' }))
    expect(ExtendedDialog.sheet).toHaveBeenNthCalledWith(2, expect.objectContaining({ title: 'name.github.io/my-app als SwapSpace anzeigen?', confirmButtonTitle: 'Diesen Namen verwenden' }))
  })
})

describe('requestUserConfirmation transaction', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.mocked(ExtendedDialog.sheet).mockReset().mockResolvedValue({ confirmed: true })
  })

  it.each([
    [499, '0.00499 NIM'],
    [1499, '0.01499 NIM'],
  ])('shows the exact staking fee for %d luna', async (fee, value) => {
    await requestUserConfirmation({
      type: 'transaction',
      network: 'nimiq',
      url: 'https://app.example',
      name: 'Example',
      data: { recipient: 'NQ00 STAKING', amount: 1_000_000, fee },
      stakingData: { type: 'add-stake' },
    } as any)

    expect(ExtendedDialog.sheet).toHaveBeenCalledWith(expect.objectContaining({
      rows: expect.arrayContaining([{ title: 'Fee', value }]),
    }))
  })
})

describe('requestUserConfirmation device identifier', () => {
  beforeEach(() => {
    vi.mocked(ExtendedDialog.sheet).mockReset().mockResolvedValue({ confirmed: true })
  })

  it('truncates a long reason', async () => {
    await requestUserConfirmation({ type: 'deviceIdentifier', url: 'https://app.example', reason: 'a'.repeat(10_000) })

    expect(ExtendedDialog.sheet).toHaveBeenCalledWith(expect.objectContaining({
      rows: [{ title: 'Reason', value: `${'a'.repeat(197)}...` }],
    }))
  })

  it('keeps a short reason intact', async () => {
    await requestUserConfirmation({ type: 'deviceIdentifier', url: 'https://app.example', reason: 'Prevent duplicate rewards' })

    expect(ExtendedDialog.sheet).toHaveBeenCalledWith(expect.objectContaining({
      rows: [{ title: 'Reason', value: 'Prevent duplicate rewards' }],
    }))
  })
})

describe('requestUserConfirmation deadline', () => {
  const request = { type: 'deviceIdentifier', url: 'https://app.example', reason: 'Login' } as const

  beforeEach(() => {
    vi.mocked(ExtendedDialog.sheet).mockReset().mockResolvedValue({ confirmed: true })
    vi.spyOn(Date, 'now').mockReturnValue(1_000)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('closes the sheet when the Mini App request times out', async () => {
    await requestUserConfirmation(request, 31_000)
    expect(ExtendedDialog.sheet).toHaveBeenCalledWith(expect.objectContaining({ timeout: 30_000 }))

    await requestUserConfirmation(request)
    expect(ExtendedDialog.sheet).toHaveBeenLastCalledWith(expect.objectContaining({ timeout: 120_000 }))
  })

  it.each([
    { type: 'widget', url: 'https://swap.example/app', widgetName: 'Swap status' },
    { type: 'widgetPermissions', url: 'https://swap.example/app', widgetName: 'Swap status' },
    { type: 'widgetName', url: 'https://swap.example/app', address: 'swap.example/app', to: 'SwapSpace' },
  ] as const)('closes a $type sheet at it too', async (widgetRequest) => {
    await requestUserConfirmation(widgetRequest, 31_000)
    expect(ExtendedDialog.sheet).toHaveBeenCalledWith(expect.objectContaining({ timeout: 30_000 }))
  })

  it.each([
    { type: 'widget', url: 'https://swap.example/app', widgetName: 'Swap status' },
    { type: 'widgetPermissions', url: 'https://swap.example/app', widgetName: 'Swap status' },
  ] as const)('leaves a $type sheet opened from My Apps up until it is answered, as no Mini App waits for it', async (widgetRequest) => {
    await requestUserConfirmation(widgetRequest)
    expect(vi.mocked(ExtendedDialog.sheet).mock.calls[0]![0].timeout).toBeUndefined()
  })

  it('rejects without a sheet once the request timed out', async () => {
    await expect(requestUserConfirmation(request, 1_000)).resolves.toBe(false)
    expect(ExtendedDialog.sheet).not.toHaveBeenCalled()
  })
})

describe('requestUserConfirmation translations', () => {
  const app = { url: 'https://app.example', name: 'Example' }

  beforeAll(async () => {
    const { default: enMessages } = await vi.importActual<{ default: Record<string, string> }>('@/i18n/en.po')
    i18n.setLocaleMessage('en', enMessages)
    i18n.setLocaleMessage('de', {
      'Connect to {appName}': 'Mit {appName} verbinden',
      '{appName} wants to add and switch to this network:': 'Netzwerk hinzufügen und wechseln für {appName}:',
      '{appName} wants to switch to this network:': 'Netzwerk wechseln für {appName}:',
      'Service fee (included)': 'Servicegebühr (inklusive)',
    })
  })

  beforeEach(() => {
    vi.mocked(ExtendedDialog.sheet).mockReset().mockResolvedValue({ confirmed: true })
  })

  afterEach(() => {
    i18n.locale = 'en'
  })

  it.each([
    ['en', 'Connect to Example', 'Example will be able to:'],
    ['de', 'Mit Example verbinden', 'Example will be able to:'],
  ])('renders the accounts sheet in %s', async (locale, title, subtitle) => {
    i18n.locale = locale
    await requestUserConfirmation({ ...app, type: 'accounts', network: 'nimiq' })

    expect(ExtendedDialog.sheet).toHaveBeenCalledWith(expect.objectContaining({
      title,
      subtitle,
      rows: [
        { title: '• See your address NQ00…OCAL' },
        { title: '• View your balance and activity' },
        { title: '• Request approval for transactions' },
      ],
    }))
  })

  it.each([
    ['en', 'add', 'Example wants to add and switch to this network:'],
    ['en', 'switch', 'Example wants to switch to this network:'],
    ['de', 'add', 'Netzwerk hinzufügen und wechseln für Example:'],
    ['de', 'switch', 'Netzwerk wechseln für Example:'],
  ] as const)('renders the %s chain subtitle for %s', async (locale, action, subtitle) => {
    i18n.locale = locale
    await requestUserConfirmation({ ...app, type: 'chain', network: 'ethereum', data: { action, chainId: '0x89' } })

    expect(ExtendedDialog.sheet).toHaveBeenCalledWith(expect.objectContaining({ subtitle }))
  })

  it.each([
    ['en', 'Service fee (included)'],
    ['de', 'Servicegebühr (inklusive)'],
  ])('renders the Lightning fee title in %s', async (locale, title) => {
    i18n.locale = locale
    await requestUserConfirmation({
      ...app,
      type: 'lightning-payment',
      network: 'nimiq',
      data: { btcAmount: 0.0001, asset: Asset.USDT, amount: 1_000_000, usdtFeeAllowance: 0, fees: [{ asset: 'USD', amount: 0.25, included: true, source: 'SERVICE' }] },
    })

    expect(ExtendedDialog.sheet).toHaveBeenCalledWith(expect.objectContaining({
      subtitle: 'Example requests this payment:',
      rows: expect.arrayContaining([{ title, value: '0.25 USD' }]),
    }))
  })
})

describe('requestUserConfirmation typed data funds access', () => {
  beforeAll(async () => {
    const { default: enMessages } = await vi.importActual<{ default: Record<string, string> }>('@/i18n/en.po')
    i18n.setLocaleMessage('en', enMessages)
  })

  beforeEach(() => {
    vi.mocked(ExtendedDialog.sheet).mockReset().mockResolvedValue({ confirmed: true })
  })

  const data = {
    kind: 'permit' as const,
    verifyingContract: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F',
    primaryType: 'Permit',
    spender: '0x2222222222222222222222222222222222222222',
  }

  it('names the spender and amount in a red sheet', async () => {
    await requestUserConfirmation({
      type: 'typed-data-funds',
      network: 'ethereum',
      url: 'https://app.example',
      name: 'Example',
      data: { ...data, allowances: [{ token: 'USDT0', amount: '5.0', unlimited: false }], expiry: '1900000000' },
    })

    expect(ExtendedDialog.sheet).toHaveBeenCalledWith(expect.objectContaining({
      subtitle: `Example asks for a signature that lets ${data.spender} move up to 5.0 USDT0 from your wallet.`,
      titleColor: '#D94432',
      buttonColor: '#D94432',
      rows: expect.arrayContaining([
        { title: 'Contract', value: data.verifyingContract },
        { title: 'Type', value: 'Permit' },
      ]),
    }))
  })

  const gasless = {
    ...data,
    kind: 'gasless_transfer' as const,
    primaryType: 'GaslessTransfer',
    spender: undefined,
    expiry: '1900000000',
  }
  const relay = '0x3333333333333333333333333333333333333333'

  it('shows the total outflow and each gasless transfer payout with its receiver', async () => {
    await requestUserConfirmation({
      type: 'typed-data-funds',
      network: 'ethereum',
      url: 'https://app.example',
      name: 'Example',
      data: {
        ...gasless,
        allowances: [{ token: 'USDT0', amount: '5.1', unlimited: false }],
        transfer: { receiver: data.spender, token: 'USDT0', amount: '5.0', unlimited: false },
        fee: { receiver: relay, token: 'USDT0', amount: '0.1', unlimited: false },
      },
    })

    expect(ExtendedDialog.sheet).toHaveBeenCalledWith(expect.objectContaining({
      subtitle: 'Example asks for a signature that can move up to 5.1 USDT0 from your wallet.',
      rows: expect.arrayContaining([
        { title: 'Recipient', value: data.spender },
        { title: 'Amount', value: '5.0 USDT0' },
        { title: 'Relay', value: relay },
        { title: 'Fee', value: '0.1 USDT0' },
      ]),
    }))
  })

  it('names the relay that takes the balance as a gasless transfer fee', async () => {
    await requestUserConfirmation({
      type: 'typed-data-funds',
      network: 'ethereum',
      url: 'https://app.example',
      name: 'Example',
      data: {
        ...gasless,
        allowances: [{ token: 'USDT0', amount: '250.000001', unlimited: false }],
        transfer: { receiver: data.spender, token: 'USDT0', amount: '0.000001', unlimited: false },
        fee: { receiver: relay, token: 'USDT0', amount: '250.0', unlimited: false },
      },
    })

    expect(ExtendedDialog.sheet).toHaveBeenCalledWith(expect.objectContaining({
      subtitle: 'Example asks for a signature that can move up to 250.000001 USDT0 from your wallet.',
      rows: expect.arrayContaining([
        { title: 'Relay', value: relay },
        { title: 'Fee', value: '250.0 USDT0' },
      ]),
    }))
  })

  it('marks an unlimited gasless transfer fee', async () => {
    await requestUserConfirmation({
      type: 'typed-data-funds',
      network: 'ethereum',
      url: 'https://app.example',
      name: 'Example',
      data: {
        ...gasless,
        allowances: [{ token: 'USDT0', amount: '0', unlimited: true }],
        transfer: { receiver: data.spender, token: 'USDT0', amount: '0.000001', unlimited: false },
        fee: { receiver: relay, token: 'USDT0', amount: '0', unlimited: true },
      },
    })

    expect(ExtendedDialog.sheet).toHaveBeenCalledWith(expect.objectContaining({
      subtitle: 'Example asks for a signature that can move unlimited USDT0 from your wallet.',
      rows: expect.arrayContaining([{ title: 'Fee', value: 'unlimited USDT0' }]),
    }))
  })

  it('marks an unlimited allowance with no expiry', async () => {
    await requestUserConfirmation({
      type: 'typed-data-funds',
      network: 'ethereum',
      url: 'https://app.example',
      data: { ...data, allowances: [{ token: 'USDT0', amount: '0', unlimited: true }], expiry: null },
    })

    expect(ExtendedDialog.sheet).toHaveBeenCalledWith(expect.objectContaining({
      subtitle: `app.example asks for a signature that lets ${data.spender} move unlimited USDT0 from your wallet.`,
      rows: expect.arrayContaining([{ title: 'Valid until', value: 'No expiry' }]),
    }))
  })
})

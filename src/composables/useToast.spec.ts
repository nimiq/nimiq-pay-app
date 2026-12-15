import { beforeEach, describe, expect, it, vi } from 'vitest'

interface MockToast {
  message: string
  present: ReturnType<typeof vi.fn>
  dismiss: ReturnType<typeof vi.fn>
  remove: ReturnType<typeof vi.fn>
  onDidDismiss: () => Promise<void>
}

const state = vi.hoisted(() => ({
  creates: [] as Array<{ resolve: () => void, toast: MockToast, options: Record<string, unknown> }>,
}))

vi.mock('@ionic/vue', () => ({
  toastController: {
    create: vi.fn((options: { message: string }) => {
      const { message } = options
      let dismissed!: () => void
      const didDismiss = new Promise<void>(resolve => dismissed = resolve)
      // A real element, like Ionic returns: Vue refs don't proxy DOM nodes, so identity checks hold
      const toast: MockToast = Object.assign(document.createElement('ion-toast'), {
        message,
        present: vi.fn(async () => {}),
        dismiss: vi.fn(async () => dismissed()),
        remove: vi.fn(),
        onDidDismiss: () => didDismiss,
      })
      return new Promise<MockToast>(resolve => state.creates.push({ resolve: () => resolve(toast), toast, options }))
    }),
  },
}))
vi.mock('@capacitor/haptics', () => ({
  Haptics: { notification: vi.fn() },
  NotificationType: { Success: 'SUCCESS', Warning: 'WARNING', Error: 'ERROR' },
}))
vi.mock('@/components/icons', () => ({ toastError: '', toastSpinner: '', toastSuccess: '', toastWarning: '' }))
vi.mock('@/composables/useLogger', () => ({ useLogger: () => ({ log: vi.fn(), error: vi.fn() }) }))

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

function shownAnchor() {
  const anchor = document.getElementById('my-apps-dots') ?? document.body.appendChild(Object.assign(document.createElement('div'), { id: 'my-apps-dots' }))
  Object.defineProperty(anchor, 'offsetParent', { value: document.body })
}

describe('useToast', () => {
  beforeEach(() => {
    state.creates.length = 0
    document.getElementById('my-apps-dots')?.remove()
    vi.resetModules()
  })

  it('does not orphan a keepOpen spinner whose create() resolves after a newer toast', async () => {
    const { useToast } = await import('./useToast')
    const { setToast, toast } = useToast()

    setToast({ message: 'Activating scanner', type: 'spinner', keepOpen: true })
    await flush()
    setToast({ message: 'No permission to use the camera', type: 'error' })
    await flush()
    const [spinner, error] = state.creates

    error.resolve()
    await flush()
    spinner.resolve()
    await flush()

    expect(toast.value?.message).toBe('No permission to use the camera')
    expect(spinner.toast.present).not.toHaveBeenCalled()
    expect(spinner.toast.remove).toHaveBeenCalled()
  })

  it('drops a pending toast when clearToast() runs before its create() resolves', async () => {
    const { useToast } = await import('./useToast')
    const { setToast, clearToast, toast } = useToast()

    setToast({ message: 'Activating scanner', type: 'spinner', keepOpen: true })
    await flush()
    await clearToast()
    state.creates[0].resolve()
    await flush()

    expect(toast.value).toBeNull()
    expect(state.creates[0].toast.present).not.toHaveBeenCalled()
  })

  it('clearToast(message) leaves a toast that replaced that message', async () => {
    const { useToast } = await import('./useToast')
    const { setToast, clearToast, toast } = useToast()

    setToast({ message: 'Activating scanner', type: 'spinner', keepOpen: true })
    await flush()
    state.creates[0].resolve()
    await flush()
    setToast({ message: 'No permission to use the camera', type: 'error' })
    await clearToast('Activating scanner')
    await flush()
    state.creates[1].resolve()
    await flush()
    await clearToast('Activating scanner')

    expect(state.creates[0].toast.dismiss).toHaveBeenCalled()
    expect(toast.value?.message).toBe('No permission to use the camera')
    expect(state.creates[1].toast.dismiss).not.toHaveBeenCalled()
  })

  it('clearToast(message) dismisses the toast while it is still shown', async () => {
    const { useToast } = await import('./useToast')
    const { setToast, clearToast, toast } = useToast()

    setToast({ message: 'Activating scanner', type: 'spinner', keepOpen: true })
    await flush()
    state.creates[0].resolve()
    await flush()
    await clearToast('Activating scanner')
    await flush()

    expect(state.creates[0].toast.dismiss).toHaveBeenCalled()
    expect(toast.value).toBeNull()
  })

  it('still dedupes a repeated message while the first call is pending', async () => {
    const { useToast } = await import('./useToast')
    const { setToast } = useToast()

    setToast({ message: 'Copied' })
    setToast({ message: 'Copied' })
    await flush()

    expect(state.creates).toHaveLength(1)
  })

  it('shows a toast with an action again with the same text, with the new action', async () => {
    const { useToast } = await import('./useToast')
    const { setToast } = useToast()
    const first = vi.fn()
    const second = vi.fn()

    setToast({ message: 'Added to My Apps', action: { label: 'View', run: first } })
    await flush()
    state.creates[0]!.resolve()
    await flush()
    setToast({ message: 'Added to My Apps', action: { label: 'View', run: second } })
    await flush()

    expect(state.creates.map(({ options }) => options.buttons)).toEqual([[{ text: 'View', handler: first }], [{ text: 'View', handler: second }]])
  })

  it('replaces a toast with an action by the same text without one, and dedupes a repeat of that', async () => {
    const { useToast } = await import('./useToast')
    const { setToast } = useToast()

    setToast({ message: 'Added to My Apps', action: { label: 'View', run: vi.fn() } })
    await flush()
    state.creates[0]!.resolve()
    await flush()
    setToast({ message: 'Added to My Apps' })
    await flush()
    setToast({ message: 'Added to My Apps' })
    await flush()

    expect(state.creates).toHaveLength(2)
    expect(state.creates[1]!.options.buttons).toBeUndefined()
  })

  it('passes an action button and a subtitle to the toast', async () => {
    const { useToast } = await import('./useToast')
    const { setToast } = useToast()
    const run = vi.fn()
    const onDidDismiss = vi.fn()
    shownAnchor()

    setToast({ message: 'Price widget was removed', subtitle: 'Swap no longer offers a size that fits here', action: { label: 'Undo', run }, position: 'bottom', positionAnchor: 'my-apps-dots', onDidDismiss })
    await flush()
    const [{ options, resolve, toast }] = state.creates
    resolve()
    await flush()

    expect(options).toMatchObject({ header: 'Price widget was removed', message: 'Swap no longer offers a size that fits here', position: 'bottom', positionAnchor: 'my-apps-dots' })
    expect(options.cssClass).toEqual(['notification-alert-toast', 'two-line-alert-toast'])
    expect(options.buttons).toEqual([{ text: 'Undo', handler: run }])
    expect(onDidDismiss).not.toHaveBeenCalled()
    await toast.dismiss()
    await flush()
    expect(onDidDismiss).toHaveBeenCalledOnce()
  })

  it('keeps the default place while the anchor is missing or hidden, where Ionic would put the toast off screen', async () => {
    const { useToast } = await import('./useToast')
    const { setToast } = useToast()
    setToast({ message: 'Missing', position: 'bottom', positionAnchor: 'my-apps-dots' })
    await flush()
    const anchor = Object.assign(document.createElement('div'), { id: 'my-apps-dots' })
    document.body.append(anchor)
    setToast({ message: 'Hidden', position: 'bottom', positionAnchor: 'my-apps-dots' })
    await flush()
    shownAnchor()
    setToast({ message: 'Shown', position: 'bottom', positionAnchor: 'my-apps-dots' })
    await flush()

    expect(state.creates.map(({ options }) => [options.message, options.positionAnchor])).toEqual([['Missing', undefined], ['Hidden', undefined], ['Shown', 'my-apps-dots']])
  })

  it('shows a toast with the same title and another subtitle, and still dedupes an identical one', async () => {
    const { useToast } = await import('./useToast')
    const { setToast } = useToast()

    setToast({ message: 'Widget was removed', subtitle: 'Alpha no longer offers a size that fits here' })
    setToast({ message: 'Widget was removed', subtitle: 'Alpha no longer offers a size that fits here' })
    await flush()
    setToast({ message: 'Widget was removed', subtitle: 'Beta no longer offers a size that fits here' })
    await flush()

    expect(state.creates.map(({ options }) => options.message)).toEqual(['Alpha no longer offers a size that fits here', 'Beta no longer offers a size that fits here'])
  })

  it('sets the given attributes on the toast element', async () => {
    const { useToast } = await import('./useToast')
    const { setToast } = useToast()

    setToast({ message: 'Alice is an icon again', htmlAttributes: { 'data-hold-ui': '' } })
    await flush()

    expect(state.creates[0].options.htmlAttributes).toEqual({ 'data-hold-ui': '' })
  })

  it('keeps the toast at the top with only a message by default', async () => {
    const { useToast } = await import('./useToast')
    const { setToast } = useToast()

    setToast({ message: 'Copied' })
    await flush()

    expect(state.creates[0].options).toMatchObject({ message: 'Copied', position: 'top', cssClass: 'notification-alert-toast' })
    expect(state.creates[0].options.header).toBeUndefined()
    expect(state.creates[0].options.buttons).toBeUndefined()
  })
})

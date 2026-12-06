import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'
import { useMyAppsGesture } from './useMyAppsGesture'

const { impact } = vi.hoisted(() => ({ impact: vi.fn(() => Promise.resolve()) }))
vi.mock('@capacitor/haptics', () => ({ Haptics: { impact }, ImpactStyle: { Light: 'LIGHT' } }))

enableAutoUnmount(afterEach)

const onTap = vi.fn()
const onHold = vi.fn()
const onDrop = vi.fn()
const onEdge = vi.fn()
const onResize = vi.fn()

const Grid = defineComponent({
  setup() {
    const grid = ref<HTMLElement>()
    return { grid, ...useMyAppsGesture(grid, { onTap, onHold, onDrop, onEdge, onResize }) }
  },
  template: `
    <div>
      <div ref="grid">
        <div data-tile="a"><button data-testid="a">A</button><button data-hold-ui data-testid="a-more">More</button><span data-hold-ui data-handle="br" data-testid="a-br" /></div>
        <div data-tile="b"><button data-testid="b">B</button></div>
        <div data-tile="add" data-no-hold><button data-testid="add">Add</button></div>
        <div data-testid="gap">gap</div>
      </div>
      <button data-testid="outside">Pay</button>
      <div data-hold-ui><button data-testid="card-action">Share</button></div>
    </div>`,
})

function render() {
  const wrapper = mount(Grid, { attachTo: document.body })
  const el = (testid: string) => wrapper.get(`[data-testid="${testid}"]`).element
  return { wrapper, el, heldId: () => wrapper.vm.heldId, drag: () => wrapper.vm.drag, resize: () => wrapper.vm.resize }
}

function pointer(target: Element, type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel', x = 100, y = 100) {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }))
}

function click(target: Element, detail = 1) {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail })
  target.dispatchEvent(event)
  return event
}

function tap(target: Element) {
  pointer(target, 'pointerdown')
  pointer(target, 'pointerup')
  return click(target)
}

function press(target: Element) {
  pointer(target, 'pointerdown')
  vi.advanceTimersByTime(420)
}

beforeEach(() => {
  vi.useFakeTimers()
  onTap.mockClear()
  onHold.mockClear()
  onDrop.mockClear()
  onEdge.mockClear()
  onResize.mockClear()
  impact.mockClear()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('useMyAppsGesture', () => {
  it('fires hold after 420 ms without movement', () => {
    const { el, heldId } = render()
    pointer(el('a'), 'pointerdown')
    vi.advanceTimersByTime(419)
    pointer(el('a'), 'pointermove', 103, 104)
    expect(onHold).not.toHaveBeenCalled()
    expect(heldId()).toBeUndefined()
    vi.advanceTimersByTime(1)
    expect(onHold).toHaveBeenCalledExactlyOnceWith('a')
    expect(heldId()).toBe('a')
    expect(impact).toHaveBeenCalledExactlyOnceWith({ style: 'LIGHT' })
  })

  it('cancels the hold when the finger moves 8 px first', () => {
    const { el, heldId } = render()
    pointer(el('a'), 'pointerdown')
    pointer(el('a'), 'pointermove', 107, 100)
    pointer(el('a'), 'pointermove', 100, 108)
    vi.advanceTimersByTime(1000)
    pointer(el('a'), 'pointerup', 100, 108)
    const after = click(el('a'))
    expect(onHold).not.toHaveBeenCalled()
    expect(heldId()).toBeUndefined()
    expect(onTap).not.toHaveBeenCalled()
    expect(after.defaultPrevented).toBe(true)
  })

  it('a release after a hold is not a tap', () => {
    const { el, heldId } = render()
    press(el('a'))
    pointer(el('a'), 'pointerup')
    const release = click(el('a'))
    expect(release.defaultPrevented).toBe(true)
    expect(onTap).not.toHaveBeenCalled()
    expect(heldId()).toBe('a')
  })

  it('taps a tile, and the Add tile, with a plain press', () => {
    const { el } = render()
    expect(tap(el('b')).defaultPrevented).toBe(false)
    expect(tap(el('add')).defaultPrevented).toBe(false)
    expect(onTap.mock.calls).toEqual([['b'], ['add']])
  })

  it('never holds the Add tile', () => {
    const { el, heldId } = render()
    press(el('add'))
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    el('add').dispatchEvent(menu)
    expect(menu.defaultPrevented).toBe(true)
    expect(onHold).not.toHaveBeenCalled()
    expect(impact).not.toHaveBeenCalled()
    expect(heldId()).toBeUndefined()
  })

  it('opens on the context menu event, as TalkBack sends it, and only once during the same long press', () => {
    const { el, heldId } = render()
    const first = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    el('b').dispatchEvent(first)
    expect(first.defaultPrevented).toBe(true)
    expect(heldId()).toBe('b')
    press(el('a'))
    el('a').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    pointer(el('a'), 'pointerup')
    click(el('a'))
    pointer(el('b'), 'pointerdown')
    el('b').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    vi.advanceTimersByTime(420)
    expect(onHold.mock.calls).toEqual([['b'], ['a'], ['b']])
    expect(impact).toHaveBeenCalledTimes(3)
  })

  it('opens nothing from a long press\'s context menu once the finger has moved away', () => {
    const { el, heldId } = render()
    pointer(el('a'), 'pointerdown')
    pointer(el('a'), 'pointermove', 110, 100)
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    el('a').dispatchEvent(menu)
    expect(menu.defaultPrevented).toBe(true)
    expect(heldId()).toBeUndefined()
    expect(onHold).not.toHaveBeenCalled()
    pointer(el('a'), 'pointerup')
    pointer(el('b'), 'pointerdown')
    el('b').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    expect(heldId()).toBe('b')
  })

  it('opens on a context menu that comes after a swipe has ended, as TalkBack or the Menu key sends it', () => {
    const { el, heldId } = render()
    pointer(el('a'), 'pointerdown')
    pointer(el('a'), 'pointermove', 110, 100)
    pointer(el('a'), 'pointerup', 110, 100)
    el('a').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    expect(heldId()).toBe('a')
  })

  it('lets a second finger change nothing', () => {
    const { el, heldId } = render()
    const second = (target: Element, type = 'pointerdown') => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 100, clientY: 100 })
      Object.defineProperty(event, 'isPrimary', { value: false })
      target.dispatchEvent(event)
    }
    press(el('a'))
    second(el('b'))
    expect(heldId()).toBe('a')
    pointer(el('a'), 'pointerup')
    expect(click(el('a')).defaultPrevented).toBe(true)
    expect(heldId()).toBe('a')

    pointer(el('b'), 'pointerdown')
    pointer(el('b'), 'pointermove', 110, 100)
    second(el('b'))
    second(el('b'), 'pointerup')
    el('b').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    expect(heldId()).toBeUndefined()
  })

  it('keeps it held when the finger lifts, and lets go when the held tile is tapped', () => {
    const { el, heldId } = render()
    press(el('a'))
    pointer(el('a'), 'pointerup')
    click(el('a'))
    expect(heldId()).toBe('a')
    expect(tap(el('a')).defaultPrevented).toBe(true)
    expect(heldId()).toBeUndefined()
    expect(onTap).not.toHaveBeenCalled()
  })

  it('lets go on a press anywhere else, and that tap does nothing else', () => {
    const { el, heldId } = render()
    press(el('a'))
    pointer(el('a'), 'pointerup')
    click(el('a'))
    expect(tap(el('b')).defaultPrevented).toBe(true)
    expect(heldId()).toBeUndefined()
    expect(onTap).not.toHaveBeenCalled()
    expect(tap(el('b')).defaultPrevented).toBe(false)
    expect(onTap).toHaveBeenCalledExactlyOnceWith('b')

    press(el('a'))
    pointer(el('a'), 'pointerup')
    click(el('a'))
    expect(tap(el('outside')).defaultPrevented).toBe(true)
    expect(heldId()).toBeUndefined()
  })

  it('stays held for a press on the card or a More actions button', () => {
    const { el, heldId } = render()
    press(el('a'))
    pointer(el('a'), 'pointerup')
    click(el('a'))
    expect(tap(el('card-action')).defaultPrevented).toBe(false)
    expect(tap(el('a-more')).defaultPrevented).toBe(false)
    expect(heldId()).toBe('a')
    expect(onTap).not.toHaveBeenCalled()
  })

  it('opens a tile on a keyboard or assistive click right after a hold', () => {
    const { el, heldId } = render()
    press(el('a'))
    pointer(el('a'), 'pointerup')
    const keyboard = click(el('a'), 0)
    expect(keyboard.defaultPrevented).toBe(false)
    expect(onTap).toHaveBeenCalledExactlyOnceWith('a')
    expect(heldId()).toBeUndefined()
  })

  it('starts a drag when the finger moves on after the hold, and drops it as it was last shown', () => {
    const { el, heldId, drag } = render()
    press(el('a'))
    pointer(el('a'), 'pointermove', 104, 100)
    expect(heldId()).toBe('a')
    expect(drag()).toBeUndefined()
    pointer(el('a'), 'pointermove', 140, 90)
    expect(heldId()).toBeUndefined()
    expect(drag()).toEqual({ id: 'a', from: { left: 0, top: 0, width: 0, height: 0 }, dx: 40, dy: -10, overRemove: false })
    expect(impact).toHaveBeenCalledTimes(2)
    pointer(el('b'), 'pointerup', 150, 95)
    expect(onDrop).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'a', dx: 40, dy: -10 }))
    expect(drag()).toBeUndefined()
    expect(click(el('b')).defaultPrevented).toBe(true)
    expect(onTap).not.toHaveBeenCalled()
  })

  it('drags a held tile at once when it is pressed again and moved', () => {
    const { el, drag } = render()
    press(el('a'))
    pointer(el('a'), 'pointerup')
    click(el('a'))
    pointer(el('a'), 'pointerdown')
    pointer(el('a'), 'pointermove', 120, 100)
    expect(drag()?.id).toBe('a')
    expect(onHold).toHaveBeenCalledOnce()
  })

  it('holds a held tile again when it is pressed and held again, and that press still drags it', () => {
    const { el, heldId, drag } = render()
    press(el('a'))
    pointer(el('a'), 'pointerup')
    click(el('a'))
    press(el('a'))
    el('a').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    expect(onHold.mock.calls).toEqual([['a'], ['a']])
    expect(impact).toHaveBeenCalledTimes(2)
    expect(heldId()).toBe('a')
    pointer(el('a'), 'pointermove', 120, 100)
    expect(drag()?.id).toBe('a')
    expect(heldId()).toBeUndefined()
  })

  it('marks the band above the grid as Remove', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(12, 80, 336, 630))
    const { el, drag } = render()
    press(el('a'))
    pointer(el('a'), 'pointermove', 100, 76)
    expect(drag()?.overRemove).toBe(false)
    pointer(el('a'), 'pointermove', 100, 75)
    expect(drag()?.overRemove).toBe(true)
    expect(drag()?.from).toEqual({ left: 12, top: 80, width: 336, height: 630 })
  })

  it('turns at a screen edge after 550 ms, then every 900 ms, until the finger leaves it', () => {
    const width = window.innerWidth
    Object.assign(window, { innerWidth: 390 })
    try {
      const { el } = render()
      press(el('a'))
      pointer(el('a'), 'pointermove', 366, 100)
      vi.advanceTimersByTime(2000)
      expect(onEdge).not.toHaveBeenCalled()
      pointer(el('a'), 'pointermove', 380, 100)
      vi.advanceTimersByTime(549)
      expect(onEdge).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(onEdge).toHaveBeenCalledExactlyOnceWith(1)
      vi.advanceTimersByTime(900)
      expect(onEdge).toHaveBeenCalledTimes(2)
      pointer(el('a'), 'pointermove', 200, 100)
      vi.advanceTimersByTime(5000)
      expect(onEdge).toHaveBeenCalledTimes(2)
      pointer(el('a'), 'pointermove', 23, 100)
      vi.advanceTimersByTime(550)
      expect(onEdge).toHaveBeenLastCalledWith(-1)
      pointer(el('a'), 'pointerup', 23, 100)
      expect(vi.getTimerCount()).toBe(0)
    }
    finally {
      Object.assign(window, { innerWidth: width })
    }
  })

  it('ends a drag as cancelled on pointercancel, a second finger, losing focus, leaving the window, Escape or unmount, with no timer left', () => {
    const width = window.innerWidth
    Object.assign(window, { innerWidth: 390 })
    const unmount = (_: Element, wrapper: ReturnType<typeof render>['wrapper']) => wrapper.unmount()
    const enders: Array<(target: Element, wrapper: ReturnType<typeof render>['wrapper']) => void> = [
      target => pointer(target, 'pointercancel', 380, 100),
      (target) => {
        const second = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })
        Object.defineProperty(second, 'isPrimary', { value: false })
        target.dispatchEvent(second)
      },
      () => window.dispatchEvent(new Event('blur')),
      () => document.documentElement.dispatchEvent(new MouseEvent('pointerleave', { clientX: 380, clientY: 100 })),
      () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
      unmount,
    ]
    try {
      for (const end of enders) {
        const { wrapper, el, drag, heldId } = render()
        press(el('a'))
        pointer(el('a'), 'pointermove', 380, 100)
        expect(drag()?.id).toBe('a')
        end(el('a'), wrapper)
        expect(vi.getTimerCount()).toBe(0)
        vi.advanceTimersByTime(2000)
        expect(onEdge).not.toHaveBeenCalled()
        if (end !== unmount) {
          expect(drag()).toBeUndefined()
          expect(heldId()).toBeUndefined()
          pointer(el('a'), 'pointermove', 300, 100)
          expect(drag()).toBeUndefined()
          pointer(el('a'), 'pointerup', 300, 100)
          expect(click(el('a')).defaultPrevented).toBe(true)
          wrapper.unmount()
        }
        expect(onDrop).not.toHaveBeenCalled()
        expect(onTap).not.toHaveBeenCalled()
      }
    }
    finally {
      Object.assign(window, { innerWidth: width })
    }
  })

  it('ends a held press on a second finger, losing focus or leaving the window, and keeps the tile held', () => {
    const second = (target: Element) => {
      const event = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })
      Object.defineProperty(event, 'isPrimary', { value: false })
      target.dispatchEvent(event)
    }
    const enders = [
      second,
      () => window.dispatchEvent(new Event('blur')),
      () => document.documentElement.dispatchEvent(new MouseEvent('pointerleave', { clientX: 100, clientY: 100 })),
    ]
    for (const end of enders) {
      const { wrapper, el, heldId, drag } = render()
      press(el('a'))
      end(el('b'))
      pointer(el('a'), 'pointermove', 140, 100)
      expect(drag()).toBeUndefined()
      expect(heldId()).toBe('a')
      pointer(el('a'), 'pointerup', 140, 100)
      wrapper.unmount()
    }

    const { el, heldId } = render()
    pointer(el('a'), 'pointerdown')
    second(el('b'))
    vi.advanceTimersByTime(1000)
    expect(heldId()).toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
    expect(onDrop).not.toHaveBeenCalled()
  })

  it('opens nothing from a context menu during a drag', () => {
    const { el, heldId } = render()
    press(el('a'))
    pointer(el('a'), 'pointermove', 140, 100)
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    el('a').dispatchEvent(menu)
    expect(menu.defaultPrevented).toBe(true)
    expect(heldId()).toBeUndefined()
    expect(onHold).toHaveBeenCalledOnce()
  })

  it('treats a cancelled pointer as a release: before the hold nothing happens, after it the tile stays held', () => {
    const { el, heldId } = render()
    pointer(el('a'), 'pointerdown')
    pointer(el('a'), 'pointercancel')
    vi.advanceTimersByTime(1000)
    expect(onHold).not.toHaveBeenCalled()
    press(el('a'))
    pointer(el('a'), 'pointercancel')
    expect(heldId()).toBe('a')
  })

  it('lets go on Escape, and from release()', () => {
    const { wrapper, el, heldId } = render()
    press(el('a'))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(heldId()).toBeUndefined()
    wrapper.vm.hold('b')
    expect(heldId()).toBe('b')
    expect(onHold).toHaveBeenLastCalledWith('b')
    wrapper.vm.release()
    expect(heldId()).toBeUndefined()
  })

  it('starts no drag once the tile was let go while the finger is still down', () => {
    const letGos = [
      (wrapper: ReturnType<typeof render>['wrapper']) => wrapper.vm.release(),
      () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
    ]
    for (const letGo of letGos) {
      const { wrapper, el, heldId, drag } = render()
      press(el('a'))
      letGo(wrapper)
      pointer(el('a'), 'pointermove', 140, 100)
      expect(drag()).toBeUndefined()
      expect(heldId()).toBeUndefined()
      pointer(el('a'), 'pointerup', 140, 100)
      wrapper.unmount()
    }
    expect(impact).toHaveBeenCalledTimes(2)
    expect(onDrop).not.toHaveBeenCalled()

    const { wrapper, el, heldId, drag } = render()
    press(el('a'))
    pointer(el('a'), 'pointerup')
    click(el('a'))
    pointer(el('a'), 'pointerdown')
    wrapper.vm.release()
    vi.advanceTimersByTime(1000)
    pointer(el('a'), 'pointermove', 140, 100)
    expect(heldId()).toBeUndefined()
    expect(drag()).toBeUndefined()
    expect(onHold).toHaveBeenCalledTimes(3)
  })

  it('resizes the held tile from a handle by how far the finger has moved since the press, and hands over the last move when the finger lifts', () => {
    const { el, heldId, drag, resize } = render()
    press(el('a'))
    pointer(el('a'), 'pointerup')
    impact.mockClear()

    pointer(el('a-br'), 'pointerdown', 180, 500)
    expect(resize()).toEqual({ id: 'a', handle: 'br', dx: 0, dy: 0 })
    pointer(el('a-br'), 'pointermove', 264, 395)
    expect(resize()).toEqual({ id: 'a', handle: 'br', dx: 84, dy: -105 })
    vi.advanceTimersByTime(1000)
    expect(heldId()).toBe('a')
    expect(drag()).toBeUndefined()
    expect(onHold).toHaveBeenCalledOnce()

    pointer(el('a-br'), 'pointerup', 300, 300)
    expect(onResize).toHaveBeenCalledExactlyOnceWith({ id: 'a', handle: 'br', dx: 84, dy: -105 })
    expect(resize()).toBeUndefined()
    expect(heldId()).toBe('a')
    expect(click(el('a-br')).defaultPrevented).toBe(true)
    expect(onTap).not.toHaveBeenCalled()
    expect(impact).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('ends a resize with no onResize on pointercancel, a second finger, losing focus or leaving the window, keeping the tile held, and on Escape or release, letting it go', () => {
    const second = (target: Element) => {
      const event = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })
      Object.defineProperty(event, 'isPrimary', { value: false })
      target.dispatchEvent(event)
    }
    const enders: Array<[(target: Element, wrapper: ReturnType<typeof render>['wrapper']) => void, boolean]> = [
      [target => pointer(target, 'pointercancel', 200, 200), true],
      [second, true],
      [() => window.dispatchEvent(new Event('blur')), true],
      [() => document.documentElement.dispatchEvent(new MouseEvent('pointerleave', { clientX: 200, clientY: 200 })), true],
      [() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })), false],
      [(_, wrapper) => wrapper.vm.release(), false],
    ]
    for (const [end, keepsHeld] of enders) {
      const { wrapper, el, heldId, resize } = render()
      press(el('a'))
      pointer(el('a'), 'pointerup')
      pointer(el('a-br'), 'pointerdown', 100, 100)
      pointer(el('a-br'), 'pointermove', 200, 200)
      expect(resize()?.id).toBe('a')
      end(el('a-br'), wrapper)
      expect(resize()).toBeUndefined()
      expect(heldId()).toBe(keepsHeld ? 'a' : undefined)
      pointer(el('a-br'), 'pointermove', 250, 250)
      expect(resize()).toBeUndefined()
      pointer(el('a-br'), 'pointerup', 250, 250)
      wrapper.unmount()
    }
    expect(onResize).not.toHaveBeenCalled()
    expect(onDrop).not.toHaveBeenCalled()
  })

  it('starts no resize from a handle while its tile is not held', () => {
    const { el, heldId, drag, resize } = render()
    pointer(el('a-br'), 'pointerdown', 100, 100)
    vi.advanceTimersByTime(1000)
    pointer(el('a-br'), 'pointermove', 200, 200)
    pointer(el('a-br'), 'pointerup', 200, 200)
    click(el('a-br'))
    expect(resize()).toBeUndefined()
    expect(drag()).toBeUndefined()
    expect(heldId()).toBeUndefined()
    expect(onResize).not.toHaveBeenCalled()
    expect(onTap).not.toHaveBeenCalled()
  })

  it('stops the context menu, and dragging images, anywhere on the grid', () => {
    const { el } = render()
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    el('gap').dispatchEvent(menu)
    const drag = new Event('dragstart', { bubbles: true, cancelable: true })
    el('a').dispatchEvent(drag)
    expect(menu.defaultPrevented).toBe(true)
    expect(drag.defaultPrevented).toBe(true)
    expect(onHold).not.toHaveBeenCalled()
  })
})

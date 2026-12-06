import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'
import { useMyAppsGesture } from './useMyAppsGesture'

const { impact } = vi.hoisted(() => ({ impact: vi.fn(() => Promise.resolve()) }))
vi.mock('@capacitor/haptics', () => ({ Haptics: { impact }, ImpactStyle: { Light: 'LIGHT' } }))

enableAutoUnmount(afterEach)

const onTap = vi.fn()
const onHold = vi.fn()

const Grid = defineComponent({
  setup() {
    const grid = ref<HTMLElement>()
    return { grid, ...useMyAppsGesture(grid, { onTap, onHold }) }
  },
  template: `
    <div>
      <div ref="grid">
        <div data-tile="a"><button data-testid="a">A</button><button data-hold-ui data-testid="a-more">More</button></div>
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
  return { wrapper, el, heldId: () => wrapper.vm.heldId }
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
  impact.mockClear()
})

afterEach(() => {
  vi.useRealTimers()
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
    press(el('b'))
    el('b').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    expect(onHold).toHaveBeenCalledExactlyOnceWith('b')
    expect(impact).toHaveBeenCalledOnce()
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

  it('lets go when the finger moves on after the hold, as a page swipe does', () => {
    const { el, heldId } = render()
    press(el('a'))
    pointer(el('a'), 'pointermove', 104, 100)
    expect(heldId()).toBe('a')
    pointer(el('a'), 'pointermove', 140, 100)
    expect(heldId()).toBeUndefined()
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

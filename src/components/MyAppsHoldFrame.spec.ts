import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import MyAppsHoldFrame from './MyAppsHoldFrame.vue'

const size = vi.hoisted(() => ({ width: 0, height: 0 }))

vi.mock('@vueuse/core', async (importOriginal) => {
  const { ref } = await import('vue')
  return { ...await importOriginal<object>(), useElementSize: () => ({ width: ref(size.width), height: ref(size.height) }) }
})

enableAutoUnmount(afterEach)

const CORNERS = ['#166FD0', '#265DD7', '#166FD0', '#0582CA']

interface Props { icon: boolean, handles: boolean, label?: string, screenGap?: { left: number, right: number } }

function markPaths(props: Props) {
  return mount(MyAppsHoldFrame, { props }).findAll('path[stroke-linecap="round"]')
}

function marks(props: Props) {
  return markPaths(props).map(path => path.attributes('stroke'))
}

function markLengths(props: Props) {
  return markPaths(props).map(path => Number(path.attributes('stroke-dasharray')!.split(' ')[0]))
}

function cornerRadius(props: Props) {
  return Number(mount(MyAppsHoldFrame, { props }).get('path:not([stroke-linecap])').attributes('d')!.match(/A([\d.]+) /)![1])
}

function grips(props: Props) {
  return mount(MyAppsHoldFrame, { props }).findAll('[data-handle]').map(grip => ({ key: grip.attributes('data-handle'), holdUi: grip.attributes('data-hold-ui'), classes: grip.classes(), width: (grip.element as HTMLElement).style.width }))
}

describe('myAppsHoldFrame', () => {
  it('always draws the four corner brackets, and the edge bars only where the tile can be grabbed', () => {
    Object.assign(size, { width: 70, height: 70 })
    expect(marks({ icon: true, handles: false })).toEqual(CORNERS)
    expect(marks({ icon: true, handles: true })).toEqual(['#166FD0', '#1E66D3', '#265DD7', '#166FD0', '#0E7BCC', '#0582CA'])
    Object.assign(size, { width: 168, height: 210 })
    expect(marks({ icon: false, handles: false })).toEqual(CORNERS)
    expect(marks({ icon: false, handles: true })).toEqual(['#0E7BCC', '#166FD0', '#1E66D3', '#265DD7', '#1E66D3', '#166FD0', '#0E7BCC', '#0582CA'])
  })

  it('follows an icon\'s rounded square 5 px out, and a card\'s corners 5 px out', () => {
    const halfLine = 0.75
    Object.assign(size, { width: 70, height: 70 })
    expect(cornerRadius({ icon: true, handles: false })).toBeCloseTo(0.24 * 60 + 5 - halfLine)
    Object.assign(size, { width: 168, height: 210 })
    expect(cornerRadius({ icon: false, handles: false })).toBeCloseTo(20 + 5 - halfLine)
  })

  it('draws corner marks over most of the corner\'s arc, and shorter edge bars', () => {
    Object.assign(size, { width: 70, height: 70 })
    expect(markLengths({ icon: true, handles: true })).toEqual([24, 18, 24, 24, 18, 24])
    Object.assign(size, { width: 168, height: 210 })
    expect(markLengths({ icon: false, handles: true })).toEqual([24, 34, 24, 34, 24, 34, 24, 34])
    expect(markLengths({ icon: false, handles: false })).toEqual([34, 34, 34, 34])
  })

  it('gives each handle a 40 px touch area marked as hold UI, only where the tile can be resized', () => {
    Object.assign(size, { width: 70, height: 70 })
    expect(grips({ icon: true, handles: false })).toEqual([])
    const icon = grips({ icon: true, handles: true })
    expect(icon.map(grip => grip.key)).toEqual(['tl', 'tr', 'bl', 'br', 'r', 'l'])
    Object.assign(size, { width: 168, height: 210 })
    expect(grips({ icon: false, handles: false })).toEqual([])
    const card = grips({ icon: false, handles: true })
    expect(card.map(grip => grip.key)).toEqual(['tl', 'tr', 'bl', 'br', 't', 'r', 'b', 'l'])
    for (const grip of [...icon, ...card]) {
      expect(grip.holdUi).toBe('')
      expect(grip.classes).toEqual(expect.arrayContaining(['pointer-events-auto', 'touch-none', 'w-10']))
    }
    expect(icon.map(grip => grip.classes.includes('h-7'))).toEqual([false, false, false, false, true, true])
    expect(card.every(grip => grip.classes.includes('h-10'))).toBe(true)
    expect([...icon, ...card].map(grip => grip.width)).toEqual(['40px', '40px', '40px', '40px', '40px', '40px', '40px', '40px', '40px', '40px', '', '40px', '', '40px'])
  })

  it('reaches further in on the side next to a screen edge, past the system back gesture, and keeps the middle of an icon free', () => {
    const widths = (props: Props) => Object.fromEntries(grips(props).map(grip => [grip.key, grip.width]))
    Object.assign(size, { width: 194, height: 210 })
    expect(widths({ icon: false, handles: true, screenGap: { left: 17, right: 201 } })).toEqual({ tl: '64px', tr: '40px', bl: '64px', br: '40px', t: '', r: '40px', b: '', l: '64px' })
    expect(widths({ icon: false, handles: true, screenGap: { left: 201, right: 17 } })).toEqual({ tl: '40px', tr: '64px', bl: '40px', br: '64px', t: '', r: '64px', b: '', l: '40px' })
    Object.assign(size, { width: 70, height: 70 })
    expect(widths({ icon: true, handles: true, screenGap: { left: 17, right: 307 } })).toEqual({ tl: '47px', tr: '40px', bl: '47px', br: '40px', r: '40px', l: '47px' })
  })

  it('shows the shape while a handle is dragged, with a darker dashed line, no edge bars and no touch areas', async () => {
    Object.assign(size, { width: 168, height: 210 })
    const wrapper = mount(MyAppsHoldFrame, { props: { icon: false, handles: false, label: '2 × 2' } })
    const outline = () => wrapper.get('path:not([stroke-linecap])')
    expect(wrapper.text()).toBe('2 × 2')
    expect(wrapper.findAll('[data-handle]')).toHaveLength(0)
    expect(wrapper.findAll('path[stroke-linecap="round"]').map(path => path.attributes('stroke'))).toEqual(CORNERS)
    expect(outline().attributes()).toMatchObject({ 'stroke': 'rgb(5 130 202 / 0.75)', 'fill': 'rgb(5 130 202 / 0.05)', 'stroke-dasharray': '5 4' })
    await wrapper.setProps({ label: '2 × 2 · Page full' })
    expect(wrapper.text()).toBe('2 × 2 · Page full')
    expect(outline().attributes('stroke-dasharray')).toBe('5 4')

    expect(marks({ icon: false, handles: true, label: '4 × 2' })).toEqual(CORNERS)
    expect(grips({ icon: false, handles: true, label: '4 × 2' })).toEqual([])
    const resting = mount(MyAppsHoldFrame, { props: { icon: false, handles: true } })
    expect(resting.text()).toBe('')
    expect(resting.get('path:not([stroke-linecap])').attributes()).toMatchObject({ stroke: 'rgb(5 130 202 / 0.45)' })
    expect(resting.get('path:not([stroke-linecap])').attributes('fill')).toBeUndefined()
    expect(resting.get('path:not([stroke-linecap])').attributes('stroke-dasharray')).toBeUndefined()
  })
})

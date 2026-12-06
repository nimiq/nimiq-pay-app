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

function marks(props: { round: boolean, handles: boolean }) {
  return mount(MyAppsHoldFrame, { props }).findAll('path[stroke-linecap="round"]').map(path => path.attributes('stroke'))
}

describe('myAppsHoldFrame', () => {
  it('always draws the four corner brackets, and the edge bars only where the tile can be grabbed', () => {
    Object.assign(size, { width: 70, height: 70 })
    expect(marks({ round: true, handles: false })).toEqual(CORNERS)
    expect(marks({ round: true, handles: true })).toEqual(['#166FD0', '#1E66D3', '#265DD7', '#166FD0', '#0E7BCC', '#0582CA'])
    Object.assign(size, { width: 168, height: 210 })
    expect(marks({ round: false, handles: false })).toEqual(CORNERS)
    expect(marks({ round: false, handles: true })).toEqual(['#0E7BCC', '#166FD0', '#1E66D3', '#265DD7', '#1E66D3', '#166FD0', '#0E7BCC', '#0582CA'])
  })
})

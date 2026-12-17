import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { MINI_APP_FALLBACK_ICON } from '@/lib/mini-app-icons'
import MyAppsAppTile from './MyAppsAppTile.vue'

enableAutoUnmount(afterEach)

describe('myAppsAppTile', () => {
  it('shows a new icon without the world icon\'s plate once its image had fallen back to it', async () => {
    const wrapper = mount(MyAppsAppTile, { props: { name: 'Alice', icon: 'https://x.example/favicon.ico', appUrl: 'https://x.example/' } })
    await wrapper.get('img').trigger('error')
    await wrapper.get('img').trigger('error')
    expect(wrapper.get('img').attributes()).toMatchObject({ 'src': MINI_APP_FALLBACK_ICON, 'data-icon-fallback': 'world' })

    await wrapper.setProps({ icon: 'https://x.example/icon-512.png' })
    expect(wrapper.get('img').attributes('src')).toBe('https://x.example/icon-512.png')
    expect(wrapper.get('img').attributes('data-icon-fallback')).toBeUndefined()
  })
})

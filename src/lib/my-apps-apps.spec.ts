import { describe, expect, it, vi } from 'vitest'
import { appUrlFor } from './my-apps-apps'

const miniApps = vi.hoisted(() => ({
  popularDApps: [
    { name: 'NimShop', url: 'https://apps.example/nimshop' },
    { name: 'Apps', url: 'https://apps.example/' },
    { name: 'Swap', url: 'https://swap.example' },
  ],
}))
vi.mock('@/stores/mini-apps', () => ({ useMiniApps: () => miniApps }))

describe('appUrlFor', () => {
  it('matches a deeper path of a catalog app', () => {
    expect(appUrlFor('https://apps.example/nimshop/cards/12?ref=widget#top')).toBe('https://apps.example/nimshop')
    expect(appUrlFor('https://apps.example/nimshop')).toBe('https://apps.example/nimshop')
    expect(appUrlFor('https://apps.example/nimshopper/')).toBe('https://apps.example/')
    expect(appUrlFor('https://swap.example/?swap=abc')).toBe('https://swap.example')
  })

  it('matches a deeper path of a kept app outside the catalog', () => {
    const kept = ['https://name.github.io/my-app']
    expect(appUrlFor('https://name.github.io/my-app/orders/12?tab=1', kept)).toBe('https://name.github.io/my-app')
    expect(appUrlFor('https://name.github.io/my-app/orders/12?tab=1')).toBe('https://name.github.io/my-app/orders/12')
    expect(appUrlFor('https://name.github.io/other/', kept)).toBe('https://name.github.io/other/')
    expect(appUrlFor('http://name.github.io/my-app/orders', kept)).toBe('http://name.github.io/my-app/orders')
  })

  it('lets a kept app win over a catalog entry for the same folder, with or without its slash', () => {
    expect(appUrlFor('https://apps.example/nimshop/cards', ['https://apps.example/nimshop/'])).toBe('https://apps.example/nimshop/')
    expect(appUrlFor('https://swap.example/pay?x=1', ['https://swap.example/'])).toBe('https://swap.example/')
    expect(appUrlFor('https://apps.example/nimshop/cards', ['https://apps.example/'])).toBe('https://apps.example/nimshop')
  })

  it('keeps a bare origin\'s slash', () => {
    expect(appUrlFor('https://site.example/?ref=1#top')).toBe('https://site.example/')
    expect(appUrlFor('https://site.example')).toBe('https://site.example/')
    expect(appUrlFor('https://site.example/app/')).toBe('https://site.example/app/')
    for (const url of ['https://site.example', 'https://site.example/app/?x', 'https://apps.example/nimshop/a', 'https://swap.example/b'])
      expect(appUrlFor(appUrlFor(url))).toBe(appUrlFor(url))
  })
})

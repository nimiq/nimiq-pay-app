import { beforeEach, expect, it, vi } from 'vitest'
import { unregisterPushToken } from './walkie-talkie'

const nativeFetch = vi.hoisted(() => {
  vi.stubGlobal('__WALKIE_TALKIE_URL__', 'https://support.test')
  vi.stubGlobal('__WALKIE_TALKIE_API_KEY__', 'test-key')
  return vi.fn()
})

vi.mock('./nativeFetch', () => ({ nativeFetch }))

beforeEach(() => {
  nativeFetch.mockReset().mockResolvedValue(new Response('{}'))
})

it('sends the push token to unregister in the query string, without a body', async () => {
  await unregisterPushToken('NQ29 user', 'abc:d+e/f&g')

  const [url, options] = nativeFetch.mock.calls[0]!
  const { pathname, searchParams } = new URL(url)
  expect(pathname).toBe('/user/NQ29%20user/push-token')
  expect(searchParams.get('token')).toBe('abc:d+e/f&g')
  expect(options.method).toBe('DELETE')
  expect(options.body).toBeUndefined()
})

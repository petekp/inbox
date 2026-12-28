import { afterAll, beforeAll, expect, mock, test } from 'bun:test'
import type { answer as appAnswer } from '../app'
import type { Storage, Store } from '../app.contract'
import { makeCode } from '../bridge/access-codes'
import { DEVICE_KEY_NAME } from '../device-key'
import * as clientRules from '../tools/client-rules'
import { startFixture } from './fixture-server'

let fixture: Awaited<ReturnType<typeof startFixture>>
let address: ReturnType<typeof Bun.serve>
let answer: typeof appAnswer
const previousBase = process.env.API_BASE_URL
let grants = ''
let instead: (() => Response) | null = null
beforeAll(async () => {
  fixture = await startFixture()
  address = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: request => {
      if (instead !== null) return instead()
      const headers = new Headers(request.headers)
      headers.set('host', new URL(fixture.origin).host)
      return fetch(fixture.origin + new URL(request.url).pathname, {
        method: request.method,
        headers,
        body: request.body,
      })
    },
  })
  mock.module('@exact/clipboard', () => ({ writeText: async () => undefined }))
  mock.module('../client-shared.js', () => clientRules)
  process.env.API_BASE_URL = address.url.origin
  const app = await import('../app')
  answer = app.answer
  grants = app.grants
})
afterAll(async () => {
  if (previousBase === undefined) delete process.env.API_BASE_URL
  else process.env.API_BASE_URL = previousBase
  await Promise.all([fixture.stop(), address.stop(true)])
})

const storage = { fs: { readFile: () => Promise.reject(new Error('missing')), atomicWriteFile: async () => undefined } }
const appWith = (saved: string | null) => {
  const kept = new Map(saved === null ? [] : [[DEVICE_KEY_NAME, saved]])
  const store = {
    get: (name: string) => kept.get(name) ?? null,
    set: (name: string, value: string) => void kept.set(name, value),
  } as Store
  const native = undefined as never
  const files = storage as unknown as Storage
  return {
    kept: () => kept.get(DEVICE_KEY_NAME) ?? null,
    pair: (typed: string) => answer('pairDevice', [typed], store, files, native),
    sessions: () => answer('loadSessions', [''], store, files, native),
  }
}

test('the app is not paired until a code gives it a key, which it then sends', async () => {
  expect(grants.split('\n')).toContain(`secret.keep ${DEVICE_KEY_NAME}`)
  const app = appWith(null)
  await expect(app.sessions()).rejects.toMatchObject({ reason: 'not-paired' })
  const { code } = await makeCode('pair', fixture.root)
  const wrong = code === '00000000' ? '00000001' : '00000000'
  expect(await app.pair('1234')).toMatchObject({ ok: false, error: 'Enter the 8 digits of the code.' })
  expect(await app.pair(wrong)).toMatchObject({ ok: false, error: 'That code did not match. 4 tries left.' })
  expect(app.kept()).toBeNull()
  expect(await app.pair(`${code.slice(0, 4)} ${code.slice(4)}`)).toMatchObject({ ok: true, error: '' })
  expect(app.kept()).toStartWith(`${address.url.origin} `)
  expect(await app.sessions()).toMatchObject({ defaultId: fixture.session })
})

test('a key from another address is not sent, and pairing here replaces it', async () => {
  const key = fixture.cookie.split('=')[1]
  expect(await appWith(`${address.url.origin} ${key}`).sessions()).toMatchObject({ defaultId: fixture.session })
  for (const other of ['https://mac.tail0000.ts.net:8443', `${address.url.origin}0`, '']) {
    const app = appWith(`${other} ${key}`)
    await expect(app.sessions()).rejects.toMatchObject({ reason: 'not-paired' })
  }
  const app = appWith(`https://mac.tail0000.ts.net:8443 ${key}`)
  expect(await app.pair((await makeCode('pair', fixture.root)).code)).toMatchObject({ ok: true })
  expect(app.kept()).toStartWith(`${address.url.origin} `)
})

test('the app follows no redirect, and an answer without a key leaves the saved one', async () => {
  const received: string[] = []
  const elsewhere = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: request => {
      received.push(request.url)
      return Response.json({ key: 'a'.repeat(64) })
    },
  })
  const app = appWith(`${address.url.origin} ${fixture.cookie.split('=')[1]}`)
  await expect(app.sessions()).resolves.toMatchObject({ defaultId: fixture.session })
  const before = app.kept()
  instead = () => Response.redirect(elsewhere.url.href, 307)
  try {
    expect(await app.sessions()).toMatchObject({ error: expect.stringContaining('Showing the last loaded sessions.') })
    expect(await app.pair('12345678')).toMatchObject({ ok: false })
    expect([received, app.kept()]).toEqual([[], before])
    for (const answer of [{}, { key: 'short' }]) {
      instead = () => Response.json(answer)
      expect([answer, (await app.pair('12345678')) as object, app.kept()]).toEqual([
        answer,
        expect.objectContaining({ ok: false }),
        before,
      ])
    }
  } finally {
    instead = null
    await elsewhere.stop(true)
  }
})

import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chmod, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { join } from 'node:path'
import { finishOpening, isBrowserKey, OPENING_LIFETIME_MS, startOpening } from '../bridge/browser-keys'
import { VIEW_SCHEMA } from '../wire-schema'
import { openedBrowser, startFixture } from './fixture-server'

const PRIVATE = { origin: 'https://mac.tail0000.ts.net:8443', user: 'person@example.com' }
const PRIVATE_HOST = 'mac.tail0000.ts.net:8443'
const SERVE_HEADERS = {
  host: PRIVATE_HOST,
  'tailscale-user-login': PRIVATE.user,
  'x-forwarded-for': '100.64.0.7',
  'x-forwarded-host': PRIVATE_HOST,
  'x-forwarded-proto': 'https',
}
const PRESS = JSON.stringify({ session: 'a', key: 'b', operation: 'c'.repeat(32), text: '', shownSince: 0 })
const ROUTES: [string, { method?: string; body?: string }][] = [
  ['/', {}],
  ['/index.html', {}],
  ['/assets/runtime-origin.json', {}],
  ['/api/sessions', {}],
  ['/api/help', {}],
  [`/api/view?schema=${VIEW_SCHEMA}`, {}],
  ['/api/view', { method: 'POST', body: '{}' }],
  ['/api/press', { method: 'POST', body: PRESS }],
  ['/api/viewer', { method: 'POST', body: '{}' }],
  ['/api/local', { method: 'POST', body: '{}' }],
  ['/api/receipt?id=1', {}],
  ['/api/artifacts/' + '0'.repeat(64), {}],
]

let fixture: Awaited<ReturnType<typeof startFixture>>
beforeAll(async () => {
  fixture = await startFixture({ privateEntrance: PRIVATE })
})
afterAll(() => fixture.stop())

const localHost = () => new URL(fixture.origin).host

const send = (path: string, headers: Record<string, string>, init: { method?: string; body?: string } = {}) =>
  fetch(fixture.origin + path, {
    ...init,
    headers: { ...(init.body !== undefined && { 'content-type': 'application/json' }), ...headers },
    redirect: 'manual',
  })

function sendRaw(lines: string[]): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>()
  let answer = ''
  const socket = connect(Number(new URL(fixture.origin).port), '127.0.0.1', () =>
    socket.write([...lines, 'Connection: close', '', ''].join('\r\n')),
  )
  socket.on('data', data => (answer += data.toString()))
  socket.on('close', () => resolve(answer))
  socket.on('error', reject)
  return promise
}

test('every route refuses a request that brings no proof, a made-up key, or another device’s headers', async () => {
  const cookieName = fixture.cookie.split('=')[0]
  const callers: Record<string, string>[] = [
    {},
    { cookie: `${cookieName}=${'0'.repeat(64)}` },
    { cookie: `${cookieName}=` },
    { 'tailscale-user-login': PRIVATE.user },
    { ...SERVE_HEADERS, host: localHost() },
    { ...SERVE_HEADERS, host: localHost(), cookie: fixture.cookie },
    { host: PRIVATE_HOST },
    { host: PRIVATE_HOST, cookie: fixture.cookie },
    { ...SERVE_HEADERS, 'tailscale-user-login': 'other@example.com' },
  ]
  for (const [path, init] of ROUTES)
    for (const headers of callers) {
      const response = await send(path, headers, init)
      expect([path, headers, response.status]).toEqual([path, headers, 403])
      expect(Object.keys((await response.json()) as object)).toEqual(['error'])
    }
})

test('a request to any other host is refused, whatever proof it brings', async () => {
  const { port } = new URL(fixture.origin)
  const hosts = [
    'evil.example',
    `evil.example:${port}`,
    '127.0.0.1',
    'localhost',
    `127.0.0.1:${Number(port) + 1}`,
    `127.0.0.1.evil.example:${port}`,
    'mac.tail0000.ts.net',
    `${PRIVATE_HOST}.evil.example`,
  ]
  for (const host of hosts)
    for (const path of ['/', '/api/sessions'])
      expect([
        host,
        (await send(path, { host, cookie: fixture.cookie, 'tailscale-user-login': PRIVATE.user })).status,
      ]).toEqual([host, 403])

  const cookie = `Cookie: ${fixture.cookie}`
  const local = `Host: ${localHost()}`
  for (const lines of [
    ['GET /api/sessions HTTP/1.1', cookie],
    ['GET /api/sessions HTTP/1.1', 'Host:', cookie],
    ['GET /api/sessions HTTP/1.1', 'Host: evil.example', local, cookie],
    ['GET /api/sessions HTTP/1.1', local, 'Host: evil.example', cookie],
    [`GET http://${localHost()}/api/sessions HTTP/1.1`, 'Host: evil.example', cookie],
    ['GET /api/sessions HTTP/1.0', cookie],
  ])
    expect([lines, (await sendRaw(lines)).split(' ')[1]]).toEqual([lines, expect.stringMatching(/^4\d\d$/)])
})

test('a code for a browser is refused at every host but the local one', async () => {
  const body = String(new URLSearchParams({ code: await startOpening(fixture.root) }))
  const form = { 'content-type': 'application/x-www-form-urlencoded' }
  for (const headers of [{ host: 'evil.example' }, SERVE_HEADERS, { ...SERVE_HEADERS, host: localHost() }]) {
    const response = await send('/open', { ...form, ...headers }, { method: 'POST', body })
    expect(response.headers.get('set-cookie')).toBeNull()
  }
  expect((await send('/open', form, { method: 'POST', body })).status).toBe(200)
})

test('a request that a proxy forwarded to the local address is refused with the browser’s own key', async () => {
  for (const [name, value] of Object.entries(SERVE_HEADERS))
    if (name !== 'host')
      expect([name, (await fixture.fetch('/api/sessions', { headers: { [name]: value } })).status]).toEqual([name, 403])
})

test('a private address with no owner set lets nobody in', async () => {
  const ownerless = await startFixture({ privateEntrance: { ...PRIVATE, user: '' } })
  try {
    for (const login of ['', PRIVATE.user]) {
      const headers = { ...SERVE_HEADERS, 'tailscale-user-login': login }
      expect((await fetch(ownerless.origin + '/api/sessions', { headers })).status).toBe(403)
    }
  } finally {
    await ownerless.stop()
  }
})

test('a cookie of the same name from another port neither lets a browser in nor locks it out', async () => {
  const planted = `${fixture.cookie.split('=')[0]}=planted`
  const status = async (cookie: string) => (await send('/api/sessions', { cookie })).status
  expect(await status(`${planted}; ${planted}`)).toBe(403)
  expect(await status(`${planted}; ${fixture.cookie}`)).toBe(200)
  expect(await status(`${fixture.cookie}; ${planted}`)).toBe(200)
})

test('a page of another site or port is refused with the browser’s own key', async () => {
  for (const headers of [
    { origin: 'https://evil.example' },
    { origin: 'http://127.0.0.1:3000' },
    { origin: 'null' },
    { 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-site': 'same-site' },
  ] as Record<string, string>[]) {
    expect((await fixture.fetch('/api/press', { method: 'POST', body: PRESS, headers })).status).toBe(403)
    expect((await fixture.fetch('/', { headers: { ...headers, 'sec-fetch-dest': 'iframe' } })).status).toBe(403)
    expect((await send('/api/sessions', { ...SERVE_HEADERS, ...headers })).status).toBe(403)
  }
  for (const site of ['none', 'same-origin'])
    expect((await fixture.fetch('/api/sessions', { headers: { 'sec-fetch-site': site } })).status).toBe(200)
})

test('the owner is let in through the private origin, and their own clients’ origins stay allowed', async () => {
  for (const headers of [SERVE_HEADERS, { ...SERVE_HEADERS, origin: PRIVATE.origin, 'sec-fetch-site': 'same-origin' }])
    expect((await send('/api/sessions', headers)).status).toBe(200)
  const discovery = await send('/assets/runtime-origin.json', SERVE_HEADERS)
  expect(await discovery.json()).toEqual({ origin: PRIVATE.origin })
})

test('a browser that trades its code gets a private cookie, then the page, at either local host', async () => {
  const body = new URLSearchParams({ code: await startOpening(fixture.root) })
  const entered = await fetch(fixture.origin + '/open', { method: 'POST', body, headers: { origin: 'null' } })
  const [pair, ...attributes] = (entered.headers.get('set-cookie') ?? '').split('; ')
  if (!pair) throw new Error('no cookie')
  expect(entered.status).toBe(200)
  expect(attributes).toEqual(
    expect.arrayContaining(['HttpOnly', 'SameSite=Strict', 'Path=/', `Max-Age=${400 * 24 * 60 * 60}`]),
  )
  expect(await entered.text()).not.toContain(pair.split('=')[1])
  for (const host of [localHost(), localHost().replace('127.0.0.1', 'localhost')]) {
    const discovery = await send('/assets/runtime-origin.json', { host, cookie: `theme=dark; ${pair}` })
    expect(await discovery.json()).toEqual({ origin: `http://${host}` })
  }
  const again = await fetch(fixture.origin + '/open', { method: 'POST', body })
  expect([again.status, again.headers.get('set-cookie')]).toEqual([403, null])
  expect(await again.text()).toContain('bun run open')
})

test('a browser with no key sees the command to run, and an open page gets it as its error', async () => {
  const page = await send('/', { accept: 'text/html,*/*' })
  expect([page.status, page.headers.get('content-type')]).toEqual([403, 'text/html; charset=utf-8'])
  expect(page.headers.get('content-security-policy')).toContain("default-src 'none'")
  expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
  expect(await page.text()).toContain('bun run open')
  const refused = (await (await send('/api/sessions', {})).json()) as { error: string }
  expect(refused.error).toContain('bun run open')
})

test('a link from another port shows a page that says how to open Inbox, and lets nothing in', async () => {
  const link = { accept: 'text/html,*/*', 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'navigate' }
  for (const headers of [
    { ...link, cookie: fixture.cookie },
    { ...link, ...SERVE_HEADERS },
  ]) {
    const page = await send('/', headers)
    expect([page.status, page.headers.get('content-type')]).toEqual([403, 'text/html; charset=utf-8'])
    expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(await page.text()).toContain('Type its address in a new tab')
  }
  const elsewhere = await send('/', { ...link, host: 'evil.example' })
  expect([elsewhere.status, Object.keys((await elsewhere.json()) as object)]).toEqual([403, ['error']])
})

test('a removed key stops at once, and so does every key when the file is open to others', async () => {
  const file = join(fixture.root, 'browser-keys.json')
  const cookie = await openedBrowser(fixture.origin, fixture.root)
  const status = async () => (await send('/api/sessions', { cookie })).status
  const saved = await readFile(file, 'utf8')
  expect(await status()).toBe(200)
  await chmod(file, 0o644)
  expect(await status()).toBe(403)
  await chmod(file, 0o600)
  await writeFile(file, JSON.stringify((JSON.parse(saved) as unknown[]).slice(0, -1)))
  expect(await status()).toBe(403)
  await writeFile(file, saved)
  expect(await status()).toBe(200)
})

test('no key or code is saved or logged as it was given, and only the person can read the files', async () => {
  const code = await startOpening(fixture.root)
  const key = await finishOpening(code, fixture.root)
  if (key === null) throw new Error('no key')
  expect((await stat(join(fixture.root, 'browser-keys.json'))).mode & 0o777).toBe(0o600)
  for (const name of await readdir(fixture.root)) {
    const text = await readFile(join(fixture.root, name), 'utf8').catch(() => '')
    expect([name, text.includes(code) || text.includes(key)]).toEqual([name, false])
  }
})

test('a code works once, only while it is the last one made, and for two minutes', async () => {
  const root = join(fixture.root, 'codes')
  const old = await startOpening(root, 1000)
  const code = await startOpening(root, 1000)
  expect(await finishOpening(old, root, 1000)).toBeNull()
  expect(await finishOpening(code, root, 1000 + OPENING_LIFETIME_MS)).toBeNull()
  const traded = await Promise.all([finishOpening(code, root, 1000), finishOpening(code, root, 1000)])
  const keys = traded.filter(key => key !== null)
  expect(keys).toHaveLength(1)
  expect(await isBrowserKey(String(keys[0]), root)).toBe(true)
  expect(await isBrowserKey(code, root)).toBe(false)
  await rm(join(root, 'browser-keys.json'))
  expect(await isBrowserKey(String(keys[0]), root)).toBe(false)
})

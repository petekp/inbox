import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { chmod, mkdir, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { join } from 'node:path'
import { makeCode } from '../bridge/access-codes'
import { hashOf, listDevices } from '../bridge/devices'
import { HELPER_HEADER, VIEW_SCHEMA } from '../wire-schema'
import { openedBrowser, PRIVATE, PRIVATE_HOST, SERVE_HEADERS, startFixture } from './fixture-server'

const APP_REFUSAL =
  '{"error":"This version of Inbox can’t be paired. Install the newest Inbox app on this iPhone, then run “bun run pair” on the Mac that runs Inbox.","code":"not-paired"}'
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
  ['/api/file', { method: 'POST', body: '{}' }],
  ['/api/opened', { method: 'POST', body: '{}' }],
  ['/preview/open?key=a&opening=1', {}],
  [`/preview/${'0'.repeat(64)}`, {}],
  [`/preview/${'0'.repeat(64)}`, { method: 'DELETE' }],
  [`/preview/${'0'.repeat(64)}/file`, {}],
  ['/api/receipt?id=1', {}],
]
const ARTIFACT = '/api/artifacts/' + '0'.repeat(64)
const ICON = '/assets/icon.png'

let fixture: Awaited<ReturnType<typeof startFixture>>
beforeAll(async () => {
  fixture = await startFixture({ privateEntrance: PRIVATE })
  await mkdir(join(fixture.root, 'unused-dist/assets'), { recursive: true })
  await writeFile(join(fixture.root, 'unused-dist/index.html'), '<title>Inbox page</title>')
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

const bearer = () => ({ authorization: `Bearer ${fixture.cookie.split('=')[1]}` })

test('every route refuses a request that brings no key or a made-up one, and says it is not paired', async () => {
  const cookieName = fixture.cookie.split('=')[0]
  const callers: Record<string, string>[] = [
    {},
    { cookie: `${cookieName}=${'0'.repeat(64)}` },
    { cookie: `${cookieName}=` },
    { cookie: `${cookieName}=../devices` },
    { authorization: `Bearer ${'0'.repeat(64)}` },
    { authorization: 'Bearer' },
    SERVE_HEADERS,
    { ...SERVE_HEADERS, cookie: `${cookieName}=${'0'.repeat(64)}` },
    { ...SERVE_HEADERS, authorization: `Bearer ${'0'.repeat(64)}` },
  ]
  for (const [path, init] of [...ROUTES, ['/assets/icon.png/', {}], ['/assets/%69con.png', {}]] as typeof ROUTES)
    for (const headers of callers) {
      const response = await send(path, headers, init)
      expect([path, headers, response.status]).toEqual([path, headers, 403])
      expect(((await response.json()) as { code?: string }).code).toBe('not-paired')
    }
  for (const path of [ARTIFACT, ICON]) expect([path, (await send(path, {})).status]).toEqual([path, 403])
})

test('every route refuses a key without the owner’s login, and gives that caller no code', async () => {
  const stranger = { ...SERVE_HEADERS, 'tailscale-user-login': 'other@example.com' }
  const callers: Record<string, string>[] = [
    { 'tailscale-user-login': PRIVATE.user },
    { ...SERVE_HEADERS, host: localHost(), cookie: fixture.cookie },
    { host: PRIVATE_HOST },
    { host: PRIVATE_HOST, cookie: fixture.cookie },
    { host: PRIVATE_HOST, ...bearer() },
    { ...stranger, cookie: fixture.cookie },
    { ...stranger, ...bearer() },
  ]
  for (const [path, init] of [...ROUTES, [ARTIFACT, {}], [ICON, {}], ['/pair', { method: 'POST' }]] as typeof ROUTES)
    for (const headers of callers) {
      const response = await send(path, headers, init)
      expect([path, headers, response.status]).toEqual([path, headers, 403])
      expect(Object.keys((await response.json()) as object)).toEqual(['error'])
    }
})

test('a key opens Inbox at both addresses, from the cookie and from the app’s header', async () => {
  for (const proof of [{ cookie: fixture.cookie }, bearer()])
    for (const headers of [proof, { ...SERVE_HEADERS, ...proof }])
      expect([headers, (await send('/api/sessions', headers)).status]).toEqual([headers, 200])
})

test('the private address gives an app without a key the answer the install check expects', async () => {
  const response = await send('/api/sessions', SERVE_HEADERS)
  expect([response.status, response.headers.get(HELPER_HEADER), await response.text()]).toEqual([403, '1', APP_REFUSAL])
})

test('only a file’s address and the icon need no key, only for reading and only at the private address', async () => {
  const icon = join(fixture.root, 'unused-dist/assets/icon.png')
  const artifact = await send(ARTIFACT, SERVE_HEADERS)
  expect([artifact.status, await artifact.text()]).toEqual([404, expect.not.stringContaining('Inbox page')])
  const missing = await send(ICON, SERVE_HEADERS)
  expect([missing.status, await missing.text()]).toEqual([404, expect.not.stringContaining('Inbox page')])
  await writeFile(icon, 'picture')
  expect(await (await send(ICON, SERVE_HEADERS)).text()).toBe('picture')
  await rm(icon)

  for (const path of [ARTIFACT, ICON])
    for (const [headers, init] of [
      [SERVE_HEADERS, { method: 'POST', body: '{}' }],
      [{ ...SERVE_HEADERS, 'sec-fetch-site': 'cross-site' }, {}],
      [{ ...SERVE_HEADERS, origin: 'https://evil.example' }, {}],
    ] as [Record<string, string>, { method?: string; body?: string }][])
      expect([path, headers, (await send(path, headers, init)).status]).toEqual([path, headers, 403])
  for (const path of [
    '/api/artifacts/' + '0'.repeat(63),
    '/api/artifacts/' + '0'.repeat(65),
    '/api/artifacts/' + 'A'.repeat(64),
    ARTIFACT + '/',
    '/assets/icon.png.map',
    '/assets/other.png',
  ])
    expect([path, (await send(path, SERVE_HEADERS)).status]).toEqual([path, 403])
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
        (await send(path, { host, ...bearer(), 'tailscale-user-login': PRIVATE.user })).status,
      ]).toEqual([host, 403, 403])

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
  const body = String(new URLSearchParams({ code: (await makeCode('open', fixture.root)).code }))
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
      const headers = { ...SERVE_HEADERS, 'tailscale-user-login': login, cookie: ownerless.cookie }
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
    const paired = { ...SERVE_HEADERS, cookie: fixture.cookie, ...headers }
    expect((await send('/api/sessions', paired)).status).toBe(403)
  }
  for (const site of ['none', 'same-origin'])
    expect((await fixture.fetch('/api/sessions', { headers: { 'sec-fetch-site': site } })).status).toBe(200)
})

test('a paired page at the private origin is let in, and learns that origin', async () => {
  const paired = { ...SERVE_HEADERS, cookie: fixture.cookie, 'sec-fetch-site': 'same-origin' }
  expect((await send('/api/sessions', { ...paired, origin: PRIVATE.origin })).status).toBe(200)
  const discovery = await send('/assets/runtime-origin.json', paired)
  expect(await discovery.json()).toEqual({ origin: PRIVATE.origin })
})

test('a browser that trades its code gets a private cookie, then the page, at either local host', async () => {
  const body = new URLSearchParams({ code: (await makeCode('open', fixture.root)).code })
  const entered = await fetch(fixture.origin + '/open', { method: 'POST', body, headers: { origin: 'null' } })
  const [pair, ...attributes] = (entered.headers.get('set-cookie') ?? '').split('; ')
  if (!pair) throw new Error('no cookie')
  expect(entered.status).toBe(200)
  expect(attributes).toEqual(
    expect.arrayContaining(['HttpOnly', 'SameSite=Strict', 'Path=/', `Max-Age=${400 * 24 * 60 * 60}`]),
  )
  const page = await entered.text()
  expect(page).not.toContain(pair.split('=')[1])
  const script = /<script>(.*)<\/script>/.exec(page)?.[1] ?? ''
  const hash = createHash('sha256').update(script).digest('base64')
  expect(entered.headers.get('content-security-policy')).toContain(`script-src 'sha256-${hash}'`)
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
  const policy = page.headers.get('content-security-policy') ?? ''
  expect(policy.split('; ').map(rule => rule.split(' ')[0])).toEqual([
    'default-src',
    'style-src',
    'form-action',
    'frame-ancestors',
  ])
  expect(await page.text()).toContain('bun run open')
  const openPage = { 'sec-fetch-site': 'same-origin' }
  const refused = (await (await send('/api/sessions', openPage)).json()) as { error: string }
  expect(refused.error).toContain('bun run open')
})

test('at the private address a browser with no key sees the pairing page, and an open page is told to reload', async () => {
  const page = await send('/', { ...SERVE_HEADERS, accept: 'text/html,*/*' })
  expect([page.status, page.headers.get('content-type')]).toEqual([403, 'text/html; charset=utf-8'])
  expect(page.headers.get('content-security-policy')).toContain("form-action 'self'")
  expect(page.headers.get('referrer-policy')).toBe('same-origin')
  const text = await page.text()
  expect(text).toContain('action="/pair"')
  expect(text).toContain('bun run pair')
  const refused = await send('/api/sessions', { ...SERVE_HEADERS, 'sec-fetch-site': 'same-origin' })
  expect(await refused.json()).toEqual({
    error: 'This browser is not paired. Reload the page to pair it.',
    code: 'not-paired',
  })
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

test('a removed device stops at once, and a damaged file stops only its own device', async () => {
  const cookie = await openedBrowser(fixture.origin, fixture.root)
  const file = join(fixture.root, 'devices', `${hashOf(cookie.split('=')[1] ?? '')}.json`)
  const answer = async (headers: Record<string, string>) => {
    const response = await send('/api/sessions', headers)
    return [response.status, ((await response.json()) as { code?: string }).code]
  }
  expect(await answer({ cookie })).toEqual([200, undefined])
  await chmod(file, 0o644)
  expect(await answer({ cookie })).toEqual([503, 'keys-unreadable'])
  await chmod(file, 0o600)
  for (const text of ['damaged', 'null']) {
    await writeFile(file, text)
    expect([text, ...(await answer({ cookie }))]).toEqual([text, 503, 'keys-unreadable'])
    expect((await listDevices(fixture.root)).damaged).toEqual([file])
  }
  expect(await answer({ cookie: fixture.cookie })).toEqual([200, undefined])
  await rm(file)
  expect(await answer({ cookie })).toEqual([403, 'not-paired'])
})

test('no key works while the devices’ folder is open to others or is a link', async () => {
  const folder = join(fixture.root, 'devices')
  const answer = async () => {
    const response = await send('/api/sessions', { ...SERVE_HEADERS, cookie: fixture.cookie })
    return [response.status, ((await response.json()) as { error?: string }).error]
  }
  const unreadable = 'Inbox can’t read its paired devices. Run “bun run devices” on the Mac that runs Inbox.'
  await chmod(folder, 0o755)
  expect((await answer())[0]).toBe(503)
  await chmod(folder, 0o700)
  await rename(folder, folder + '-moved')
  const usualMask = process.umask(0o077)
  await symlink(folder + '-moved', folder)
  process.umask(usualMask)
  expect(await answer()).toEqual([503, unreadable])
  await rm(folder)
  await rename(folder + '-moved', folder)
  expect((await answer())[0]).toBe(200)
})

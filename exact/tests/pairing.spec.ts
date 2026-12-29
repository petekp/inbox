import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { chmod, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { endCode, isCodeKnown, makeCode, MAX_DEVICES, tradeCode } from '../bridge/access-codes'
import { addDevice, hashOf, listDevices } from '../bridge/devices'
import { openedBrowser, PRIVATE, SERVE_HEADERS, startFixture } from './fixture-server'

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1'
const FROM_PAGE = { origin: PRIVATE.origin, 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate' }
const ENDED = 'That code has ended. Run “bun run pair” again on the Mac that runs Inbox, then enter the new code.'

let fixture: Awaited<ReturnType<typeof startFixture>>
beforeAll(async () => {
  fixture = await startFixture({ privateEntrance: PRIVATE })
})
afterAll(() => fixture.stop())
beforeEach(async () => {
  for (const { hash, kind } of (await listDevices(fixture.root)).devices)
    if (kind === 'pair') await rm(join(fixture.root, 'devices', `${hash}.json`))
})

const post = (path: string, code: string, headers: Record<string, string>) =>
  fetch(fixture.origin + path, { method: 'POST', body: new URLSearchParams({ code }), headers })
const pairWith = (code: string, headers: Record<string, string> = {}) =>
  post('/pair', code, { ...SERVE_HEADERS, ...headers })
const pairCode = async () => (await makeCode('pair', fixture.root)).code
const errorOf = async (response: Response) => [response.status, ((await response.json()) as { error: string }).error]
const wrong = (code: string) => (code === '00000000' ? '00000001' : '00000000')
const pairedNames = async () =>
  (await listDevices(fixture.root)).devices.filter(({ kind }) => kind === 'pair').map(({ name }) => name)

test('the app trades a code typed with spaces for a key in the answer, once', async () => {
  const code = await pairCode()
  const response = await pairWith(` ${code.slice(0, 4)} ${code.slice(4)} `)
  expect([response.status, response.headers.get('set-cookie')]).toEqual([200, null])
  const { key } = (await response.json()) as { key: string }
  expect(key).toMatch(/^[a-f0-9]{64}$/)
  const headers = { ...SERVE_HEADERS, authorization: `Bearer ${key}` }
  expect((await fetch(fixture.origin + '/api/sessions', { headers })).status).toBe(200)
  expect(await pairedNames()).toEqual(['Inbox app'])
  expect(await errorOf(await pairWith(code))).toEqual([403, ENDED])
})

test('a browser gets its key only as a cookie that scripts cannot read and that needs HTTPS', async () => {
  const signs: Record<string, string>[] = [
    FROM_PAGE,
    { origin: PRIVATE.origin },
    { 'sec-fetch-site': 'same-origin' },
    { 'sec-fetch-mode': 'navigate' },
    { 'sec-fetch-dest': 'document' },
  ]
  for (const sign of signs) {
    const response = await pairWith(await pairCode(), { ...sign, 'user-agent': IPHONE_SAFARI })
    const [cookie = '', ...attributes] = (response.headers.get('set-cookie') ?? '').split('; ')
    expect(attributes).toEqual(['HttpOnly', 'SameSite=Strict', 'Path=/', `Max-Age=${400 * 24 * 60 * 60}`, 'Secure'])
    expect(await response.text()).not.toContain(cookie.split('=')[1])
    const paired = await fetch(fixture.origin + '/api/sessions', { headers: { ...SERVE_HEADERS, cookie } })
    expect(paired.status).toBe(200)
  }
  expect(await pairedNames()).toEqual(signs.map(() => 'Safari on iPhone'))
})

test('five wrong tries end a code, also when they are sent at once', async () => {
  const code = await pairCode()
  const answers = await Promise.all(Array.from({ length: 5 }, async () => errorOf(await pairWith(wrong(code)))))
  expect(answers.map(([, error]) => error).sort()).toEqual([
    'That code did not match. 1 try left.',
    'That code did not match. 2 tries left.',
    'That code did not match. 3 tries left.',
    'That code did not match. 4 tries left.',
    ENDED,
  ])
  expect(await errorOf(await pairWith(code))).toEqual([403, ENDED])
  expect(await pairedNames()).toEqual([])
})

test('text that is not 8 digits, and a request that is refused first, cost no try', async () => {
  const code = await pairCode()
  for (const text of ['', '1234567', '123456789', 'abcdefgh', '１２３４５６７８'])
    expect(await errorOf(await pairWith(text))).toEqual([400, 'Enter the 8 digits of the code.'])
  const refused: Record<string, string>[] = [
    { host: 'evil.example' },
    { origin: 'https://evil.example' },
    { origin: 'null' },
    { 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-site': 'same-site' },
    { 'tailscale-user-login': 'other@example.com' },
    { 'tailscale-user-login': '' },
  ]
  for (const headers of refused)
    for (let count = 0; count < 5; count++)
      expect([headers, (await pairWith(wrong(code), headers)).status]).toEqual([headers, 403])
  expect(await errorOf(await pairWith(wrong(code)))).toEqual([403, 'That code did not match. 4 tries left.'])
  expect((await pairWith(code)).status).toBe(200)
})

test('this Mac’s own address pairs nothing while the helper has a private one', async () => {
  const code = await pairCode()
  const response = await post('/pair', code, {})
  expect([response.status, response.headers.get('set-cookie')]).toEqual([403, null])
  expect(Object.keys((await response.json()) as object)).toEqual(['error', 'code'])
  expect((await pairWith(code)).status).toBe(200)
})

test('a browser’s wrong code shows the form again with the reason', async () => {
  const response = await pairWith(wrong(await pairCode()), FROM_PAGE)
  const text = await response.text()
  expect(response.status).toBe(403)
  expect(text).toContain('That code did not match. 4 tries left.')
  expect(text).toContain('action="/pair"')
})

test('a code of one command does not work for the other, and wrong tries end only a code for pairing', async () => {
  const pair = await pairCode()
  const open = await makeCode('open', fixture.root)
  const asOpen = await post('/open', pair, {})
  expect([asOpen.status, asOpen.headers.get('set-cookie')]).toEqual([403, null])
  expect((await pairWith(open.code)).status).toBe(400)
  for (let count = 0; count < 5; count++) await pairWith(wrong(pair))
  expect(await errorOf(await pairWith(pair))).toEqual([403, ENDED])
  expect((await post('/open', open.code, {})).status).toBe(200)
})

test('a new code ends the earlier one, and a code ends after five minutes', async () => {
  const earlier = await makeCode('pair', fixture.root)
  const code = await pairCode()
  expect(await isCodeKnown(earlier.id, fixture.root)).toBe(false)
  expect((await pairWith(code)).status).toBe(200)
  const old = await makeCode('pair', fixture.root, Date.now() - 5 * 60_000)
  expect(await errorOf(await pairWith(old.code))).toEqual([403, ENDED])
  const recent = await makeCode('pair', fixture.root, Date.now() - 4 * 60_000)
  expect((await pairWith(recent.code)).status).toBe(200)
})

test('one code sent twice at once pairs one device', async () => {
  const { id, code } = await makeCode('pair', fixture.root)
  const answers = await Promise.all([pairWith(code), pairWith(code)])
  expect(answers.map(({ status }) => status).sort()).toEqual([200, 403])
  expect(await pairedNames()).toHaveLength(1)
  expect((await endCode(id, fixture.root))?.kind).toBe('pair')
})

test('a code that its command ends while a device sends it either pairs the device or leaves none', async () => {
  const root = join(fixture.root, 'ending')
  for (let turns = 0; turns < 120; turns++) {
    const { id, code } = await makeCode('pair', root)
    const trade = tradeCode('pair', code, 'Safari', root)
    for (let turn = 0; turn < turns; turn++) await new Promise(setImmediate)
    const [{ state }, device] = await Promise.all([trade, endCode(id, root)])
    const { devices } = await listDevices(root)
    const isPaired = state === 'done'
    expect([turns, device !== null, devices.length]).toEqual([turns, isPaired, isPaired ? 1 : 0])
    for (const { hash } of devices) await rm(join(root, 'devices', `${hash}.json`))
  }
})

test('a device counts as paired only once its code is used up', async () => {
  const { id } = await makeCode('pair', fixture.root)
  await addDevice({ hash: hashOf('early'), name: 'Safari', kind: 'pair', madeAt: 0, code: id }, fixture.root)
  expect(await endCode(id, fixture.root)).toBeNull()
  expect((await endCode(id, fixture.root))?.hash).toBe(hashOf('early'))
})

test('a full list refuses a device and keeps the code, and the newest opened browsers stay', async () => {
  const fill = async (kind: 'open' | 'pair') => {
    for (let index = 0; index < MAX_DEVICES; index++)
      await addDevice({ hash: hashOf(`${kind}${index}`), name: 'Safari', kind, madeAt: index, code: '' }, fixture.root)
  }
  await fill('pair')
  const code = await pairCode()
  expect(await errorOf(await pairWith(code))).toEqual([403, expect.stringContaining('bun run devices')])
  await rm(join(fixture.root, 'devices', `${hashOf('pair0')}.json`))
  expect((await pairWith(code)).status).toBe(200)

  await fill('open')
  const cookie = await openedBrowser(fixture.origin, fixture.root)
  const { devices } = await listDevices(fixture.root)
  const opened = devices.filter(({ kind }) => kind === 'open')
  expect(opened).toHaveLength(MAX_DEVICES)
  expect(opened.at(-1)?.hash).toBe(hashOf(cookie.split('=')[1] ?? ''))
  expect(devices.filter(({ kind }) => kind === 'pair')).toHaveLength(MAX_DEVICES)
})

test('two codes sent at once cannot both take the last place in the list', async () => {
  const root = join(fixture.root, 'last-place')
  for (let index = 1; index < MAX_DEVICES; index++)
    await addDevice({ hash: hashOf(`${index}`), name: 'Safari', kind: 'pair', madeAt: index, code: '' }, root)
  const first = await makeCode('pair', root)
  const file = join(root, 'access-codes', `${first.id}.json`)
  const saved = await readFile(file)
  const second = await makeCode('pair', root)
  await writeFile(file, saved, { mode: 0o600 })
  const trades = await Promise.all([first, second].map(({ code }) => tradeCode('pair', code, 'Safari', root)))
  expect(trades.map(({ state }) => state).sort()).toEqual(['done', 'full'])
  expect((await listDevices(root)).devices).toHaveLength(MAX_DEVICES)
})

test('a code that cannot be used up gives no key and leaves no device', async () => {
  const { id, code } = await makeCode('pair', fixture.root)
  const folder = join(fixture.root, 'access-codes')
  await chmod(folder, 0o500)
  const response = await pairWith(code)
  await chmod(folder, 0o700)
  expect([response.status, Object.keys((await response.json()) as object)]).toEqual([500, ['error']])
  expect(await pairedNames()).toEqual([])
  expect(await endCode(id, fixture.root)).toBeNull()
})

test('pairing stops with its own message while the devices’ folder is open to others', async () => {
  const code = await pairCode()
  const folder = join(fixture.root, 'devices')
  await chmod(folder, 0o755)
  const response = await pairWith(code)
  await chmod(folder, 0o700)
  expect([response.status, ((await response.json()) as { code: string }).code]).toEqual([503, 'keys-unreadable'])
  expect((await pairWith(code)).status).toBe(200)
})

test('only this Mac may ask whether a code waits, and only for a well-formed id', async () => {
  const { id } = await makeCode('pair', fixture.root)
  const ask = (name: string, headers: Record<string, string> = {}) =>
    fetch(`${fixture.origin}/api/code/${name}`, { headers })
  expect(await (await ask(id)).json()).toEqual({ isKnown: true })
  const planted = join(fixture.root, 'access-codes', 'other.json')
  await writeFile(planted, '{"kind":"pair","hash":"","endsAt":9000000000000}', { mode: 0o600 })
  for (const name of ['0'.repeat(32), 'other', id.toUpperCase(), `${id}.json`, `..%2Faccess-codes%2F${id}`, ''])
    expect([name, await (await ask(name)).json()]).toEqual([name, { isKnown: false }])
  await rm(planted)
  const refused: Record<string, string>[] = [
    SERVE_HEADERS,
    { host: 'evil.example' },
    { origin: 'https://evil.example' },
    { 'sec-fetch-site': 'same-site' },
  ]
  for (const headers of refused) expect([headers, (await ask(id, headers)).status]).toEqual([headers, 403])
})

test('no key or code is saved or logged as it was given, and only the person can read the files', async () => {
  const code = await pairCode()
  expect((await pairWith(wrong(code))).status).toBe(403)
  const paired = await pairWith(code)
  expect(paired.status).toBe(200)
  const { key } = (await paired.json()) as { key: string }
  expect(key).toMatch(/^[a-f0-9]{64}$/)
  const { code: waiting, id } = await makeCode('pair', fixture.root)
  expect(await isCodeKnown(id, fixture.root)).toBe(true)
  expect((await listDevices(fixture.root)).devices.map(d => d.hash)).toContain(hashOf(key))
  for (const folder of ['devices', 'access-codes']) {
    expect((await stat(join(fixture.root, folder))).mode & 0o777).toBe(0o700)
    for (const name of await readdir(join(fixture.root, folder)))
      expect((await stat(join(fixture.root, folder, name))).mode & 0o777).toBe(0o600)
  }
  for (const name of await readdir(fixture.root, { recursive: true })) {
    const path = join(fixture.root, name)
    if (!(await stat(path)).isFile()) continue
    const text = await readFile(path, 'utf8')
    const holdsOne = [code, key, waiting].some(value => text.includes(value))
    expect([name, holdsOne]).toEqual([name, false])
  }
})

test('a device is listed by one of a fixed set of names, and files with other names are ignored', async () => {
  const engine = 'AppleWebKit/537.36 Chrome/159.0.0.0 Safari/537.36'
  const names: [string, string][] = [
    [`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${engine}`, 'Chrome on Mac'],
    [`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${engine} Edg/159.0.0.0`, 'Edge on Windows'],
    ['Mozilla/5.0 (Android 16; Mobile; rv:150.0) Gecko/150.0 Firefox/150.0', 'Firefox on Android'],
    ['<script>alert(1)</script>', 'Browser'],
  ]
  await writeFile(join(fixture.root, 'devices', `${'a'.repeat(64)}.json.1.tmp`), 'left over')
  for (const [agent, name] of names) {
    const response = await pairWith(await pairCode(), { ...FROM_PAGE, 'user-agent': agent })
    const key = response.headers.get('set-cookie')?.split(';')[0]?.split('=')[1]
    if (!key) throw new Error('Pairing did not return a browser key')
    const { devices } = await listDevices(fixture.root)
    expect(devices.find(device => device.hash === hashOf(key))?.name).toBe(name)
  }
  expect((await listDevices(fixture.root)).damaged).toEqual([])
})

test('a helper whose address is on this Mac pairs there, with a cookie that needs no HTTPS', async () => {
  const local = await startFixture()
  try {
    const { code } = await makeCode('pair', local.root)
    const body = new URLSearchParams({ code })
    const response = await fetch(local.origin + '/pair', { method: 'POST', body, headers: { origin: local.origin } })
    const issued = response.headers.get('set-cookie')
    if (!issued) throw new Error('The local helper did not issue a cookie')
    expect(issued).not.toContain('Secure')
    const cookie = issued.split(';')[0] ?? ''
    expect((await fetch(local.origin + '/api/sessions', { headers: { cookie } })).status).toBe(200)
  } finally {
    await local.stop()
  }
})

import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chmod, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { endCode, isCodeKnown, makeCode } from '../bridge/access-codes'
import { addDevice, hashOf, listDevices, type Device } from '../bridge/devices'
import { helperAt } from '../tools/access-offer'
import { HELPER_HEADER } from '../wire-schema'
import { PRIVATE, SERVE_HEADERS, startFixture } from './fixture-server'

let fixture: Awaited<ReturnType<typeof startFixture>>
beforeAll(async () => {
  fixture = await startFixture({ privateEntrance: PRIVATE })
})
afterAll(() => fixture.stop())

const run = (script: string, args: string[] = [], { root = fixture.root, answer = '' } = {}) =>
  Bun.spawn([process.execPath, resolve(import.meta.dir, script), ...args], {
    env: {
      PATH: process.env.PATH ?? '',
      TZ: 'UTC',
      INBOX_RUNTIME_ROOT: root,
      INBOX_PORT: new URL(fixture.origin).port,
    },
    stdin: new Blob([answer]),
    stdout: 'pipe',
    stderr: 'pipe',
  })
const finished = async (child: ReturnType<typeof run>) => {
  const texts = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
  return { text: texts.join(''), code: await child.exited }
}
const shownCode = async (child: ReturnType<typeof run>) => {
  const reader = child.stdout.getReader()
  let text = ''
  while (!text.includes('five minutes')) {
    const { value, done } = await reader.read()
    if (done) throw new Error(`pair ended early: ${text}`)
    text += new TextDecoder().decode(value)
  }
  const code = /pair: (\d{4} \d{4})\n/.exec(text)?.[1]
  if (!code) {
    child.kill()
    throw new Error('The pair command did not print an eight-digit code')
  }
  return { code, reader }
}
const temporaryRoot = () => mkdtemp(join(tmpdir(), 'inbox-commands-'))
const codeFiles = () => readdir(join(fixture.root, 'access-codes'))
const openingPages = async () => (await readdir(fixture.root)).filter(name => name.startsWith('open-'))
const pairWith = (code: string) =>
  fetch(fixture.origin + '/pair', { method: 'POST', body: new URLSearchParams({ code }), headers: SERVE_HEADERS })

test('pair shows a code, and names the device that used it', async () => {
  const child = run('../tools/pair.ts')
  const { code, reader } = await shownCode(child)
  expect((await pairWith(code)).status).toBe(200)
  const last = new TextDecoder().decode((await reader.read()).value)
  expect(last).toBe('Paired Inbox app. To see or remove devices, run “bun run devices”.\n')
  expect([await child.exited, await codeFiles()]).toEqual([0, []])
})

test('pair says so when wrong tries end its code', async () => {
  const child = run('../tools/pair.ts')
  const { code } = await shownCode(child)
  const wrong = code === '0000 0000' ? '00000001' : '00000000'
  for (let count = 0; count < 5; count++) expect((await pairWith(wrong)).status).toBe(403)
  expect(await new Response(child.stderr).text()).toBe('The code ended and nothing was paired. Run this again.\n')
  expect(await child.exited).toBe(1)
})

test('stopping a command while it waits removes its page and its code', async () => {
  for (const kind of ['open', 'pair'])
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
      const child = run('waiting-offer.ts', [kind, fixture.origin, fixture.root])
      try {
        const output = child.stdout.getReader()
        await output.read()
        const counts = [(await codeFiles()).length, (await openingPages()).length]
        expect([kind, ...counts]).toEqual([kind, 1, kind === 'open' ? 1 : 0])
        child.kill(signal)
        const last = await output.read()
        expect(new TextDecoder().decode(last.value).trim()).toBe('stopped')
        const left = [...(await codeFiles()), ...(await openingPages())]
        expect([signal, await child.exited, left]).toEqual([signal, 0, []])
      } finally {
        child.kill('SIGKILL')
      }
    }
})

test('the helper that reads the code, one of another folder, an older one and no helper are told apart', async () => {
  const answerWith = (answer: (request: Request) => Response) =>
    Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: answer })
  const helperAnswer = () => Response.json({}, { headers: { [HELPER_HEADER]: '1' } })
  const older = answerWith(helperAnswer)
  const olderWithPage = answerWith(request =>
    new URL(request.url).pathname.endsWith('.json') ? helperAnswer() : new Response('<title>Inbox</title>'),
  )
  const other = answerWith(() => Response.json({ isKnown: true }))
  const unused = answerWith(() => new Response(''))
  const unusedAddress = unused.url.origin
  await unused.stop(true)
  const { id } = await makeCode('pair', fixture.root)
  try {
    expect(await helperAt(fixture.origin, id)).toBe('ready')
    expect(await helperAt(fixture.origin, '0'.repeat(32))).toBe('other-folder')
    expect(await helperAt(older.url.origin, id)).toBe('older')
    expect(await helperAt(olderWithPage.url.origin, id)).toBe('older')
    expect(await helperAt(other.url.origin, id)).toBe('none')
    expect(await helperAt(unusedAddress, id)).toBe('none')
  } finally {
    await Promise.all([endCode(id, fixture.root), older.stop(true), olderWithPage.stop(true), other.stop(true)])
  }
})

test('pair and open say why when the helper cannot take their code, and leave other codes alone', async () => {
  const root = await temporaryRoot()
  const { id } = await makeCode('pair', fixture.root)
  try {
    for (const script of ['../tools/pair.ts', '../tools/open.ts']) {
      const elsewhere = await finished(run(script, [], { root }))
      expect(elsewhere).toEqual({
        text: 'The helper that is running uses another Inbox folder. Run this in that one.\n',
        code: 1,
      })
      await addDevice({ hash: hashOf('a'), name: 'Safari', kind: 'pair', madeAt: 0, code: '' }, root)
      await chmod(join(root, 'devices'), 0o755)
      const unreadable = await finished(run(script, [], { root }))
      expect([unreadable.code, unreadable.text]).toEqual([1, expect.stringContaining(join(root, 'devices'))])
      await chmod(join(root, 'devices'), 0o700)
    }
    expect(await isCodeKnown(id, fixture.root)).toBe(true)
  } finally {
    await endCode(id, fixture.root)
    await rm(root, { recursive: true, force: true })
  }
})

test('devices lists each device, names a damaged file, and removes only the one the person confirms', async () => {
  const root = await temporaryRoot()
  const madeAt = Date.UTC(2026, 11, 23, 16, 20)
  const add = (hash: string, name: string, kind: Device['kind'] = 'pair') =>
    addDevice({ hash, name, kind, madeAt, code: '' }, root)
  const devices = (args: string[], answer = '') => finished(run('../tools/devices.ts', args, { root, answer }))
  const phone = '3fa9c1' + '0'.repeat(58)
  const twin = '3fa9c1' + '1'.repeat(58)
  const browser = 'b'.repeat(64)
  try {
    expect((await devices([])).text).toBe('No devices. To pair one, run “bun run pair”.\n')
    await add(phone, 'Safari on iPhone')
    await add(browser, 'Chrome on Mac', 'open')
    const damaged = join(root, 'devices', `${'c'.repeat(64)}.json`)
    await writeFile(damaged, '{}', { mode: 0o600 })
    const listed = (await devices([])).text
    expect(listed).toContain('3fa9c1  Safari on iPhone, paired 23 December 2026 at 16:20\n')
    expect(listed).toContain('bbbbbb  Chrome on Mac, opened 23 December 2026 at 16:20\n')
    expect(listed).toContain(`${damaged} cannot be read. Delete it, then pair that device again.\n`)

    await add(twin, 'Safari on iPad')
    expect((await devices([])).text).toContain('3fa9c11  Safari on iPad')
    for (const [id, answer] of [
      ['3fa9c1', 'y\n'],
      ['', 'y\n'],
      ['3fa', 'y\n'],
      ['bbb', 'y\n'],
      ['../devices/' + phone, 'y\n'],
      [phone, 'n\n'],
      [phone, '\n'],
      [phone, ''],
    ] as const)
      expect([id, (await devices(['remove', id], answer)).code]).toEqual([id, 1])
    expect((await listDevices(root)).devices).toHaveLength(3)

    const removal = await devices(['remove', '3fa9c10'], 'y\n')
    expect(removal.text).toContain('Remove Safari on iPhone, paired 23 December 2026 at 16:20? (y/N)')
    expect(removal.code).toBe(0)
    expect((await listDevices(root)).devices.map(({ hash }) => hash).sort()).toEqual([twin, browser])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

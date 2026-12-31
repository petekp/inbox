import { framedPage, startFixture, type FixtureFetch } from './fixture-server'
import { advanceMotion } from '../tools/motion-rules'
import { advanceSelection } from '../tools/selection-rules'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdir, readFile, writeFile, symlink, truncate, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Result } from '../app.contract'
import { formatLocal } from '../tools/client-rules'
import { classifyHttpFailure } from '../client-connection'

let root = '',
  origin = '',
  session = ''
let view: Result<'loadInbox'>
let read: FixtureFetch
const post = (path: string, body: unknown) =>
  read(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

let stopFixture = async () => {}
beforeAll(async () => {
  const fixture = await startFixture()
  ;({ root, origin, session, view, fetch: read } = fixture)
  stopFixture = fixture.stop
})
afterAll(() => stopFixture())

function request(label: string) {
  const row = view.asks.find(row => row.allActions.some(action => action.label === label))!
  const action = row.allActions.find(action => action.label === label)!
  return { session, key: action.key, row: row.id, version: row.version, operation: 'a'.repeat(32) }
}

test('copy and HTTPS preparation returns only the allowed effects for the exact row', async () => {
  for (const [label, kind, value] of [
    ['Copy visor pair', 'copy', 'visor pair'],
    ['Open pairing guide', 'open', 'https://example.com/inbox-check'],
  ] as const) {
    const response = await post('/api/local', request(label!))
    expect(response.status).toBe(200)
    const work = (await response.json()) as Result<'prepareLocal'>
    expect(work.effects.map(effect => ({ kind: effect.kind, value: effect.value }))).toEqual([{ kind, value }])
    expect(work.session).toBe(session)
    expect(work.row).toBe('i14')
  }
})

test('local preparation refuses caller paths, changed versions, and another session', async () => {
  const valid = request('Copy visor pair')
  for (const invalid of [
    { ...valid, path: '/fixture/not-allowed' },
    { ...valid, version: valid.version.replace(/[a-f0-9]{64}$/, '0'.repeat(64)) },
    { ...valid, session: 'f'.repeat(64) },
  ])
    expect((await post('/api/local', invalid)).status).toBe(400)
})

test('the agent command route refuses an otherwise valid local-copy action', async () => {
  const commands = async () => JSON.parse(await readFile(join(root, 'state.json'), 'utf8')).remoteCommands
  const before = await commands()
  const { key } = request('Copy visor pair')
  const response = await post('/api/press', {
    session,
    key,
    operation: 'b'.repeat(32),
    text: '',
    shownSince: Date.now(),
  })
  expect(((await response.json()) as { state: string }).state).toBe('refused')
  expect(await commands()).toEqual(before)
})

test('shared local feedback preserves partial failure and attempt identity', () => {
  const result = formatLocal([
    9,
    'session',
    'i1',
    'version',
    [
      { kind: 'copy', value: 'fixture', name: 'snippet', title: '', from: '', isCommand: false },
      { kind: 'open', value: 'https://example.com', name: 'guide', title: '', from: '', isCommand: false },
    ],
    ['', 'The device could not open it.'],
    true,
  ])
  expect(result).toMatchObject({
    sequence: 9,
    session: 'session',
    row: 'i1',
    version: 'version',
    pending: false,
    failed: true,
  })
  expect(result.text).toContain('Copied snippet')
  expect(result.text).toContain('guide')
  expect(result.text).toContain('The device could not open it.')
})

test('the released client receives only its original view fields', async () => {
  const legacy = await (await read('/api/view?session=' + session)).json()
  expect(Object.keys(legacy).sort()).toEqual(
    [
      'connectionState',
      'key',
      'readOnly',
      'session',
      'name',
      'connected',
      'updatedAt',
      'serverNow',
      'running',
      'failure',
      'fresh',
      'statusError',
      'asks',
      'findings',
      'statusTitle',
      'statusDetail',
      'statusRows',
      'questionCount',
      'taskCount',
    ].sort(),
  )
  for (const row of [...legacy.asks, ...legacy.findings]) {
    expect(Object.keys(row).sort()).toEqual(
      ['id', 'kind', 'title', 'detail', 'context', 'recommendation', 'feedback', 'state', 'mark', 'actions'].sort(),
    )
    for (const action of row.actions)
      expect(Object.keys(action).sort()).toEqual(['key', 'label', 'primary', 'disabled', 'input', 'reason'].sort())
  }
  for (const row of legacy.statusRows)
    expect(Object.keys(row).sort()).toEqual(['id', 'title', 'detail', 'depth', 'mark'].sort())
})

test('row selection preserves an open reply and follows new work after explicit collapse', () => {
  const place = {
    id: session,
    name: '',
    tab: 'asks',
    asksExpanded: '',
    findsExpanded: '',
    prsExpanded: '',
    asksTop: 0,
    findsTop: 0,
    statusTop: 0,
    prsTop: 0,
    leftAt: 0,
    reply: '',
    options: [],
    folds: [],
    collapsed: [] as string[],
    collapses: [],
  }
  const empty = {
    session,
    signature: '',
    asks: '',
    finds: '',
    prs: '',
    prIds: [],
    prIndex: 0,
    askIds: [],
    findIds: [],
    askIndex: 0,
    findIndex: 0,
  }
  const first = advanceSelection(['first', view, place, empty])
  const open = { ...place, asksExpanded: first.asks, reply: session + ':' + first.asks }
  const arriving = { ...view, asks: [{ ...view.asks.find(row => row.waiting)!, id: 'i999' }, ...view.asks] }
  expect(advanceSelection(['arrival', arriving, open, first]).asks).toBe(first.asks)
  const closed = { ...open, collapsed: [first.asks], reply: '' }
  expect(advanceSelection(['collapsed', arriving, closed, first]).asks).toBe('i999')
  const legacy = { ...place, asksExpanded: 'closed' }
  const migrated = advanceSelection(['legacy', view, legacy, empty])
  expect(migrated.asks).toBe('closed')
  expect(advanceSelection(['legacy-arrival', arriving, legacy, migrated]).asks).toBe('i999')
  const removed = { ...view, asks: view.asks.filter(r => r.id !== first.asks) }
  expect(advanceSelection(['removed', removed, open, first]).asks).toBe(removed.asks[first.askIndex]!.id)
})

test('a row that opens as another closes waits for its space, and a row that is gone holds the rest in place', () => {
  const row = view.askGroups[0]!.rows.find(row => row.state === 'open')!
  const blank = {
    session: '',
    signature: '',
    asks: [],
    finds: [],
    prs: [],
    holds: false,
    heldUntil: 0,
    asksEmptied: false,
    findsEmptied: false,
    deadline: 0,
  }
  const opened = advanceMotion(['open', view, row.id, '', '', '', '', blank, 0, false, []])
  const closing = advanceMotion(['close', view, '', '', '', '', '', opened, 10, false, []])
  expect(closing.asks[0]?.rows.find(r => r.id === row.id)?.phase).toBe('closing')
  expect(closing.holds).toBe(true)
  const other = view.asks.find(r => r.state === 'open' && r.id !== row.id)
  if (!other) throw new Error('the fixture has no second open row')
  const swapped = advanceMotion(['swap', view, other.id, '', '', '', '', opened, 10, false, []])
  const swappedRow = swapped.asks.flatMap(g => g.rows).find(r => r.id === other.id)
  expect(swappedRow).toMatchObject({ phase: 'opening', waits: true })
  const reversed = advanceMotion(['reverse', view, row.id, '', '', '', '', closing, 30, false, []])
  expect(reversed.asks[0]?.rows.find(r => r.id === row.id)?.phase).toBe('opening')
  const removed = {
    ...view,
    asks: view.asks.filter(r => r.id !== row.id),
    askGroups: view.askGroups.map(g => ({ ...g, rows: g.rows.filter(r => r.id !== row.id) })),
  }
  const leaving = advanceMotion(['gone', removed, '', '', '', '', '', reversed, 40, false, []])
  expect(leaving.asks[0]?.rows.some(r => r.id === row.id)).toBe(false)
  expect(leaving.holds).toBe(true)
  const finished = advanceMotion(['gone', removed, '', '', '', '', '', leaving, 10000, false, []])
  expect(finished.holds).toBe(false)
  const reduced = advanceMotion(['reduced', removed, '', '', '', '', '', reversed, 40, true, []])
  expect(reduced.asks[0]!.rows.some(r => r.id === row.id)).toBe(false)
  expect(reduced).toMatchObject({ holds: false, deadline: 0 })
  const pr = view.prLines.find(line => line.kind === 'thread')!
  const prOpen = advanceMotion(['pr-open', view, '', '', pr.id, '', '', blank, 0, false, []])
  const prClosed = advanceMotion(['pr-close', view, '', '', '', '', '', prOpen, 10, false, []])
  expect(prClosed.prs.find(line => line.id === pr.id)).toMatchObject({ phase: 'closing', hasPanel: true })
  const prReversed = advanceMotion(['pr-reverse', view, '', '', pr.id, '', '', prClosed, 30, false, []])
  expect(prReversed.prs.find(line => line.id === pr.id)?.phase).toBe('opening')
  const withoutPr = { ...view, prLines: view.prLines.filter(line => line.id !== pr.id) }
  const prLeaving = advanceMotion(['pr-gone', withoutPr, '', '', '', '', '', prReversed, 40, false, []])
  expect(prLeaving.prs.some(line => line.id === pr.id)).toBe(false)
  expect(prLeaving.holds).toBe(true)
  const prGone = advanceMotion(['pr-gone', withoutPr, '', '', '', '', '', prLeaving, 10000, false, []])
  expect(prGone.holds).toBe(false)
})

test('opening a file shows it as it was then, and refuses a missing file, a link and a file past the limit', async () => {
  const note = join(root, 'sample-note.txt')
  const requestFile = () => post('/api/local', request('Open sample-note.txt'))
  const open = async () => {
    const response = await requestFile()
    expect(response.status).toBe(200)
    return (await response.json()) as Result<'prepareLocal'>
  }
  const expectRefusal = async (error: string) => {
    const response = await requestFile()
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error })
  }
  const [effect] = (await open()).effects
  expect(effect).toMatchObject({ kind: 'preview', title: 'sample-note.txt', from: 'File from Release planning' })
  await writeFile(note, 'Changed after it was opened.')
  const shown = await framedPage(read, effect)
  expect(await shown.text()).toContain('<pre>A private fixture note.</pre>')
  expect(shown.headers.get('content-security-policy')).toContain('; sandbox; ')

  await writeFile(note, new Uint8Array([0, 255, 1]))
  const binary = (await open()).effects[0]
  const download = await read(binary?.value ?? '')
  expect([binary?.kind, download.headers.get('content-type')]).toEqual(['open', 'application/octet-stream'])
  expect(download.headers.get('content-disposition')).toStartWith('attachment;')
  await rm(note)
  const unreadable = 'Couldn’t read this file on the agent’s computer.'
  await expectRefusal(unreadable)
  await symlink(join(root, 'sample-comparison.html'), note)
  await expectRefusal(unreadable)
  await rm(note)
  await writeFile(note, '')
  await truncate(note, 25 * 1024 * 1024 + 1)
  await expectRefusal('This file is 25.1 MB. Inbox shows files up to 25 MB.')
  await writeFile(note, 'A private fixture note.')
}, 15000)

test('a step that puts a file on the clipboard gives the device its text as it is now, and says why it cannot', async () => {
  const reply = join(root, 'sample-reply.md')
  const copy = async () => {
    const response = await post('/api/local', request('Copy the text in sample-reply.md'))
    const answer = (await response.json()) as Result<'prepareLocal'>
    if (response.ok) return answer
    const { status } = response
    const { message } = classifyHttpFailure({ status, body: answer, isHelperHeader: true, origin: 'http://127.0.0.1' })
    return { ...answer, error: message }
  }
  expect((await copy()).effects).toMatchObject([{ kind: 'copy', value: 'Looks good.\n', isCommand: false }])
  await writeFile(reply, new Uint8Array([0x89, 0xff]))
  expect((await copy()).error).toBe('Could not copy the text in sample-reply.md: it is not a text file')
  await writeFile(reply, 'x'.repeat(1024 * 1024 + 1))
  expect((await copy()).error).toBe('Could not copy the text in sample-reply.md: it is over 1 MB')
  await rm(reply)
  expect((await copy()).error).toBe('Could not copy the text in sample-reply.md: it no longer exists')
  await symlink(join(root, 'no-such-file.md'), reply)
  expect((await copy()).error).toBe('Could not copy the text in sample-reply.md: it no longer exists')
  await rm(reply)
  await mkdir(reply)
  expect((await copy()).error).toBe('Could not copy the text in sample-reply.md: it is not a file')
  await rm(reply, { recursive: true })
  await writeFile(reply, 'Looks good.\n')
})

test('a comparison an agent wrote is drawn by Inbox’s own page', async () => {
  const work = (await (
    await post('/api/local', request('Open sample-comparison.html'))
  ).json()) as Result<'prepareLocal'>
  const shown = await framedPage(read, work.effects[0])
  const html = await shown.text()
  const policy = shown.headers.get('content-security-policy')
  expect(policy).toContain("default-src 'none'")
  expect(policy).toMatch(/sandbox allow-scripts; script-src 'sha256-[^']+';/)
  expect(html).not.toContain('UNTRUSTED_FIXTURE_SCRIPT')
  expect(html).toContain('North')
})

test('a PR button uses the durable command route and its duplicate retains one outcome', async () => {
  const control = view.prLines
    .find(line => line.id === 'pr:acme/visor#33')!
    .controls.find(control => control.label === 'Dismiss')!
  expect(control.disabled).toBe(false)
  expect(control.key).toMatch(/^[a-f0-9]{64}$/)
  const input = { session, key: control.key, operation: 'd'.repeat(32), text: '', shownSince: 0 }
  const receipt = (await (await post('/api/press', input)).json()) as Result<'press'>
  let outcome = receipt
  for (let attempt = 0; attempt < 100 && outcome.state !== 'confirmed'; attempt++) {
    await Bun.sleep(25)
    outcome = (await (await read('/api/receipt?id=' + receipt.id)).json()) as Result<'press'>
  }
  expect(outcome.state).toBe('confirmed')
  const before = JSON.parse(await readFile(join(root, 'state.json'), 'utf8'))
  expect(before.ledger.prs).not.toContain('acme/visor#33')
  expect(
    Object.values(before.remoteCommands).filter((c: unknown) => (c as { row: string }).row === control.row).length,
  ).toBe(1)
  expect(((await (await post('/api/press', input)).json()) as Result<'press'>).id).toBe(receipt.id)
  const after = JSON.parse(await readFile(join(root, 'state.json'), 'utf8'))
  expect(after.remoteCommands).toEqual(before.remoteCommands)
  const stale = view.prLines
    .find(line => line.id === 'pr:acme/visor#29')!
    .controls.find(control => control.label === 'Merge')!
  const refused = (await (
    await post('/api/press', { ...input, key: stale.key, operation: 'e'.repeat(32) })
  ).json()) as Result<'press'>
  expect(refused.state).toBe('stale')
})

test('browser open feedback reports the request without claiming success or failure', () => {
  const effects = [
    { kind: 'copy', value: 'fixture', name: 'snippet', title: '', from: '', isCommand: false },
    { kind: 'open', value: 'https://example.com', name: 'guide', title: '', from: '', isCommand: false },
  ]
  const browser = formatLocal([1, 'session', 'i1', 'v', effects, ['', ''], false])
  expect(browser.failed).toBe(false)
  expect(browser.text).toContain('Copied snippet')
  expect(browser.text).toContain('Requested opening guide')
  expect(browser.text).not.toContain('Opened guide')
  const native = formatLocal([1, 'session', 'i1', 'v', effects, ['', ''], true])
  expect(native.text).toContain('Opened guide')
})

test('runtime-origin discovery returns the local origin on loopback and refuses foreign origins', async () => {
  const ok = await read('/assets/runtime-origin.json')
  expect(ok.status).toBe(200)
  expect(await ok.json()).toEqual({ origin })
  const forbidden = await read('/assets/runtime-origin.json', {
    headers: { origin: 'https://other.example' },
  })
  expect(forbidden.status).toBe(403)
})

test('Open previews shows the question’s page', async () => {
  const work = (await (await post('/api/local', request('Open previews'))).json()) as Result<'prepareLocal'>
  expect(work.effects).toHaveLength(1)
  expect(work.effects[0]).toMatchObject({ kind: 'preview', title: 'Previews', from: 'From Release planning' })
  const html = await (await framedPage(read, work.effects[0])).text()
  expect(html).toContain('Pinch')
  expect(html).toContain('Flick')
})

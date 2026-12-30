import { afterEach, beforeEach, expect, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Result } from '../app.contract'
import { SCOPE_ALL_ID } from '../view-limits'
import { VIEW_SCHEMA } from '../wire-schema'
import { framedPage, startFixture } from './fixture-server'

type Inbox = Result<'loadInbox'>
let fixture: Awaited<ReturnType<typeof startFixture>>
let all: Inbox

const post = (path: string, body: unknown) =>
  fixture.fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
const viewOf = async (session: string) =>
  (await (await fixture.fetch(`/api/view?schema=${VIEW_SCHEMA}&session=${session}`)).json()) as Inbox
const stepsOn = (row: Inbox['asks'][number] | undefined) =>
  row?.allActions
    .filter(({ command, icon }) => command === 'local' || ['run', 'copy', 'open'].includes(icon))
    .map(({ label, hotkey, disabled }) => ({ label, hotkey, disabled }))

function request(label: string, fileName = '') {
  const rows = [...all.asks, ...all.findings].filter(row => row.fileName === fileName)
  for (const row of rows) {
    const action = row.allActions.find(action => action.label === label)
    if (action) return { session: SCOPE_ALL_ID, key: action.key, row: row.id, version: row.version }
  }
  throw new Error(`All sessions has no ${label} button`)
}
const prepare = (label: string, fileName?: string) =>
  post('/api/local', { ...request(label, fileName), operation: 'a'.repeat(32) })
const openedText = async (label: string, fileName?: string) => {
  const work = (await (await prepare(label, fileName)).json()) as Result<'prepareLocal'>
  return (await framedPage(fixture.fetch, work.effects[0])).text()
}

beforeEach(async () => {
  fixture = await startFixture()
  all = await viewOf(SCOPE_ALL_ID)
})
afterEach(() => fixture.stop())

test('every row in All sessions offers the steps its own session page offers, in their order', () => {
  const own = [...fixture.view.asks, ...fixture.view.findings].filter(row => row.state === 'open')
  const offered = own.filter(row => stepsOn(row)?.length)
  expect(offered.map(row => row.kind)).toEqual(expect.arrayContaining(['question', 'task', 'finding']))
  expect(offered.flatMap(row => stepsOn(row)?.map(step => step.label))).toContain('Run calibration')
  for (const row of own) {
    const shown = [...all.asks, ...all.findings].find(({ id }) => id.endsWith(`/${row.id}`))
    expect(stepsOn(shown)).toEqual(stepsOn(row))
    expect(shown?.fileName).toBe(row.fileName)
  }
})

test("a file, a question's previews, a finding's file and a link open from All sessions", async () => {
  expect(await openedText('Open sample-note.txt')).toContain('A private fixture note.')
  expect(await openedText('Open previews')).toContain('Pinch')
  expect(await openedText('Open file', 'sample-finding.txt:42')).toContain('A private fixture finding.')
  const link = (await (await prepare('Open pairing guide')).json()) as Result<'prepareLocal'>
  expect(link.effects.map(effect => effect.value)).toEqual(['https://example.com/inbox-check'])
})

test('the iPhone’s viewer is told why it cannot show a file that is not a picture or a PDF', async () => {
  const answer = await post('/api/file', request('Open sample-note.txt'))
  expect([answer.status, await answer.json()]).toEqual([400, { error: 'This file isn’t a picture or a PDF.' }])
})

test('All sessions gives the client no file path', () => {
  expect(JSON.stringify(all)).not.toContain(fixture.root)
})

test('a file button in All sessions is refused for another row, another version, another scope and as a press', async () => {
  const valid = { ...request('Open sample-note.txt'), operation: 'a'.repeat(32) }
  const otherRow = all.asks.find(row => row.id !== valid.row)
  for (const invalid of [
    { ...valid, row: otherRow?.id },
    { ...valid, version: valid.version.replace(/[a-f0-9]{64}$/, '0'.repeat(64)) },
    { ...valid, session: fixture.session },
    { ...valid, session: `scope:fleet:${fixture.session}` },
    { ...valid, path: join(fixture.root, 'state.json') },
  ])
    for (const path of ['/api/local', '/api/file']) expect((await post(path, invalid)).status).toBe(400)
  const press = { session: SCOPE_ALL_ID, key: valid.key, operation: 'b'.repeat(32), text: '', shownSince: 0 }
  expect(await (await post('/api/press', press)).json()).toMatchObject({ state: 'refused' })
})

test('a file button drawn before its row changed opens nothing', async () => {
  const drawn = { ...request('Open sample-note.txt'), operation: 'c'.repeat(32) }
  await writeFile(join(fixture.root, 'sample-other.txt'), 'A file the row did not offer when it was drawn.')
  const offersOther = async () =>
    (await viewOf(fixture.session)).asks.some(row =>
      row.allActions.some(({ label }) => label === 'Open sample-other.txt'),
    )
  const giveUpAt = Date.now() + 4_000
  while (!(await offersOther())) {
    if (Date.now() > giveUpAt) throw new Error('The row never offered the other file.')
    await Bun.sleep(25)
  }
  expect((await post('/api/local', drawn)).status).toBe(400)
})

test('Run pressed from All sessions goes to the row’s own session', async () => {
  const { key, row } = request('Run calibration')
  const press = { session: SCOPE_ALL_ID, key, operation: 'd'.repeat(32), text: '', shownSince: 0 }
  expect(await (await post('/api/press', press)).json()).toMatchObject({ ok: true, state: 'submitted' })
  const pressed = async () =>
    (await viewOf(fixture.session)).asks.find(({ id }) => row.endsWith(`/${id}`))?.feedback ?? ''
  const giveUpAt = Date.now() + 4_000
  while ((await pressed()) === '') {
    if (Date.now() > giveUpAt) throw new Error('The session never took the press.')
    await Bun.sleep(25)
  }
  expect(await pressed()).toBe('Sending: Run calibration')
})

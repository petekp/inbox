import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { publishedSessionPath } from '../../core/remote/herdr'
import { readSession } from '../../core/remote/herdr-read'
import { applyPrPress } from '../../core/view/pr-tab'
import { SETTLED_MS } from '../../core/view/timing'
import { keepOnlyListed, listedSession, readListedSession } from '../bridge/listed-session'
import { fixtureSession } from '../tools/fixture-state'
import { openedBrowser } from './fixture-server'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const KEPT_AFTER_MS = 1100
const SESSION = '11111111-1111-4111-8111-111111111111'

type Entry = { session: string; state: string; asks: number; fresh: boolean }

let root = ''
let file = ''
let origin = ''
let cookie = ''
let helper: ReturnType<typeof Bun.spawn> | undefined

const published = () => ({
  ...{ format: 1, host: 'claude-code', agent: 'Claude', sessionId: SESSION, terminal: 't1' },
  ...{ writtenAt: Date.now(), remoteProtocol: 2, session: fixtureSession(Date.now()) },
})
const waiting = () => {
  const text = published()
  text.session.presence.isTurnRunning = false
  return text
}
const terminal = (state: string) => ({
  ...{ address: 't1', state: 'live', foreground: { argv: ['claude'] }, status: { app: 'claude-code', state } },
  labels: { 'inbox.session': SESSION, 'inbox.title': 'Release planning' },
})
const listTerminals = (terminals: object[]) => writeFile(join(root, 'terminals.json'), JSON.stringify(terminals))

async function publish(text: string, times?: { atime: Date; mtime: Date }) {
  await writeFile(file + '.next', text)
  if (times) await utimes(file + '.next', times.atime, times.mtime)
  await rename(file + '.next', file)
}

async function listed(): Promise<Entry> {
  const response = await fetch(origin + '/api/sessions', { headers: { cookie } })
  const { entries } = (await response.json()) as { entries: Entry[] }
  const entry = entries.find(e => e.session === SESSION)
  if (!entry) throw new Error('the session is not listed')
  return entry
}

async function keptList(): Promise<Entry> {
  await Bun.sleep(KEPT_AFTER_MS)
  await listed()
  return listed()
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'inbox-listed-session-'))
  const appHome = join(root, 'app-home')
  file = publishedSessionPath(appHome, SESSION)
  await mkdir(dirname(file), { recursive: true })
  await listTerminals([terminal('done')])
  await publish(JSON.stringify(waiting()))
  await writeFile(
    join(root, 'session-connection.json'),
    JSON.stringify({ session: SESSION, terminal: 't1', socket: join(root, 'core.sock'), appHome }),
  )
  await writeFile(
    join(root, 'hc'),
    `#!${process.execPath}
const request = JSON.parse(await Bun.stdin.text())
const terminals = await Bun.file(${JSON.stringify(join(root, 'terminals.json'))}).json()
const result = request.method === 'terminal.list' ? { terminals } : { machines: [] }
console.log(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }))
`,
  )
  await chmod(join(root, 'hc'), 0o700)
  const reserved = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') })
  const port = String(reserved.port)
  reserved.stop(true)
  origin = 'http://127.0.0.1:' + port
  helper = Bun.spawn([process.execPath, resolve(import.meta.dir, '../bridge/server.ts')], {
    env: {
      PATH: root + ':' + (process.env.PATH ?? '/usr/bin:/bin'),
      XDG_STATE_HOME: join(root, 'state-home'),
      INBOX_RUNTIME_ROOT: root,
      INBOX_PORT: port,
      INBOX_DIST: join(root, 'unused-dist'),
      INBOX_EXPERIMENTAL_PROTOCOL: '2',
    },
    stdout: 'ignore',
    stderr: 'ignore',
  })
  for (let attempt = 0; attempt < 200; attempt++) {
    const isUp = await fetch(origin + '/api/sessions').then(
      () => true,
      () => false,
    )
    if (isUp) {
      cookie = await openedBrowser(origin, root)
      return
    }
    await Bun.sleep(25)
  }
  throw new Error('The helper did not start.')
}, 30000)
afterAll(async () => {
  helper?.kill()
  await helper?.exited
  await rm(root, { recursive: true, force: true })
})

const stop = {
  ...{ kind: 'api-error' as const, apiError: { cause: 'overloaded' as const, text: null }, detail: 'overloaded_error' },
  ...{ resets: null, at: 1 },
}

test('the next list shows a stop and answered asks that a session published since the last one', async () => {
  const original = waiting()
  await publish(JSON.stringify(original))
  const before = await keptList()
  expect(before.asks).toBeGreaterThan(0)
  await publish(JSON.stringify({ ...original, session: { ...original.session, stop } }))
  expect((await listed()).asks).toBe(before.asks + 1)
  await keptList()
  const answered = { ...original.session, ledger: { ...original.session.ledger, items: [] } }
  await publish(JSON.stringify({ ...original, session: answered }))
  expect((await listed()).asks).toBe(0)
}, 15000)

test('the next list shows a file replaced by one of the same size and modified time', async () => {
  const original = waiting()
  const changed = JSON.stringify({ ...original, session: { ...original.session, stop } })
  const times = { atime: new Date(HOUR_MS), mtime: new Date(HOUR_MS) }
  await publish(JSON.stringify(original).padEnd(changed.length), times)
  const before = await keptList()
  const kept = await stat(file)
  await publish(changed, times)
  const replaced = await stat(file)
  expect([replaced.size, replaced.mtimeMs]).toEqual([kept.size, kept.mtimeMs])
  await Bun.sleep(KEPT_AFTER_MS)
  expect((await listed()).asks).toBe(before.asks + 1)
}, 15000)

test('the next list shows an agent that waits, and a session that ended, while its file stays the same', async () => {
  await publish(JSON.stringify(waiting()))
  const before = await keptList()
  expect(before.state).toBe('active')
  await listTerminals([terminal('blocked')])
  expect((await listed()).state).toBe('waiting')
  await listTerminals([])
  expect(await listed()).toMatchObject({ state: 'ended', fresh: false })
  await listTerminals([terminal('done')])
  expect(await listed()).toEqual(before)
}, 15000)

test('the next list shows a session whose file is gone, then the file that came back', async () => {
  await publish(JSON.stringify(waiting()))
  const before = await keptList()
  await rm(file)
  expect(await listed()).toMatchObject({ state: 'unavailable', fresh: false })
  const returned = waiting()
  await publish(JSON.stringify({ ...returned, session: { ...returned.session, stop } }))
  expect(await listed()).toMatchObject({ state: 'active', asks: before.asks + 1 })
}, 15000)

test('an unchanged session is worked out once, until the list no longer names it', async () => {
  await publish(JSON.stringify(waiting()))
  await Bun.sleep(KEPT_AFTER_MS)
  const binding = {
    source: 'demo' as const,
    session: SESSION,
    terminal: 't1',
    socket: join(root, 'core.sock'),
    appHome: join(root, 'app-home'),
  }
  const first = await readListedSession('listed', binding)
  keepOnlyListed(new Set(['listed']))
  expect(await readListedSession('listed', binding)).toBe(first)
  keepOnlyListed(new Set())
  const again = await readListedSession('listed', binding)
  expect(again).not.toBe(first)
  expect(again).toEqual(first)
}, 15000)

test('what the list keeps of a session holds at any later time', () => {
  const at = Date.now()
  const { session, ...envelope } = published()
  const turnsStarted = session.presence.turnsStarted
  const pressed = { kind: 'handoff' as const, text: 'Pressed', at, turnsStarted }
  const [compared, opened, answered, ...items] = session.ledger.items
  const [fixed] = session.ledger.findings
  const merged = Object.values(session.prViews.views).find(pr => pr.mergeable === 'CONFLICTING')
  const ready = Object.values(session.prViews.views).find(pr => pr.reviewDecision === 'APPROVED')
  if (!compared || !opened || !answered || !fixed || !merged || !ready)
    throw new Error('the fixture session has too few rows')
  const held = { state: 'held' as const, message: 'Tap', until: at + SETTLED_MS, by: null }
  const lastActions = {
    ...session.lastActions,
    [compared.id]: { ...pressed, action: 'compare' },
    [opened.id]: { ...pressed, action: 'step-0', result: { state: 'pending' as const, at, parts: [] } },
    [answered.id]: { ...pressed, kind: 'mark' as const, action: 'answer', delivery: held },
    [fixed.id]: { ...pressed, action: 'address', delivery: { state: 'queued' as const, message: 'Fix' } },
  }
  const { id, kind, ask } = answered
  const closed = [
    { id, kind, ask, outcome: 'Tap', how: 'answered' as const, at, item: answered },
    ...session.ledger.closed,
  ]
  const ledger = { ...session.ledger, items: [compared, opened, ...items], closed }
  const views = { ...session.prViews.views, [merged.ref]: { ...merged, state: 'MERGED' } }
  const prViews = { ...session.prViews, views, branchRef: null }
  const settled = applyPrPress(
    ledger,
    prViews,
    lastActions,
    { action: 'pr-dismiss', ref: merged.ref },
    { now: at, turnsStarted, holdMs: SETTLED_MS },
  )
  if ('stale' in settled) throw new Error('the merged PR is not on the tab')
  const changed = { ...session, prViews, ledger: settled.ledger, lastActions: { ...lastActions, ...settled.lasts } }
  const read = readSession(JSON.stringify({ ...envelope, session: changed }))
  if (read.is !== 'read') throw new Error('the fixture session could not be read')
  const now = listedSession(read, at)
  expect(now.counts.asks).toBeGreaterThan(0)
  for (const later of [SETTLED_MS, MINUTE_MS, 10 * MINUTE_MS, HOUR_MS, 25 * HOUR_MS, 8 * 24 * HOUR_MS])
    expect(listedSession(read, at + later)).toEqual(now)
})

test('a request with no device key is refused while the list is kept', async () => {
  await publish(JSON.stringify(waiting()))
  await keptList()
  expect((await fetch(origin + '/api/sessions')).status).toBe(403)
}, 15000)

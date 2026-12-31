import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sessionKeyOf, type SessionSummary, type SummaryFinding } from '../../core/domain/session-tree'
import { localStateFolder, localSummaryPath, writeLocalSummary } from '../../core/remote/local-provider'
import { nodePublishFiles } from '../../node-host/atomic-write'
import { federatedScopedView } from '../bridge/opened-fleet'
import { sameFindingsText } from '../../core/view/same-findings'
import { SameFinds } from '../bridge/same-finds'
import { SCOPE_ALL_ID } from '../view-limits'

const folders: string[] = []
const newFolder = () => {
  const folder = mkdtempSync(join(tmpdir(), 'same-finds-'))
  folders.push(folder)
  return folder
}

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

const finding = (id: string, title: string, path = 'src/import/retry.ts'): SummaryFinding => ({
  ...{ id, kind: 'issue', title, detail: null, path, at: 1, rowVersion: null },
})

const session = (sessionId: string, parent: string | null, findings: SummaryFinding[]): SessionSummary => ({
  ...{ format: 1, sessionKey: sessionKeyOf('local', 'local', sessionId), sessionId, provider: 'local' },
  ...{ client: 'claude-code', host: 'local', name: sessionId, project: '/repo/shop', agent: 'Claude' },
  ...{ role: parent === null ? 'coordinator' : 'delegate', nativeParentKey: null },
  explicitParentKey: parent === null ? null : sessionKeyOf('local', 'local', parent),
  ...{ state: 'idle', writtenAt: Date.now(), pid: process.pid, goal: null, head: null },
  ...{ isTurnRunning: false, isStopped: false, stopReason: null },
  counts: { needsYou: 0, findings: findings.length, prs: 0 },
  ...{ asks: [], findings, prs: [], delegates: [], unreachableSince: null, unreachableWhy: null },
  capabilities: { canFocus: false, remoteActions: ['address', 'dismiss'] },
})

const LEAD = finding('f1', 'The import page retry button sends a file twice when pressed')
const COPY = finding('f7', 'The retry button on the import page sends the file twice')

const read = (summaries: SessionSummary[]) => ({ summaries, unread: [], uncertain: [] })
const handledIds = (pairs: Awaited<ReturnType<SameFinds['after']>>) =>
  pairs.map(({ upper, lower, isHandled }) => [upper.id, lower.id, isHandled])

test('All shows a fault two sessions recorded once, and not again once the upper one is reworded and closed', async () => {
  const state = localStateFolder(process.env)
  if (state === null) throw new Error('the test environment gives no state folder')
  const files = { ...nodePublishFiles, read: (path: string) => readFile(path, 'utf8') }
  const publish = (summary: SessionSummary) => writeLocalSummary(files, state, summary)
  const all = async () => {
    const view = await federatedScopedView({
      ...{ scopeId: SCOPE_ALL_ID, mode: 'desktop', herdrEntries: new Map(), metaById: new Map(), terminals: [] },
    })
    return { titles: view.findings.map(row => row.title), badge: view.findsBadge }
  }

  try {
    await publish(session('lead', null, [LEAD]))
    await publish(session('worker', 'lead', [COPY]))
    expect(await all()).toEqual({ titles: [LEAD.title], badge: '1' })

    const reworded = finding('f1', 'Uploads need an idempotency key', 'src/upload/key.ts')
    await publish(session('lead', null, [reworded]))
    expect(await all()).toEqual({ titles: [reworded.title], badge: '1' })

    await publish(session('lead', null, []))
    expect(await all()).toEqual({ titles: [], badge: '' })
  } finally {
    for (const id of ['lead', 'worker']) rmSync(localSummaryPath(state, 'claude-code', id), { force: true })
  }
})

test('a restarted helper still knows a pair whose words changed', async () => {
  const file = join(newFolder(), 'same-finds.json')
  await new SameFinds(file).after(read([session('lead', null, [LEAD]), session('worker', 'lead', [COPY])]), [], 1)
  const reworded = finding('f1', 'Uploads need an idempotency key', 'src/upload/key.ts')
  const pairs = await new SameFinds(file).after(
    read([session('lead', null, [reworded]), session('worker', 'lead', [COPY])]),
    [],
    2,
  )

  expect(handledIds(pairs)).toEqual([['f1', 'f7', false]])
})

test('a pair the Herdr look found counts here too, and its file is left as it is', async () => {
  const home = newFolder()
  const herdr = join(home, 'inbox', 'finds', 'same.json')
  mkdirSync(join(home, 'inbox', 'finds'), { recursive: true })
  await new SameFinds(herdr).after(read([session('lead', null, [LEAD]), session('worker', 'lead', [COPY])]), [], 1)
  const text = readFileSync(herdr, 'utf8')
  const pairs = await new SameFinds(join(newFolder(), 'same-finds.json')).after(
    read([session('lead', null, []), session('worker', 'lead', [COPY])]),
    [home],
    2,
  )

  expect(handledIds(pairs)).toEqual([['f1', 'f7', true]])
  expect(readFileSync(herdr, 'utf8')).toBe(text)
})

test('a file another version wrote is not replaced', async () => {
  const file = join(newFolder(), 'same-finds.json')
  const text = JSON.stringify({ format: 99, pairs: [] })
  writeFileSync(file, text)
  await new SameFinds(file).after(read([session('lead', null, [LEAD]), session('worker', 'lead', [COPY])]), [], 1)

  expect(readFileSync(file, 'utf8')).toBe(text)
})

test('a fault recorded again in a session that ended shows as the row below, until that one is closed', async () => {
  const state = localStateFolder(process.env)
  if (state === null) throw new Error('the test environment gives no state folder')
  const files = { ...nodePublishFiles, read: (path: string) => readFile(path, 'utf8') }
  const home = newFolder()
  const lead = { sessionKey: sessionKeyOf('herdr', 'local', 'harbor'), at: 1 }
  const lower = { sessionKey: sessionKeyOf('local', 'local', 'ferry'), id: 'f7', at: 1 }
  const seen = { foundAt: 1, changedAt: 1, seenAt: Date.now() }
  mkdirSync(join(home, 'inbox', 'finds'), { recursive: true })
  writeFileSync(
    join(home, 'inbox', 'finds', 'same.json'),
    sameFindingsText([
      { upper: { ...lead, id: 'f1' }, lower, isCertain: true, isHandled: true, ...seen },
      { upper: { ...lead, id: 'f2' }, lower, isCertain: false, isHandled: false, ...seen },
    ]),
  )
  const binding = { source: 'herdr' as const, socket: 's', appHome: home, session: 'harbor', terminal: 't-harbor' }
  const entry = {
    ...{ id: 'harbor', session: 'harbor', name: 'harbor', project: 'shop', location: 'local', host: 'local' },
    ...{ agent: 'Claude', state: 'ended' as const, reason: '', asks: 0, attention: '', fresh: false, readOnly: true },
  }
  const titles = async (findings: SummaryFinding[]) => {
    await writeLocalSummary(files, state, session('ferry', null, findings))
    const view = await federatedScopedView({
      ...{ scopeId: SCOPE_ALL_ID, mode: 'desktop', metaById: new Map(), terminals: [] },
      herdrEntries: new Map([['harbor', { binding, entry, hasInbox: true }]]),
    })
    return view.findings.map(row => row.title)
  }

  try {
    expect(await titles([COPY])).toEqual([COPY.title])
    expect(await titles([])).toEqual([])
  } finally {
    rmSync(localSummaryPath(state, 'claude-code', 'ferry'), { force: true })
  }
})

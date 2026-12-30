import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { emptySession } from '../../core/view/session-files'
import { sameFindingsFrom } from '../../core/view/same-findings'
import { SETTLED_MS } from '../../core/view/timing'
import type { Finding } from '../../types'
import type { SameIo } from '../src/same-finds'
import { scopedViewOf, sessionsAt } from '../src/scope'
import { SessionStore } from '../src/session-store'
import {
  HERE,
  LEAD,
  SAME_ID,
  WORKER,
  type Agent,
  type Panel,
  buttonOf,
  found,
  goTo,
  later,
  now,
  openedOn,
  pageRow,
  paintPage,
  pathOf,
  scopedRow,
  startedAfresh,
  terminalOf,
  toTab,
} from './agents'
import { AGENT } from './fixtures'
import { allOf, openPanel, sessionFiles, setExtraTerminals, takenFiles } from './gpui-stand-in'

const PATH = '/app/inbox/finds/same.json'
const SHARED = { folder: '/work/shop', branch: null, repo: 'demo/shop' }
const COPY = scopedRow(WORKER, 'f7')
const OWN = pageRow('f1')
const files = new Map<string, string>()

let recordedAt = 0

beforeEach(() => {
  startedAfresh()
  recordedAt = now() - 60_000
  files.clear()
  takenFiles.clear()
})

const io: SameIo = {
  path: () => PATH,
  read: async path => files.get(path) ?? null,
  make: async path => {
    if (!files.has(path)) files.set(path, '')
    return true
  },
  write: async (path, text, expected) => {
    if (files.get(path) !== expected) throw new Error('the file changed')
    files.set(path, text)
  },
}

const finding = (id: string, title: string, path = 'src/import/retry.ts'): Finding => ({
  id,
  kind: 'issue',
  title,
  detail: 'The server keeps both.',
  path,
  at: recordedAt,
})

const LEADS = () => finding('f1', 'The import page retry button sends a file twice when pressed')
const COPIED = () => finding('f7', 'The retry button on the import page sends the file twice')

function save(a: Agent, findings: Finding[], state: { isReadFailed?: true } = {}) {
  const session = emptySession()
  const from = {
    host: 'claude-code' as const,
    agent: AGENT,
    sessionId: a.id,
    terminal: a.address.replace(/^.*\//, ''),
    writtenAt: now(),
    remoteActions: REMOTE_ACTIONS,
    ...state,
  }
  const saved = { ...session, place: SHARED, ledger: { ...session.ledger, findings } }
  sessionFiles.set(pathOf(a), JSON.stringify(herdrEnvelope(from, saved)))
}

async function read(panel: Panel) {
  await panel.panel.scopes.readAfterPress(panel.cx as never)
  await panel.settle()
  later(1_000)
  panel.paint()
}

async function opened(lead: Finding[], worker: Finding[], store = new SessionStore(null, io)): Promise<Panel> {
  const panel = await openedOn(LEAD, () => openPanel(undefined, store))
  for (const a of [HERE, SAME_ID]) save(a, [])
  save(LEAD, lead)
  save(WORKER, worker)
  await read(panel)
  toTab(panel, 'findings')
  return panel
}

const rowsOn = (panel: Panel) => {
  panel.paint()
  return panel.panel.blocks.flatMap(b => (b.kind === 'row' ? [`row ${b.id}`] : []))
}
const countOn = (panel: Panel) => allOf(found(paintPage(panel), 'tab findings')).flatMap(n => n.text ?? [])

const onAll = (panel: Panel) =>
  scopedViewOf(sessionsAt(panel.panel.scopes.provider, null, now()), { kind: 'all' }).findings.map(r => r.finding.id)

async function saved(panel: Panel, store: SessionStore) {
  store.same.save(panel.cx as never)
  await panel.settle()
}

test('a fault that a coordinator and its session both recorded is one row and counts once', async () => {
  const panel = await opened([], [COPIED()])
  expect(rowsOn(panel)).toEqual([COPY])

  save(LEAD, [LEADS()])
  await read(panel)
  expect(rowsOn(panel)).toEqual([OWN])
  expect(countOn(panel)).toEqual(['Finds', '1'])

  await goTo(panel, WORKER)
  toTab(panel, 'findings')
  expect(rowsOn(panel)).toEqual([pageRow('f7')])
})

test('two faults in one file stay two rows', async () => {
  const other = finding('f8', 'The import page keeps its spinner after a failed upload')
  const panel = await opened([LEADS()], [other])

  expect(rowsOn(panel)).toEqual([OWN, scopedRow(WORKER, 'f8')])
  expect(countOn(panel)).toEqual(['Finds', '2'])
})

for (const label of ['Fix', 'Dismiss'])
  test(`${label} on the coordinator's row brings no copy in its place`, async () => {
    const panel = await opened([LEADS()], [COPIED()])
    panel.click(buttonOf(panel, OWN, label))
    await panel.settle()
    await read(panel)

    expect(rowsOn(panel)).not.toContain(COPY)
    save(LEAD, [])
    await read(panel)
    later(SETTLED_MS)
    await read(panel)
    expect(rowsOn(panel)).not.toContain(COPY)
    expect(countOn(panel)).not.toContain('1')
  })

test('the copy shows while the coordinator could not read its saved inbox, and goes once it could', async () => {
  const panel = await opened([LEADS()], [COPIED()])
  save(LEAD, [], { isReadFailed: true })
  await read(panel)
  expect(rowsOn(panel)).toContain(COPY)

  save(LEAD, [LEADS()])
  await read(panel)
  expect(rowsOn(panel)).toEqual([OWN])
})

test('the copy shows once the coordinator ended with its row open, when a read found its file gone before its label', async () => {
  const panel = await opened([LEADS()], [COPIED()])
  sessionFiles.delete(pathOf(LEAD))
  takenFiles.add(pathOf(LEAD).replace(/^here /, ''))
  await read(panel)
  await read(panel)
  expect(onAll(panel)).toEqual(['f7'])

  setExtraTerminals([SAME_ID, WORKER].map(a => terminalOf(a)))
  await read(panel)
  expect(onAll(panel)).toEqual(['f7'])
})

test('the copy shows while the coordinator has a file this build cannot read', async () => {
  const panel = await opened([LEADS()], [COPIED()])
  const { store } = panel.panel.scopes.provider
  sessionFiles.set(pathOf(LEAD), JSON.stringify({ format: 99 }))
  await read(panel)

  expect(store.same.pairs.map(pair => pair.isHandled)).toEqual([false])
})

test('a file of pairs another version wrote stays as it is', async () => {
  const text = JSON.stringify({ format: 99, pairs: [] })
  files.set(PATH, text)
  const store = new SessionStore(null, io)
  const panel = await opened([LEADS()], [COPIED()], store)
  await saved(panel, store)

  expect(rowsOn(panel)).toEqual([OWN])
  expect(files.get(PATH)).toBe(text)
})

test('a copy stays away after a restart, once the coordinator changed the words and file of its row and closed it', async () => {
  const store = new SessionStore(null, io)
  const panel = await opened([LEADS()], [COPIED()], store)
  save(LEAD, [finding('f1', 'Uploads need a request id', 'src/server/upload.ts')])
  await read(panel)
  expect(rowsOn(panel)).toEqual([OWN])
  await saved(panel, store)

  const next = await opened([], [COPIED()])
  expect(rowsOn(next)).toEqual([])
})

test('two apps that find different pairs keep both in the file', async () => {
  const [one, two] = [new SessionStore(null, io), new SessionStore(null, io)]
  const first = await opened([LEADS()], [COPIED()], one)
  const second = await opened([{ ...LEADS(), id: 'f2' }], [{ ...COPIED(), id: 'f9' }], two)
  await saved(first, one)
  await saved(second, two)

  const kept = sameFindingsFrom(files.get(PATH) ?? null) ?? []
  expect(kept.map(pair => pair.lower.id)).toEqual(expect.arrayContaining(['f7', 'f9']))
})

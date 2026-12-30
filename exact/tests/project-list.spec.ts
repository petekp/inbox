import { afterEach, expect, setSystemTime, test } from 'bun:test'
import { rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { sessionKeyOf, type SessionSummary, type SummaryAsk } from '../../core/domain/session-tree'
import { localStateFolder, localSummaryPath, writeLocalSummary } from '../../core/remote/local-provider'
import { SETTLED_MS } from '../../core/view/timing'
import { nodePublishFiles } from '../../node-host/atomic-write'
import { submitPress } from '../bridge/commands'
import { localCatalogId } from '../bridge/local-sessions'
import { federatedScopedView } from '../bridge/opened-fleet'
import { readSessions } from '../bridge/federation'
import { projectsForSession, projectsOnPage } from '../bridge/project-list'
import { SCOPE_ALL_ID } from '../view-limits'

const idOf = (name: string) => localCatalogId(sessionKeyOf('local', 'local', name))
const files = { ...nodePublishFiles, read: (path: string) => readFile(path, 'utf8') }
const published = new Set<string>()
const stateFolder = () => {
  const state = localStateFolder(process.env)
  if (state === null) throw new Error('the test environment gives no state folder')
  return state
}

afterEach(() => {
  setSystemTime()
  for (const name of published) rmSync(localSummaryPath(stateFolder(), 'claude-code', name), { force: true })
  published.clear()
})

const question = (title: string): SummaryAsk => ({
  ...{ id: 'i1', kind: 'question', title, context: null, why: null, at: 1, rowVersion: 'v1' },
  ...{ options: ['Harbor', 'Quay'], rec: 'Harbor', recReason: null, isDesignChoice: false, desktopOnly: false },
  ...{ holdsUp: [], actions: [] },
})

async function publish(name: string, changes: Partial<SessionSummary> = {}) {
  published.add(name)
  const asks = changes.asks ?? []
  await writeLocalSummary(files, stateFolder(), {
    ...{ format: 1, sessionKey: sessionKeyOf('local', 'local', name), sessionId: name, provider: 'local' },
    ...{ client: 'claude-code', host: 'local', name, project: '/code/' + name, agent: 'Claude', role: 'standalone' },
    ...{ nativeParentKey: null, explicitParentKey: null, state: 'idle', writtenAt: Date.now(), pid: process.pid },
    ...{ goal: null, head: null, isTurnRunning: false, isStopped: false, stopReason: null },
    counts: { needsYou: asks.length, findings: 0, prs: 0 },
    ...{ asks: [], findings: [], prs: [], delegates: [], unreachableSince: null, unreachableWhy: null },
    capabilities: { canFocus: false, remoteActions: ['address', 'dismiss'] },
    ...changes,
  })
}

const VIEWER = 'the-viewer-on-a-mac'
const listed = { herdrEntries: new Map(), metaById: new Map(), terminals: [] }
const all = (viewer: string, openRow = '') =>
  federatedScopedView({ ...listed, scopeId: SCOPE_ALL_ID, mode: 'desktop', viewer, openRow })

type Line = Awaited<ReturnType<typeof all>>['projects'][number]
const lineOf = (projects: readonly Line[], name: string): Line => {
  const line = projects.find(p => p.name === name)
  if (!line) throw new Error('No project named ' + name)
  return line
}
const rowOf = (line: Line) => {
  const [row] = line.rows
  if (!row) throw new Error('Nothing waits in ' + line.name)
  return row
}
const press = async (line: Line, label: string) => {
  const button = rowOf(line).actions.find(a => a.label === label)
  if (!button) throw new Error('No button named ' + label)
  return submitPress({
    operation: crypto.randomUUID().replaceAll('-', ''),
    key: button.key,
    text: '',
    session: SCOPE_ALL_ID,
    viewer: VIEWER,
    shownSince: 0,
  })
}

test('a project with a question comes first with its answers, and every other project opens its session', async () => {
  await publish('kiosk')
  await publish('ferry', { asks: [question('Which pier?')] })
  const { projects } = await all('reader')

  expect(projects.map(p => p.name)).toEqual(['ferry', 'kiosk'])
  expect(lineOf(projects, 'ferry')).toMatchObject({ words: 'Which pier?', mark: '?', isOneLine: false })
  expect(rowOf(lineOf(projects, 'ferry')).options.length).toBe(2)
  expect(lineOf(projects, 'kiosk')).toMatchObject({ isQuiet: true, rows: [], opens: idOf('kiosk') })
})

test('Not now leaves the question in place with Undo, which brings it back, and later takes it off the list', async () => {
  await publish('ferry', { asks: [question('Which pier?')] })
  expect(await press(lineOf((await all(VIEWER)).projects, 'ferry'), 'Not now')).toMatchObject({ state: 'confirmed' })
  const settled = lineOf((await all(VIEWER)).projects, 'ferry')
  expect(rowOf(settled)).toMatchObject({ state: 'settled', options: [] })

  await press(settled, 'Undo')
  const back = lineOf((await all(VIEWER)).projects, 'ferry')
  expect(rowOf(back).state).not.toBe('settled')

  await press(back, 'Not now')
  setSystemTime(Date.now() + SETTLED_MS)
  expect(lineOf((await all(VIEWER)).projects, 'ferry')).toMatchObject({ words: 'Idle', rows: [] })
})

test('a project keeps its place on a device that is looking, and leads on one that opens the page', async () => {
  await publish('ferry', { asks: [question('Which pier?')] })
  await publish('kiosk')
  await all('looking')
  await publish('kiosk', { asks: [question('Which door?')], writtenAt: Date.now() + 1 })
  await publish('ferry')

  expect((await all('looking')).projects.map(p => p.name)).toEqual(['ferry', 'kiosk'])
  expect((await all('opening')).projects.map(p => p.name)).toEqual(['kiosk', 'ferry'])
})

test('while a device looks, a new project comes last and one whose session ended stays, with nothing to open', async () => {
  await publish('ferry', { asks: [question('Which pier?')] })
  await publish('kiosk')
  await all('staying')
  await publish('ferry', { state: 'ended' })
  await publish('dock', { asks: [question('Which crane?')] })
  const { projects } = await all('staying')

  expect(projects.map(p => p.name)).toEqual(['ferry', 'kiosk', 'dock'])
  expect(lineOf(projects, 'ferry')).toMatchObject({ words: 'Ended', opens: '', rows: [], isQuiet: true })
  expect(projects.map(p => p.startsGroup)).toEqual([false, true, true])
})

test('a list is sorted again for 3 seconds while a session is unread, then holds its order without it', async () => {
  const drawn = async (viewer: string, now: number) => {
    const read = { ...(await readSessions(listed, now)), unreadSessionKeys: [sessionKeyOf('herdr', 'far', 's1')] }
    const { projects } = await projectsOnPage(read, null, { id: SCOPE_ALL_ID, viewer, openRow: '' }, now)
    return projects.map(p => p.name)
  }
  const start = Date.now()
  await publish('ferry', { asks: [question('Which pier?')] })
  await publish('kiosk')
  expect(await drawn('waiting', start)).toEqual(['ferry', 'kiosk'])
  await publish('ferry')
  await publish('kiosk', { asks: [question('Which door?')] })

  expect(await drawn('waiting', start + 2_000)).toEqual(['kiosk', 'ferry'])
  await publish('ferry', { asks: [question('Which pier?')] })
  await publish('kiosk')
  expect(await drawn('waiting', start + 3_000)).toEqual(['kiosk', 'ferry'])
})

test('a session’s own page lists the other projects, under a heading about that session', async () => {
  await publish('ferry', { asks: [question('Which pier?')] })
  await publish('kiosk')
  const page = { id: idOf('kiosk'), viewer: 'reader', openRow: '' }
  const found = await projectsForSession(page, async () => listed)

  expect(found?.isOverList).toBe(true)
  expect(found?.projects.map(p => [p.name, p.opens])).toEqual([
    ['ferry', idOf('ferry')],
    ['kiosk', page.id],
  ])
})

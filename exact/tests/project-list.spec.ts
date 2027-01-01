import { afterEach, expect, setSystemTime, test } from 'bun:test'
import { rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { sessionKeyOf, type SessionSummary, type SummaryAsk } from '../../core/domain/session-tree'
import { localStateFolder, localSummaryPath, writeLocalSummary } from '../../core/remote/local-provider'
import { FOLD_QUIET_MS, SETTLED_MS } from '../../core/view/timing'
import { nodePublishFiles } from '../../node-host/atomic-write'
import { submitPress } from '../bridge/commands'
import { localCatalogId } from '../bridge/local-sessions'
import { federatedScopedView } from '../bridge/opened-fleet'
import { readSessions } from '../bridge/federation'
import { projectsForSession, projectsOnPage } from '../bridge/project-list'
import { bridgePutAway } from '../bridge/put-away'
import { sentProjects } from '../bridge/sent-projects'
import { latestSessions, namedFromSession, noteSessionPress } from '../bridge/sessions-read'
import { heartbeat } from '../bridge/viewers'
import { knownProjects, knownVersions, withKnownProjects } from '../client-projects'
import { SCOPE_ALL_ID } from '../view-limits'

const idOf = (name: string) => localCatalogId(sessionKeyOf('local', 'local', name))
const files = { ...nodePublishFiles, read: (path: string) => readFile(path, 'utf8') }
const published = new Set<string>()
const stateFolder = () => {
  const state = localStateFolder(process.env)
  if (state === null) throw new Error('the test environment gives no state folder')
  return state
}

afterEach(async () => {
  setSystemTime()
  await bridgePutAway.forget((await bridgePutAway.read()).map(r => r.id))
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
const wordsOf = (line: Line) => line.words.map(part => part.text).join('')
const press = async (line: Line, label: string, viewer = VIEWER) => {
  const button = rowOf(line).actions.find(a => a.label === label)
  if (!button) throw new Error('No button named ' + label)
  return submitPress({
    operation: crypto.randomUUID().replaceAll('-', ''),
    key: button.key,
    text: '',
    session: SCOPE_ALL_ID,
    viewer,
    shownSince: 0,
  })
}

const listOf = async (read: Awaited<ReturnType<typeof readSessions>>, viewer: string, now: number) =>
  (await projectsOnPage(read, null, { id: SCOPE_ALL_ID, viewer, openRow: '' }, now)).list()
const namesFrom = async (...of: Parameters<typeof listOf>) => (await listOf(...of)).projects.map(p => p.name)

test('only the projects with something waiting are listed, each with its answers', async () => {
  await publish('kiosk')
  await publish('ferry', { asks: [question('Which pier?')] })
  const { projects } = await all('reader')

  expect(projects.map(p => p.name)).toEqual(['ferry'])
  expect(lineOf(projects, 'ferry')).toMatchObject({ letter: 'F', icon: '', isUnread: false, opens: '' })
  expect(wordsOf(lineOf(projects, 'ferry'))).toBe('Which pier?')
  expect(rowOf(lineOf(projects, 'ferry')).options.length).toBe(2)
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
  expect((await all(VIEWER)).projects).toEqual([])
})

test('a question put away keeps its place, with the space of its Undo, while the device uses the list', async () => {
  await publish('ferry', { asks: [question('Which pier?')] })
  const start = Date.now()
  setSystemTime(start)
  await press(lineOf((await all('device-using-the-list')).projects, 'ferry'), 'Not now', 'device-using-the-list')
  const useAt = async (at: number) => {
    setSystemTime(at)
    await heartbeat({ session: SCOPE_ALL_ID, id: 'device-using-the-list', listActive: true })
  }
  await useAt(start + SETTLED_MS - 100)
  setSystemTime(start + SETTLED_MS + 1000)
  expect((await all('device-using-the-list')).projects.length).toBe(1)
  await useAt(start + SETTLED_MS + 1100)
  const held = rowOf(lineOf((await all('device-using-the-list')).projects, 'ferry'))
  expect(held.actions).toMatchObject([{ label: 'Undo', emphasis: 'spent', disabled: true }])
  setSystemTime(start + SETTLED_MS + 1100 + 2 * FOLD_QUIET_MS)
  expect((await all('device-using-the-list')).projects).toEqual([])
})

test('a project keeps its place on a device that is looking, and leads on one that opens the page', async () => {
  const later = (title: string) => ({ ...question(title), at: 2 })
  await publish('ferry', { asks: [question('Which pier?')] })
  await publish('kiosk', { asks: [later('Which door?')] })
  const first = (await all('looking')).projects.map(p => p.name)
  const [leading, following] = first
  if (!leading || !following) throw new Error('Two projects should be listed')
  await publish(leading, { asks: [question('Which pier?')] })
  await publish(following, { asks: [later('Which door?')] })

  expect((await all('looking')).projects.map(p => p.name)).toEqual(first)
  expect((await all('opening')).projects.map(p => p.name)).toEqual([following, leading])
})

test('while a device uses the list, a new project comes last and one whose session ended keeps its line, with nothing to open', async () => {
  await publish('ferry', { asks: [question('Which pier?')] })
  await publish('kiosk', { asks: [question('Which door?')] })
  const names = (await all('staying')).projects.map(p => p.name)
  await heartbeat({ session: SCOPE_ALL_ID, id: 'staying', listActive: true })
  await publish('ferry', { state: 'ended' })
  await publish('dock', { asks: [question('Which crane?')] })
  const { projects } = await all('staying')

  expect(projects.map(p => p.name)).toEqual([...names, 'dock'])
  expect(lineOf(projects, 'ferry')).toMatchObject({ opens: '', rows: [] })
  expect(wordsOf(lineOf(projects, 'ferry'))).toBe('Which pier?')
  setSystemTime(Date.now() + 2 * FOLD_QUIET_MS)
  expect((await all('staying')).projects.map(p => p.name)).toEqual(['kiosk', 'dock'])
})

test('a list is sorted again for 3 seconds while a session is unread, then holds its order without it', async () => {
  const drawn = async (viewer: string, now: number) => {
    const read = { ...(await readSessions(listed, now)), unreadSessionKeys: [sessionKeyOf('herdr', 'far', 's1')] }
    return namesFrom(read, viewer, now)
  }
  const start = Date.now()
  await publish('ferry', { asks: [question('Which pier?')] })
  expect(await drawn('waiting', start)).toEqual(['ferry'])
  await publish('ferry')
  await publish('kiosk', { asks: [question('Which door?')] })

  expect(await drawn('waiting', start + 2_000)).toEqual(['kiosk'])
  await publish('ferry', { asks: [question('Which pier?')] })
  await publish('kiosk', { asks: [{ ...question('Which door?'), at: 2 }] })
  expect(await drawn('waiting', start + 3_000)).toEqual(['kiosk', 'ferry'])
})

test('a session opened from All lists the other projects at once, and leaves its own out', async () => {
  setSystemTime(Date.now() + 30_000)
  await publish('ferry', { asks: [question('Which pier?')] })
  await publish('kiosk', { asks: [question('Which door?')] })
  await all('reader')
  const page = { id: idOf('kiosk'), viewer: 'reader', openRow: '' }
  const source = await projectsForSession(page, async () => listed)

  expect(source.isOfSession).toBe(true)
  expect(source.list()?.projects.map(p => p.name)).toEqual(['ferry'])
})

test('a session’s own page lists its helper that stopped at a prompt, with nothing to open, and another page opens the session', async () => {
  setSystemTime(Date.now() + 90_000)
  const docs = { name: 'Docs', status: 'blocked' as const, summary: null, ref: 'docs' }
  await publish('kiosk', { delegates: [docs] })
  await publish('ferry')
  const lineOn = async (name: string) => {
    const page = { id: idOf(name), viewer: 'reader-of-' + name, openRow: '' }
    const read = await readSessions(listed, Date.now())
    const { projects } = (await projectsOnPage(read, sessionKeyOf('local', 'local', name), page)).list()
    return lineOf(projects, 'kiosk')
  }

  expect(wordsOf(await lineOn('kiosk'))).toBe('Docs is blocked')
  expect((await lineOn('kiosk')).opens).toBe('')
  expect((await lineOn('ferry')).opens).toBe(idOf('kiosk'))
})

test('a page opened on an older read sorts again once a read from after the visit began has ended', async () => {
  const start = Date.now()
  await publish('ferry', { asks: [question('Which pier?')] })
  await publish('kiosk', { asks: [question('Which door?')] })
  const older = await readSessions(listed, start - 30_000)
  const before = await namesFrom(older, 'returning', start)
  const last = before.at(-1)
  if (!last) throw new Error('no project is listed')
  await publish(last, { asks: [{ ...question('Which crane?'), at: 2 }] })
  const newer = await readSessions(listed, start + 500)

  expect(await namesFrom(newer, 'returning', start + 1_000)).toEqual([last, ...before.slice(0, -1)])
})

test('a read from before Not now does not bring the question back', async () => {
  await publish('ferry')
  await publish('kiosk')
  const older = await readSessions(listed, Date.now() - 20_000)
  await publish('ferry', { asks: [question('Which pier?')] })
  await press(lineOf((await all(VIEWER)).projects, 'ferry'), 'Not now')
  await listOf(older, 'on-the-older-read', Date.now())
  setSystemTime(Date.now() + SETTLED_MS)

  expect((await all(VIEWER)).projects).toEqual([])
})

test('two devices on one page each keep their own open question, and either can put its own away', async () => {
  const older = question('Which pier?')
  const newer = { ...question('Which crane?'), id: 'i2', at: 2 }
  await publish('quay', { asks: [older] })
  const openRow = rowOf(lineOf((await all('the-first-device')).projects, 'quay')).id
  await publish('quay', { asks: [newer, older] })
  const onFirst = lineOf((await all('the-first-device', openRow)).projects, 'quay')
  const newerRow = openRow.replace('i1', 'i2')
  const onSecond = lineOf((await all('the-second-device', newerRow)).projects, 'quay')
  expect([rowOf(onFirst).title, rowOf(onSecond).title]).toEqual(['Which pier?', 'Which crane?'])

  expect(await press(onSecond, 'Not now', 'the-second-device')).toMatchObject({ state: 'confirmed' })
  expect(rowOf(lineOf((await all('the-first-device', openRow)).projects, 'quay'))).toMatchObject({
    id: openRow,
    state: 'open',
  })
  await all('the-second-device')
  expect(await press(onFirst, 'Not now', 'the-first-device')).toMatchObject({ state: 'confirmed' })
})

test('All lists the projects once a tab is empty, and then no tab says more than its heading', async () => {
  await publish('ferry', { asks: [question('Which pier?')] })
  const { projects, findsEmptyHint, prEmptyHint } = await all('reader')
  expect(projects.length).toBeGreaterThan(0)
  expect([findsEmptyHint, prEmptyHint]).toEqual(['', ''])
})

test('a page starts a read of the other sessions only to list them, and answers before it ends', async () => {
  setSystemTime(Date.now() + 60_000)
  let reads = 0
  const slow = Promise.withResolvers<typeof listed>()
  const readSlowly = () => {
    reads += 1
    return slow.promise
  }
  const source = await projectsForSession({ id: idOf('kiosk'), viewer: 'reader', openRow: '' }, readSlowly)
  expect(reads).toBe(0)
  source.list()
  expect(reads).toBe(1)
  slow.resolve(listed)
  await Bun.sleep(50)
})

test('a press on a session’s own page is followed by a new read of the sessions', async () => {
  setSystemTime(Date.now() + 120_000)
  let reads = 0
  const counted = async () => {
    reads += 1
    return listed
  }
  latestSessions(counted)
  await Bun.sleep(50)
  latestSessions(counted)
  expect(reads).toBe(1)
  setSystemTime(Date.now() + 1)
  await submitPress({
    ...{ operation: crypto.randomUUID().replaceAll('-', ''), key: 'a'.repeat(64), text: '' },
    ...{ session: idOf('kiosk'), viewer: VIEWER, shownSince: 0 },
  })
  latestSessions(counted)
  expect(reads).toBe(2)
})

test('a client gets each project once, and then only those that changed', async () => {
  await publish('ferry', { asks: [question('Which pier?')] })
  await publish('kiosk', { asks: [question('Which gate?')] })
  const read = async () => {
    const held = knownProjects(SCOPE_ALL_ID)
    const { projects } = await all('phone')
    const sent = sentProjects(projects, knownVersions(held))
    expect(withKnownProjects({ projects: JSON.parse(JSON.stringify(sent)) }, held)).toEqual({ projects })
    return sent.map(project => (typeof project === 'string' ? 'same' : project.line.name))
  }
  const start = Date.now()
  setSystemTime(start)
  const names = await read()
  expect(names.toSorted()).toEqual(['ferry', 'kiosk'])
  setSystemTime(start + 1_000)
  expect(await read()).toEqual(['same', 'same'])
  await publish('kiosk', { asks: [question('Which door?')], writtenAt: start + 1 })
  expect(await read()).toEqual(names.map(name => (name === 'kiosk' ? name : 'same')))
})

test('a page opened a minute after the last read lists the projects only from a new one', async () => {
  const start = Date.now() + 200_000
  setSystemTime(start)
  await publish('ferry', { asks: [question('Which pier?')] })
  await publish('kiosk')
  await all('reader')
  await publish('ferry')
  const slow = Promise.withResolvers<typeof listed>()
  const page = { id: idOf('kiosk'), viewer: 'returning-to-kiosk', openRow: '' }
  const source = await projectsForSession(page, () => slow.promise)
  setSystemTime(start + 60_000)
  expect(source.list()).toBeNull()
  slow.resolve(listed)
  await Bun.sleep(50)

  expect(source.list()?.projects).toEqual([])
})

test('once the computer’s clock was set back, a page lists the projects from a new read and keeps it as long as any', async () => {
  const start = Date.now()
  setSystemTime(start + 3_600_000)
  noteSessionPress()
  await publish('kiosk')
  await all('reader')
  setSystemTime(start)
  await publish('ferry', { asks: [question('Which pier?')] })
  await all('reader')
  const page = { id: idOf('kiosk'), viewer: 'reader-of-kiosk', openRow: '' }
  let reads = 0
  const source = await projectsForSession(page, async () => {
    reads += 1
    return listed
  })

  expect(source.list()?.projects.map(p => p.name)).toEqual(['ferry'])
  expect(reads).toBe(0)
})

test('a page whose ask names another session waits for the first read, but not for a computer that does not answer', async () => {
  setSystemTime(Date.now() + 400_000)
  await publish('kiosk')
  const slow = Promise.withResolvers<typeof listed>()
  const named = () => namedFromSession(idOf('kiosk'), () => slow.promise)
  expect(await named()).toBeNull()
  const waiting = named()
  slow.resolve(listed)
  expect(await waiting).not.toBeNull()
})

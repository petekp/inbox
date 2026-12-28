import { expect, test } from 'bun:test'

import { HERDR_FORMAT } from '../../core/remote/herdr'
import { CollapseSaves } from '../src/collapse'
import { fakeIo } from './queue-fixtures'
import { isSessionChange } from '../src/files'
import { readSession } from '../../core/remote/herdr-read'
import { dialogRowId } from '../../core/view/dialog-row'
import type { RowBlock } from '../src/blocks'
import type { Followed } from '../src/follow'
import { screenOf } from '../src/screen'
import { AGENT, demoEnvelopeText, lookPresses, uiOn } from './fixtures'

test('a published session reads back with its source and its rows', () => {
  const read = readSession(demoEnvelopeText())
  if (read.is !== 'read') throw new Error(`read as ${read.is}`)
  expect(read.envelope).toMatchObject({ host: 'claude-code', agent: AGENT, sessionId: 's1', terminal: 't1' })
  expect(read.session.ledger.items.length).toBeGreaterThan(0)
  expect(read.isTrimmed).toBe(false)
  expect(read.lastPress).toBeNull()
  expect(read.projectFolder).toBeNull()
})

function folding() {
  const jobs: Promise<void>[] = []
  const cx = {
    startTask: (run: () => Promise<void>) => {
      jobs.push(run())
    },
  }
  const saves = new CollapseSaves()
  const { io, files, woken } = fakeIo()
  const to = { appHome: '/app', sessionId: 's1' }
  const fold = async (read: Extract<ReturnType<typeof readSession>, { is: 'read' }>, isCollapsed = true, at = 1000) => {
    const row = read.session.ledger.items[0]?.id
    if (!row) throw new Error('Expected a question')
    saves.save({ io, homeKey: 's1', to, read, row, collapse: { isCollapsed, at } }, cx)
    await Promise.all(jobs)
  }
  const retry = async () => {
    saves.retry(cx)
    await Promise.all(jobs)
  }
  return { fold, retry, io, files, woken }
}

test('a session from a host that saves no collapsed rows reads with none collapsed, and the look writes no collapse file for it', async () => {
  const { session, ...envelope } = JSON.parse(demoEnvelopeText())
  const { collapsed: _collapsed, ...older } = session
  const read = readSession(JSON.stringify({ ...envelope, session: older }))
  if (read.is !== 'read') throw new Error(`read as ${read.is}`)
  expect(read.session.collapsed).toEqual({})
  const h = folding()
  await h.fold(read)
  expect(h.files.size).toBe(0)
})

test('a collapse made in the look for a host that saves collapses is written', async () => {
  const read = readSession(demoEnvelopeText())
  if (read.is !== 'read') throw new Error(`read as ${read.is}`)
  const h = folding()
  await h.fold(read)
  expect(h.files.size).toBe(1)
})

test('a refused fold retries, and an uncertain write already present only wakes its host', async () => {
  const read = readSession(demoEnvelopeText())
  if (read.is !== 'read') throw new Error('Expected a saved session')
  const h = folding()
  const write = h.io.write
  h.io.write = async () => 'temporarily unavailable'
  await h.fold(read)
  expect(h.files.size).toBe(0)
  h.io.write = async (path, text) => {
    await write(path, text)
    return { unsure: 'unreachable' }
  }
  await h.retry()
  h.io.write = async () => 'unexpected replacement'
  await h.retry()
  expect(h.woken).toHaveLength(1)
  expect(h.files.size).toBe(1)
})

test('an uncertain fold that the host may have consumed is never published again', async () => {
  const read = readSession(demoEnvelopeText())
  if (read.is !== 'read') throw new Error('Expected a saved session')
  const h = folding()
  const write = h.io.write
  h.io.write = async (path, text) => {
    await write(path, text)
    return { unsure: 'disconnected' }
  }
  await h.fold(read)
  h.files.clear()
  h.io.write = write
  await h.retry()
  expect([...h.files.values()]).toEqual([])
  expect(h.woken).toEqual([])
})

test('expanding a row during a slow collapse leaves it expanded', async () => {
  const read = readSession(demoEnvelopeText())
  if (read.is !== 'read') throw new Error('Expected a saved session')
  const h = folding()
  const wait = Promise.withResolvers<void>()
  const applied: boolean[] = []
  h.io.write = async (_path, text) => {
    const value = JSON.parse(text).collapse.isCollapsed
    if (value) await wait.promise
    applied.push(value)
    return null
  }
  const first = h.fold(read)
  const next = h.fold(read, false, 1001)
  wait.resolve()
  await Promise.all([first, next])
  expect(applied).toEqual([true, false])
})

test('a session the host trimmed to fit reads as trimmed', () => {
  const read = readSession(demoEnvelopeText({ trimmed: true }))
  expect(read.is === 'read' && read.isTrimmed).toBe(true)
})

test('a host’s running PR fetch reads back, and a file from a host that does not say reads as not fetching', () => {
  const fetching = readSession(demoEnvelopeText({ isFetchingPrs: true }))
  const older = readSession(demoEnvelopeText())
  if (fetching.is !== 'read' || older.is !== 'read') throw new Error('not read')
  expect(fetching.isFetchingPrs).toBe(true)
  expect(older.isFetchingPrs).toBe(false)
  expect(fetching.session).toEqual(older.session)
})

test('the project folder reads back when absolute, and a relative one reads as none', () => {
  const read = readSession(demoEnvelopeText({ projectFolder: '/work/app' }))
  expect(read.is === 'read' && read.projectFolder).toBe('/work/app')
  const relative = readSession(demoEnvelopeText({ projectFolder: 'work/app' }))
  expect(relative.is === 'read' && relative.projectFolder).toBeNull()
})

test('the host’s last press reads back, and one in an unknown shape reads as none', () => {
  const lastPress = { id: 'p1', outcome: 'stale' } as const
  const read = readSession(demoEnvelopeText({ lastPress }))
  expect(read.is === 'read' && read.lastPress).toEqual(lastPress)
  const odd = readSession(demoEnvelopeText({ lastPress: { id: 'p1', outcome: 'lost' } }))
  expect(odd.is === 'read' && odd.lastPress).toBeNull()
  const refused = { id: 'p1', outcome: 'refused', why: 'This press is too old to run. Nothing was sent.' } as const
  const readRefused = readSession(demoEnvelopeText({ lastPress: refused }))
  expect(readRefused.is === 'read' && readRefused.lastPress).toEqual(refused)
  const unexplained = readSession(demoEnvelopeText({ lastPress: { id: 'p1', outcome: 'refused' } }))
  expect(unexplained.is === 'read' && unexplained.lastPress).toBeNull()
})

test('no file reads as missing, and a file cut off mid-write reads as torn', () => {
  expect(readSession(null)).toEqual({ is: 'missing' })
  expect(readSession(demoEnvelopeText().slice(0, 40))).toEqual({ is: 'torn' })
})

test('a file from a newer host says its format, so the look can ask for an update', () => {
  expect(readSession(demoEnvelopeText({ format: HERDR_FORMAT + 1 }))).toEqual({ is: 'newer', format: HERDR_FORMAT + 1 })
})

test('a file without its source or its session is refused with the field it lacks', () => {
  expect(readSession(demoEnvelopeText({ agent: '' }))).toEqual({ is: 'refused', reason: 'no agent' })
  expect(readSession(demoEnvelopeText({ session: null }))).toEqual({ is: 'refused', reason: 'no session' })
  expect(readSession('[]')).toEqual({ is: 'refused', reason: 'not an object' })
  expect(readSession(demoEnvelopeText({ format: 0 }))).toEqual({ is: 'refused', reason: 'unknown format 0' })
})

test('the session rereads on a change to its own file or the whole folder, not on a host’s temporary file', () => {
  const folder = '/home/app/inbox/sessions'
  expect(isSessionChange([`${folder}/s1.json`], '/home/app', 's1')).toBe(true)
  expect(isSessionChange([folder], '/home/app', 's1')).toBe(true)
  expect(isSessionChange([`${folder}/s1.json.1731240000000-a1b2.tmp`], '/home/app', 's1')).toBe(false)
  expect(isSessionChange([`${folder}/s2.json`], '/home/app', 's1')).toBe(false)
})

const PERMISSION = { kind: 'permission', text: 'npm test' } as const

test('a published open dialog draws first in the Asks tab, with where to answer it, and counts in no badge', () => {
  const followed: Followed = {
    is: 'session',
    terminal: 't1',
    sessionId: 's1',
    machine: null,
    appHome: null,
    agent: 'Claude',
  }
  const screenWith = (overrides: Record<string, unknown>) => {
    const ui = uiOn('needsYou', { selected: dialogRowId(PERMISSION) })
    const read = readSession(demoEnvelopeText(overrides))
    const screen = screenOf(followed, read, ui, lookPresses(read))
    if (screen.is !== 'inbox') throw new Error('the demo file drew no inbox')

    return { tabs: screen.tabs, rows: screen.blocks.filter((b): b is RowBlock => b.kind === 'row') }
  }
  const without = screenWith({})
  const asking = screenWith({
    openDialog: 'permission',
    openDialogText: 'npm test',
    openDialogCommand: 'npm test -- --ci',
  })

  expect(asking.rows[0]).toMatchObject({ id: dialogRowId(PERMISSION), title: 'Allow npm test?', buttons: [] })
  expect(asking.rows[0]?.body.map(l => l.text)).toEqual([
    'npm test -\u{2060}- -\u{2060}-\u{2060}ci',
    `Answer in ${AGENT}'s dialog.`,
  ])
  expect(asking.rows.slice(1).map(r => r.id)).toEqual(without.rows.map(r => r.id))
  expect(asking.tabs).toEqual(without.tabs)
  expect(screenWith({ openDialog: 'question' }).rows[0]?.title).toBe(`${AGENT} is waiting for your answer`)
})

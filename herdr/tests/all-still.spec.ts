import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import {
  AT_SHELL,
  HERE,
  LEAD,
  SAME_ID,
  WORKER,
  bringNewRows,
  buttonOf,
  fileOf,
  folderOf,
  found,
  later,
  now,
  openedOn,
  openByName,
  pathOf,
  pressesSent,
  reread,
  scopedRow,
  startedAfresh,
  terminalOf,
  toAll,
  visitAllAgain,
  waitForLock,
  writeAsks,
  type Agent,
  type Panel,
} from './agents'
import {
  allOf,
  copyPlace,
  focusTerminal,
  hostTasks,
  openPanel,
  sessionFiles,
  setExtraTerminals,
  takenFiles,
  writtenFiles,
} from './gpui-stand-in'
import { pressFile } from '../../core/remote/herdr-press-file'
import { PRESS_GUARD_MS, SETTLED_MS } from '../../core/view/timing'

beforeEach(startedAfresh)

const linesOn = (panel: Panel) => {
  panel.paint()
  return panel.panel.blocks.map(b => `${b.kind} ${b.id}`)
}
const rowOn = (panel: Panel, a: Agent, id: string) => {
  panel.paint()
  return panel.panel.blocks.find(b => b.kind === 'row' && `row ${b.id}` === scopedRow(a, id))
}
const newRowsText = (panel: Panel) =>
  allOf(panel.paint())
    .flatMap(n => (n.id === 'button all-new-rows' ? allOf(n) : []))
    .map(n => n.text ?? '')
    .join('')

type Item = { id: string; ask: string }
type SavedSession = {
  ledger: { items: Item[]; closed: unknown[] }
  stop: unknown
  presence: { turnsStarted: number }
  lastActions: Record<string, unknown>
}
type SavedFile = { session: SavedSession; lastPress?: unknown }

const API_STOP = {
  kind: 'api-error',
  apiError: { cause: 'overloaded', text: null },
  detail: 'overloaded_error',
  resets: null,
}

async function changeSession(panel: Panel, a: Agent, change: (session: SavedSession, file: SavedFile) => void) {
  const file: SavedFile = JSON.parse(fileOf(a, now()))
  change(file.session, file)
  sessionFiles.set(pathOf(a), JSON.stringify(file))
  await reread(panel)
}

const changeItems = (panel: Panel, a: Agent, change: (items: Item[]) => Item[]) =>
  changeSession(panel, a, ({ ledger }) => {
    ledger.items = change(ledger.items)
  })

const without = (id: string) => (items: Item[]) => items.filter(i => i.id !== id)
const idOf = (a: Agent, id: string) => scopedRow(a, id).slice('row '.length)
const resumeAllOn = (panel: Panel) => {
  panel.paint()
  return panel.panel.blocks.flatMap(b => (b.kind === 'heading' ? b.buttons : [])).map(b => [b.label, b.isOut])
}

const withNew = (id: string) => (items: Item[]) =>
  items.flatMap(i => (i.id === 'd12' ? [{ ...i, id, ask: 'Which color marks a new glance' }, i] : [i]))

async function onAll() {
  const panel = await openedOn(LEAD)
  toAll(panel)
  panel.paint()
  return panel
}

test('nothing on All moves while its sessions change', async () => {
  const panel = await onAll()
  const before = linesOn(panel)
  await changeItems(panel, WORKER, withNew('d90'))
  expect(linesOn(panel)).toEqual(before)
  await changeItems(panel, SAME_ID, without('d12'))
  expect(linesOn(panel)).toEqual(before)
  await writeAsks(panel, HERE, false)
  expect(linesOn(panel)).toEqual(before)
})

test('a new question waits behind a button that names its project, and a press puts it in place and selects it', async () => {
  const panel = await onAll()
  expect(newRowsText(panel)).toBe('')
  await changeItems(panel, WORKER, withNew('d90'))
  expect(newRowsText(panel)).toMatch(/^New from t7(\s[↑↓])?$/)
  expect(rowOn(panel, WORKER, 'd90')).toBeUndefined()
  bringNewRows(panel)
  expect(rowOn(panel, WORKER, 'd90')).toMatchObject({ isSelected: true })
  later(1_000)
  expect(newRowsText(panel)).toBe('')
})

test('the next visit to All shows what waited, with no button', async () => {
  const panel = await onAll()
  await changeItems(panel, WORKER, withNew('d90'))
  openByName(panel, WORKER)
  toAll(panel)
  later(1_000)
  expect(rowOn(panel, WORKER, 'd90')).toBeDefined()
  expect(newRowsText(panel)).toBe('')
})

test('a question whose words change keeps those the person reads until they ask for the new ones', async () => {
  const panel = await onAll()
  const titleOf = () => {
    const row = rowOn(panel, WORKER, 'd12')
    return row?.kind === 'row' ? row.title : null
  }
  const old = titleOf()
  await changeItems(panel, WORKER, items => items.map(i => (i.id === 'd12' ? { ...i, ask: 'Asked anew' } : i)))
  expect(titleOf()).toBe(old)
  bringNewRows(panel)
  expect(titleOf()).toBe('Asked anew')
})

test('a row that closed elsewhere stays in its place, done, with nothing to press', async () => {
  const panel = await onAll()
  await changeItems(panel, WORKER, without('d12'))
  const row = rowOn(panel, WORKER, 'd12')
  if (row?.kind !== 'row') throw new Error('the row went')
  expect([row.isDim, row.mark?.text]).toEqual([true, '✓'])
  expect(row.buttons.filter(b => !b.isOut)).toEqual([])
})

test('a row dismissed elsewhere stays in its place', async () => {
  const panel = await onAll()
  const before = linesOn(panel)
  await changeSession(panel, WORKER, ({ ledger }) => {
    const item = ledger.items.find(i => i.id === 'd12')
    ledger.items = without('d12')(ledger.items)
    ledger.closed = [{ ...item, how: 'dismissed', outcome: 'dismissed', at: now(), item }]
  })
  expect(linesOn(panel)).toEqual(before)
  expect(rowOn(panel, WORKER, 'd12')).toMatchObject({ isDim: true, settled: null })
})

test('a reply typed on a row that closed elsewhere stays to read and goes nowhere', async () => {
  const panel = await onAll()
  const id = idOf(WORKER, 'd12')
  const { all } = panel.panel.scopes
  panel.click(buttonOf(panel, scopedRow(WORKER, 'd12'), 'Reply'))
  all.editDraft(id, 'Keep it')
  await changeItems(panel, WORKER, without('d12'))
  const row = rowOn(panel, WORKER, 'd12')
  if (row?.kind !== 'row') throw new Error('the row went')
  expect(row.field?.buttons.map(b => [b.label, b.isOut])).toEqual([
    ['Discard', false],
    ['Send', true],
  ])
  all.sendDraft(id, panel.panel.steps.contextOf(panel.cx as never))
  await panel.settle()
  expect(writtenFiles).toEqual([])
  expect(all.drafts.get(id)).toBe('Keep it')
})

test('a notice waits behind the button too, and a press shows it and keeps the selection', async () => {
  const panel = await onAll()
  const { selectedKey } = panel.panel.scopes.all
  const before = linesOn(panel)
  sessionFiles.set(pathOf(WORKER), '{ broken')
  await reread(panel)
  expect(linesOn(panel)).toEqual(before)
  expect(newRowsText(panel)).toBe('New notice')
  bringNewRows(panel)
  expect(linesOn(panel)[0]).toMatch(/^banner /)
  expect(panel.panel.scopes.all.selectedKey).toBe(selectedKey)
  later(1_000)
  expect(newRowsText(panel)).toBe('')
  sessionFiles.set(pathOf(SAME_ID), '{ broken')
  await reread(panel)
  expect(newRowsText(panel)).toBe('New notice')
})

test('a notice that names fewer sessions, since one of them can be read again, does not wait behind the button', async () => {
  const panel = await onAll()
  for (const a of [WORKER, SAME_ID]) sessionFiles.set(pathOf(a), '{ broken')
  await reread(panel)
  bringNewRows(panel)
  later(1_000)
  sessionFiles.set(pathOf(WORKER), fileOf(WORKER, now()))
  await reread(panel)
  expect(newRowsText(panel)).toBe('')
  sessionFiles.set(pathOf(LEAD), '{ broken')
  await reread(panel)
  expect(newRowsText(panel)).toBe('New notice')
})

test('a notice says it is over once its session can be read again, and nothing moves', async () => {
  const panel = await onAll()
  const saysUnread = () => {
    panel.paint()
    return panel.panel.blocks.some(
      b => (b.kind === 'goal' && b.origin?.includes("can't be read")) || (b.kind === 'work' && b.aside !== null),
    )
  }
  const overIn = () => {
    panel.paint()
    return panel.panel.blocks.flatMap(b => (b.kind === 'banner' ? [b.banner.over] : []))
  }
  sessionFiles.set(pathOf(WORKER), '{ broken')
  await reread(panel)
  bringNewRows(panel)
  later(1_000)
  const before = linesOn(panel)
  expect(overIn()).toEqual([undefined])
  expect(saysUnread()).toBe(true)

  sessionFiles.set(pathOf(WORKER), fileOf(WORKER, now()))
  await reread(panel)
  expect(linesOn(panel)).toEqual(before)
  expect(overIn()).toEqual(['✓ Working again'])
  expect(saysUnread()).toBe(false)

  sessionFiles.set(pathOf(WORKER), '{ broken')
  await reread(panel)
  expect(linesOn(panel)).toEqual(before)
  expect(overIn()).toEqual([undefined])
  expect(saysUnread()).toBe(true)
  expect(newRowsText(panel)).toBe('')

  sessionFiles.set(pathOf(WORKER), JSON.stringify({ ...JSON.parse(fileOf(WORKER, now())), format: 999 }))
  await reread(panel)
  expect(linesOn(panel)).toEqual(before)
  expect(overIn()).toEqual(['There is still a problem.'])
  expect(newRowsText(panel)).toBe('New notice')

  setExtraTerminals([terminalOf(LEAD), terminalOf(SAME_ID), terminalOf(WORKER, AT_SHELL)])
  await reread(panel)
  expect(linesOn(panel)).toEqual(before)
  expect(overIn()).toEqual(['✓ This is over now.'])
})

test('a notice says it is over, not that there is a problem, once its session has no inbox to read', async () => {
  const panel = await onAll()
  sessionFiles.set(pathOf(WORKER), '{ broken')
  await reread(panel)
  bringNewRows(panel)
  sessionFiles.delete(pathOf(WORKER))
  takenFiles.add(pathOf(WORKER).slice(`${WORKER.on} `.length))
  await reread(panel)
  panel.paint()
  expect(panel.panel.blocks.flatMap(b => (b.kind === 'banner' ? [b.banner.over] : []))).toEqual(['✓ This is over now.'])
})

test('Resume all counts only the stops that go on, and keeps its place when none does', async () => {
  const panel = await onAll()
  const stopped = [WORKER, HERE, SAME_ID]
  for (const a of stopped) await changeSession(panel, a, session => (session.stop = { ...API_STOP, at: now() }))
  visitAllAgain(panel)
  expect(resumeAllOn(panel)).toEqual([['Resume 3', false]])
  const before = linesOn(panel)
  for (const a of [HERE, SAME_ID]) await changeSession(panel, a, session => (session.stop = null))
  expect(resumeAllOn(panel)).toEqual([['Resume 1', false]])
  await changeSession(panel, WORKER, session => (session.stop = null))
  expect(resumeAllOn(panel)).toEqual([['Resume 3', true]])
  expect(linesOn(panel)).toEqual(before)
})

const stopIn = (session: SavedSession) => (session.stop = { ...API_STOP, at: now() - 60_000 })

async function resumeInTwoWrites(panel: Panel, agents: Agent[]) {
  const pressIds = new Map(
    writtenFiles.map(f => {
      const read = pressFile(f.text)
      if (!read.ok) throw new Error('not a press')
      return [`${f.on} ${f.path.slice(0, f.path.lastIndexOf('/'))}`, read.file.id]
    }),
  )
  const sent = (a: Agent) => (session: SavedSession, file: SavedFile) => {
    stopIn(session)
    file.lastPress = { id: pressIds.get(folderOf(a)), outcome: 'applied' }
    session.lastActions.session = {
      kind: 'handoff',
      action: 'resume',
      text: 'Resume',
      at: now(),
      turnsStarted: session.presence.turnsStarted,
      delivery: { state: 'arrived' },
    }
  }
  for (const a of agents) await changeSession(panel, a, sent(a))
  const whileSent = linesOn(panel)
  later(2_000)
  panel.paint()
  for (const a of agents)
    await changeSession(panel, a, (session, file) => {
      sent(a)(session, file)
      session.stop = null
      session.presence.turnsStarted += 1
    })
  return whileSent
}

test('a stop the person resumed goes once its agent works again, though its button went first', async () => {
  const panel = await onAll()
  await changeSession(panel, WORKER, stopIn)
  visitAllAgain(panel)
  panel.click(buttonOf(panel, scopedRow(WORKER, 'session'), 'Resume'))
  await panel.settle()
  const line = `row ${idOf(WORKER, 'session')}`
  expect(await resumeInTwoWrites(panel, [WORKER])).toContain(line)
  later(1_000)
  expect(linesOn(panel)).not.toContain(line)
  expect(newRowsText(panel)).toBe('')
})

test('Resume all says how it went, and then its line and the stops are gone', async () => {
  const panel = await onAll()
  const stopped = [WORKER, SAME_ID]
  for (const a of stopped) await changeSession(panel, a, stopIn)
  visitAllAgain(panel)
  panel.click(found(panel.paint(), 'button scoped-resume-all'))
  await panel.settle()
  await resumeInTwoWrites(panel, stopped)
  const headingOn = () => {
    panel.paint()
    return panel.panel.blocks.flatMap(b => (b.kind === 'heading' && b.result ? b.result.map(r => r.text) : []))
  }
  expect(headingOn()).toEqual(['✓ Resumed 2'])
  later(SETTLED_MS)
  panel.paint()
  later(1_000)
  const lines = linesOn(panel)
  expect(lines.filter(l => l.startsWith('heading ') || l.endsWith('/session'))).toEqual([])
})

test('a second a on a question that changed under the first sends nothing until the person can have read it', async () => {
  const panel = await onAll()
  const id = idOf(WORKER, 'd12')
  panel.click(found(panel.paint(), `row ${id}`))
  waitForLock(panel, later)
  await changeItems(panel, WORKER, items =>
    items.map(i => (i.id === 'd12' ? { ...i, ask: 'Asked anew', options: ['Red', 'Green'] } : i)),
  )
  expect(rowOn(panel, WORKER, 'd12')).toMatchObject({ isSelected: true })
  panel.press('a')
  await panel.settle()
  expect(rowOn(panel, WORKER, 'd12')).toMatchObject({ title: 'Asked anew', isSelected: true })
  later(200)
  panel.press('a')
  await panel.settle()
  expect(pressesSent().map(p => p.row)).toEqual(['d12'])
  later(PRESS_GUARD_MS)
  panel.press('a')
  await panel.settle()
  expect(pressesSent().map(p => p.row)).toEqual(['d12', 'd12'])
})

test('All holds still in an overlay over a zoomed terminal beside a docked inbox', async () => {
  const panel = await onAll()
  copyPlace.panes = copyPlace.panes.map(p => (p.pane === 'p-inbox' ? { ...p, mod: 'inbox' } : p))
  Object.assign(copyPlace, { props: { overlay: 'o1' }, isZoomed: true })
  const before = linesOn(panel)
  panel.panel.checkTab(panel.panel.steps.contextOf(panel.cx as never))
  await panel.settle()
  panel.paint()
  hostTasks().runWaiting(3_000)
  await changeItems(panel, WORKER, withNew('d90'))
  expect(linesOn(panel)).toEqual(before)
  expect(newRowsText(panel)).not.toBe('')
})

test('a row the person dismissed goes while the others hold still', async () => {
  const panel = await onAll()
  panel.click(buttonOf(panel, scopedRow(WORKER, 'd12'), 'Dismiss'))
  await panel.settle()
  await changeItems(panel, WORKER, items => without('d12')(withNew('d90')(items)))
  later(60_000)
  expect(rowOn(panel, WORKER, 'd12')).toBeUndefined()
  expect(rowOn(panel, WORKER, 'd90')).toBeUndefined()
})

test('All says that it reads until every session is read, and then shows them all in one draw', async () => {
  const panel = await openPanel()
  for (const a of [LEAD, HERE, SAME_ID, WORKER]) sessionFiles.set(pathOf(a), fileOf(a, now()))
  setExtraTerminals([LEAD, SAME_ID, WORKER].map(a => terminalOf(a)))
  focusTerminal(LEAD.address)
  toAll(panel)
  expect(linesOn(panel)).toEqual(['note all-reading'])
  await panel.settle()
  const shown = linesOn(panel)
  expect(shown.length).toBeGreaterThan(4)
  expect(shown).not.toContain('note all-reading')
})

test('All does not wait for a session whose agent ended', async () => {
  const panel = await openPanel()
  for (const a of [LEAD, WORKER]) sessionFiles.set(pathOf(a), fileOf(a, now()))
  setExtraTerminals([terminalOf(LEAD), terminalOf(WORKER), terminalOf(SAME_ID, AT_SHELL)])
  focusTerminal(LEAD.address)
  toAll(panel)
  await panel.settle()
  expect(linesOn(panel)).not.toContain('note all-reading')
})

test('All waits three seconds at most for the sessions that are not read', async () => {
  const panel = await openPanel()
  setExtraTerminals([LEAD, SAME_ID, WORKER].map(a => terminalOf(a)))
  focusTerminal(LEAD.address)
  toAll(panel)
  expect(linesOn(panel)).toEqual(['note all-reading'])
  later(3_001)
  expect(linesOn(panel).length).toBeGreaterThan(1)
})

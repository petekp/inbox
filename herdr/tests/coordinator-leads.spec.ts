import { beforeEach, expect, test } from 'bun:test'

import { withStopsWork } from '../../core/domain/ask-order'
import { REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { emptySession } from '../../core/view/session-files'
import type { Item, Session } from '../../types'
import {
  HERE,
  LEAD,
  SAME_ID,
  WORKER,
  type Agent,
  type Panel,
  found,
  goTo,
  later,
  now,
  openedOn,
  pageRow,
  pathOf,
  placeOf,
  reread,
  scopedRow,
  startedAfresh,
  toTab,
} from './agents'
import { AGENT } from './fixtures'
import { sessionFiles } from './gpui-stand-in'

beforeEach(startedAfresh)

const question = (id: string, stopsWork?: boolean): Item => ({
  id,
  kind: 'question',
  label: null,
  ask: `Question ${id}?`,
  options: ['Yes', 'No'],
  rec: null,
  helps: [],
  turn: 1,
  at: now(),
  from: 'record',
  ...(stopsWork === undefined ? {} : { stopsWork }),
})

type Dialog = { openDialog?: 'permission'; openDialogText?: string }

function save(a: Agent, items: Item[], was: Partial<Session['presence']> = {}, dialog: Dialog = {}) {
  const empty = emptySession()
  const presence = { ...empty.presence, ...was }
  const session: Session = { ...empty, presence, ledger: { ...empty.ledger, items }, place: placeOf(a) }
  const from = {
    host: 'claude-code' as const,
    agent: AGENT,
    sessionId: a.id,
    writtenAt: now(),
    remoteActions: REMOTE_ACTIONS,
    terminal: a.address.replace(/^.*\//, ''),
  }
  sessionFiles.set(pathOf(a), JSON.stringify(herdrEnvelope({ ...from, ...dialog }, session)))
}

const idOf = (row: string) => row.replace(/^row /, '')
const FIRST = idOf(pageRow('o1'))
const SECOND = idOf(pageRow('o2'))
const OWN = [FIRST, SECOND]
const GOES_ON = idOf(scopedRow(WORKER, 'w1'))
const STOPS = idOf(scopedRow(WORKER, 'w2'))
const STOPS_TOO = idOf(scopedRow(WORKER, 'w3'))
const rowsOn = (panel: Panel) => panel.panel.blocks.flatMap(b => (b.kind === 'row' ? [b] : []))
const orderOn = (panel: Panel) => {
  panel.paint()
  return rowsOn(panel).map(b => b.id)
}
const openOn = (panel: Panel) => {
  panel.paint()
  return rowsOn(panel).flatMap(b => (b.isSelected ? [b.id] : []))
}

async function comeBack(panel: Panel) {
  await goTo(panel, HERE)
  await goTo(panel, LEAD)
  toTab(panel, 'needsYou')
}

async function visit(own: Item[], theirs: Item[], presence: Partial<Session['presence']> = {}): Promise<Panel> {
  const panel = await openedOn(HERE)
  for (const a of [HERE, SAME_ID]) save(a, [])
  save(LEAD, own, presence)
  save(WORKER, theirs)
  await reread(panel)
  await goTo(panel, LEAD)
  toTab(panel, 'needsYou')
  panel.paint()
  return panel
}

test('a question that stopped a session comes before the coordinator’s own, and opens first', async () => {
  const panel = await visit([question('o1'), question('o2')], [question('w1'), question('w2', true)])

  expect(orderOn(panel)).toEqual([STOPS, ...OWN, GOES_ON])
  expect(openOn(panel)).toEqual([STOPS])
})

test('the coordinator’s own question that stops it comes before those of its sessions, and opens first', async () => {
  const panel = await visit([question('o1'), question('o2', true)], [question('w1'), question('w2', true)])

  expect(orderOn(panel)).toEqual([SECOND, STOPS, FIRST, GOES_ON])
  expect(openOn(panel)).toEqual([SECOND])
})

test('with no question that stops an agent, the coordinator’s own come first', async () => {
  const panel = await visit([question('o1'), question('o2')], [question('w1'), question('w2')])

  expect(orderOn(panel)).toEqual([...OWN, GOES_ON, STOPS])
  expect(openOn(panel)).toEqual([FIRST])
})

test('a click on a row of the coordinator’s own opens it in place of the one that opened by itself', async () => {
  const panel = await visit([question('o1'), question('o2')], [question('w2', true)])
  for (const row of OWN) {
    panel.click(found(panel.paint(), `row ${row}`))
    expect(openOn(panel)).toEqual([row])
  }
})

test('the first question of a session moves no row and opens none, though its agent stopped for it', async () => {
  const own = [question('o1'), question('o2')]
  const panel = await visit(own, [])
  const clicked = await visit(own, [])
  clicked.click(found(clicked.paint(), `row ${SECOND}`))
  save(WORKER, [question('w2', true)])

  for (const [page, open] of [
    [panel, FIRST],
    [clicked, SECOND],
  ] as const) {
    await reread(page)
    expect(orderOn(page)).toEqual([...OWN, STOPS])
    expect(openOn(page)).toEqual([open])
  }

  await comeBack(panel)
  expect(orderOn(panel)).toEqual([STOPS, ...OWN])
})

test('once a question that stopped a session closes, the next that stops one opens, then the coordinator’s own', async () => {
  const own = [question('o1'), question('o2')]
  const panel = await visit(own, [question('w1'), question('w2', true), question('w3', true)])
  expect(openOn(panel)).toEqual([STOPS])

  save(WORKER, [question('w1'), question('w3', true)])
  await reread(panel)
  expect(openOn(panel)).toEqual([STOPS_TOO])

  save(WORKER, [question('w1')])
  await reread(panel)
  expect(openOn(panel)).toEqual([FIRST])
})

test('no row moves while the person stays, and the order is new on the next visit', async () => {
  const own = [question('o1'), question('o2')]
  const panel = await visit(own, [question('w1')])
  save(WORKER, [question('w1'), question('w2', true)])
  await reread(panel)
  expect(orderOn(panel)).toEqual([...OWN, GOES_ON, STOPS])
  expect(openOn(panel)).toEqual([FIRST])

  await comeBack(panel)
  expect(orderOn(panel)).toEqual([STOPS, ...OWN, GOES_ON])
  expect(openOn(panel)).toEqual([STOPS])
})

test('while the coordinator’s turn runs, its own question comes after one that stopped a session', async () => {
  const panel = await visit([question('o1'), question('o2', true)], [question('w2', true)], { isTurnRunning: true })

  expect(orderOn(panel)).toEqual([STOPS, SECOND, FIRST])
  expect(openOn(panel)).toEqual([STOPS])
})

test('a question the agent stops for later keeps its place until the next visit', async () => {
  const [first, second] = [question('o1'), question('o2')]
  const panel = await visit([first, second], [])
  later(1_000)
  save(LEAD, [first, withStopsWork(second, true, now())])
  await reread(panel)
  expect(orderOn(panel)).toEqual(OWN)

  later(1_000)
  await comeBack(panel)
  expect(orderOn(panel)).toEqual([SECOND, FIRST])
})

test('the coordinator’s open dialog comes before a question that stopped a session', async () => {
  const panel = await visit([question('o1')], [question('w2', true)])
  save(LEAD, [question('o1')], {}, { openDialog: 'permission', openDialogText: 'npm test' })
  await reread(panel)
  await comeBack(panel)

  const [first, ...others] = orderOn(panel)
  expect(first).toStartWith('dialog:permission')
  expect(others).toEqual([STOPS, FIRST])
})

test('a question of the coordinator’s own that opened as it arrived gives way on the next visit', async () => {
  const panel = await visit([question('o1')], [question('w1')])
  expect(openOn(panel)).toEqual([FIRST])

  save(LEAD, [question('o2'), question('o1')])
  await reread(panel)
  save(WORKER, [question('w1'), question('w2', true)])
  await reread(panel)
  expect(openOn(panel)).not.toEqual([STOPS])

  await comeBack(panel)
  expect(openOn(panel)).toEqual([STOPS])
})

test('the coordinator’s own open row stays open when a question that led the page comes back', async () => {
  const own = [question('o1'), question('o2')]
  const panel = await visit(own, [question('w1'), question('w2', true)])
  save(WORKER, [question('w1')])
  await reread(panel)
  expect(openOn(panel)).toEqual([FIRST])

  save(WORKER, [question('w1'), question('w2', true)])
  await reread(panel)
  expect(orderOn(panel)).toContain(STOPS)
  expect(openOn(panel)).toEqual([FIRST])
})

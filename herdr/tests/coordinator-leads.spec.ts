import { beforeEach, expect, test } from 'bun:test'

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

function save(a: Agent, items: Item[]) {
  const empty = emptySession()
  const session: Session = { ...empty, ledger: { ...empty.ledger, items }, place: placeOf(a) }
  const from = {
    host: 'claude-code' as const,
    agent: AGENT,
    sessionId: a.id,
    writtenAt: now(),
    remoteActions: REMOTE_ACTIONS,
    terminal: a.address.replace(/^.*\//, ''),
  }
  sessionFiles.set(pathOf(a), JSON.stringify(herdrEnvelope(from, session)))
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

async function visit(own: Item[], theirs: Item[]): Promise<Panel> {
  const panel = await openedOn(HERE)
  for (const a of [HERE, SAME_ID]) save(a, [])
  save(LEAD, own)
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

  await goTo(panel, HERE)
  await goTo(panel, LEAD)
  toTab(panel, 'needsYou')
  expect(orderOn(panel)).toEqual([STOPS, ...OWN, GOES_ON])
})

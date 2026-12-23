import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { emptySession } from '../../core/view/session-files'
import {
  LEAD,
  SAME_ID,
  WORKER,
  type Agent,
  type Panel,
  buttonOf,
  fileOf,
  found,
  keyOf,
  now,
  openByName,
  openedOn,
  pathOf,
  reread,
  scopedRow,
  startedAfresh,
  toAll,
  toOpenCards,
} from './agents'
import { allOf, sessionFiles } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'

beforeEach(startedAfresh)

const headersIn = (root: Painted) =>
  allOf(root).flatMap(n => {
    const agent = [SAME_ID, WORKER].find(a => n.id === `press card ${keyOf(a)}`)
    return agent ? [agent.address] : []
  })
const orderOf = (panel: Panel) => headersIn(panel.paint())

async function writes(panel: Panel, a: Agent, isWaiting: boolean) {
  const file = JSON.parse(fileOf(a, now()))
  sessionFiles.set(pathOf(a), JSON.stringify(isWaiting ? file : { ...file, session: emptySession() }))
  await reread(panel)
}

const OLD = [WORKER.address, SAME_ID.address]
const SORTED = [SAME_ID.address, WORKER.address]

async function withNewRequestLow() {
  const panel = await openedOn(LEAD)
  await writes(panel, SAME_ID, false)
  toAll(panel)
  expect(orderOf(panel)).toEqual(OLD)
  await writes(panel, SAME_ID, true)
  expect(orderOf(panel)).toEqual(OLD)
  return panel
}

test('All sorts as the person comes back from a session, with the row they opened in view, and then keeps its order', async () => {
  const panel = await withNewRequestLow()
  openByName(panel, WORKER)
  const { scroll } = panel.panel
  const handle = scroll?.of('all') as unknown as { scrolledTo: number[] }
  handle.scrolledTo = []
  toAll(panel)
  expect(orderOf(panel)).toEqual(SORTED)
  const at = panel.panel.blocks.findIndex(b => 'opens' in b && b.opens === keyOf(WORKER))
  expect(at).toBeGreaterThan(0)
  expect(handle.scrolledTo).toHaveLength(2)
  expect(handle.scrolledTo[1]).toBe(at)
  await writes(panel, SAME_ID, false)
  expect(orderOf(panel)).toEqual(SORTED)
  expect(handle.scrolledTo).toHaveLength(2)
})

test('All sorts as the pane is shown again after nobody could see it, unless a reply is open there', async () => {
  const panel = await withNewRequestLow()
  const { all } = panel.panel.scopes
  toOpenCards(panel)
  panel.click(buttonOf(panel, scopedRow(WORKER, 'd13'), 'Reply'))
  panel.paint()
  all.rest()
  expect(orderOf(panel)).toEqual(OLD)
  all.closeField(true, panel.cx as never)
  expect(orderOf(panel)).toEqual(OLD)
  all.rest()
  expect(orderOf(panel)).toEqual(SORTED)
})

test('Help over All and a reply that closes there leave its order', async () => {
  const panel = await withNewRequestLow()
  panel.click(found(panel.paint(), 'help'))
  panel.paint()
  panel.click(found(panel.paint(), 'back'))
  expect(orderOf(panel)).toEqual(OLD)
  toOpenCards(panel)
  panel.click(buttonOf(panel, scopedRow(WORKER, 'd13'), 'Reply'))
  panel.paint()
  panel.panel.pages.closeField()
  expect(orderOf(panel)).toEqual(OLD)
})

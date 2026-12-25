import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import {
  LEAD,
  SAME_ID,
  WORKER,
  type Panel,
  buttonOf,
  fileOf,
  found,
  keyOf,
  later,
  now,
  openByName,
  openedOn,
  pathOf,
  scopedRow,
  startedAfresh,
  toAll,
  writeAsks,
} from './agents'
import { allOf, copyPlace, sessionFiles } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'
import { emptySession } from '../../core/view/session-files'

beforeEach(startedAfresh)

const headersIn = (root: Painted) =>
  allOf(root).flatMap(n => {
    const agent = [SAME_ID, WORKER].find(a => n.id === `press card ${keyOf(a)}`)
    return agent ? [agent.address] : []
  })
const orderOf = (panel: Panel) => headersIn(panel.paint())

const OLD = [WORKER.address, SAME_ID.address]
const SORTED = [SAME_ID.address, WORKER.address]

async function withNewRequestLow() {
  const panel = await openedOn(LEAD)
  await writeAsks(panel, SAME_ID, false)
  toAll(panel)
  expect(orderOf(panel)).toEqual(OLD)
  await writeAsks(panel, SAME_ID, true)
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
  const list = found(panel.paint(), 'inbox-list')
  const at = list.kids.findIndex(kid => allOf(kid).some(n => n.id === `press card ${keyOf(WORKER)}`))
  expect(at).toBeGreaterThan(1)
  expect(handle.scrolledTo).toHaveLength(2)
  expect(handle.scrolledTo[1]).toBe(at - 1)
  await writeAsks(panel, SAME_ID, false)
  expect(orderOf(panel)).toEqual(SORTED)
  expect(handle.scrolledTo).toHaveLength(2)
})

test('All sorts as the pane is shown again after nobody could see it, unless a reply is open there', async () => {
  const panel = await withNewRequestLow()
  const { all } = panel.panel.scopes
  toAll(panel)
  panel.click(buttonOf(panel, scopedRow(WORKER, 'd12'), 'Reply'))
  panel.paint()
  all.rest()
  expect(orderOf(panel)).toEqual(OLD)
  all.closeField(true, panel.cx as never)
  expect(orderOf(panel)).toEqual(OLD)
  all.rest()
  expect(orderOf(panel)).toEqual(SORTED)
})

test('All sorts what the reads of a return find, at rest, unless the person moved before they ended', async () => {
  const panel = await openedOn(LEAD)
  const lookAtTab = () => panel.panel.checkTab(panel.panel.steps.contextOf(panel.cx as never))
  const returnTo = async (hasAsks: boolean, beforeReads: () => void) => {
    copyPlace.isZoomed = true
    lookAtTab()
    later(1_000)
    lookAtTab()
    later(20_000)
    const file = JSON.parse(fileOf(SAME_ID, now()))
    sessionFiles.set(pathOf(SAME_ID), JSON.stringify(hasAsks ? file : { ...file, session: emptySession() }))
    copyPlace.isZoomed = false
    lookAtTab()
    panel.paint()
    beforeReads()
    await panel.settle()
    return panel.paint()
  }
  await writeAsks(panel, SAME_ID, false)
  toAll(panel)
  expect(orderOf(panel)).toEqual(OLD)

  const root = await returnTo(true, () => {})
  expect(headersIn(root)).toEqual(SORTED)
  const drawings = allOf(root).filter(n => n.id?.startsWith(`drawing scoped:${keyOf(SAME_ID)}/`))
  expect(drawings.length).toBeGreaterThan(0)
  expect(drawings.filter(n => n.style.opacity !== undefined)).toEqual([])

  expect(headersIn(await returnTo(false, () => {}))).toEqual(OLD)
  expect(headersIn(await returnTo(true, () => panel.press('j')))).toEqual(OLD)
})

test('Help over All and a reply that closes there leave its order', async () => {
  const panel = await withNewRequestLow()
  panel.click(found(panel.paint(), 'help'))
  panel.paint()
  panel.click(found(panel.paint(), 'back'))
  expect(orderOf(panel)).toEqual(OLD)
  toAll(panel)
  panel.click(buttonOf(panel, scopedRow(WORKER, 'd12'), 'Reply'))
  panel.paint()
  panel.panel.pages.closeField()
  expect(orderOf(panel)).toEqual(OLD)
})

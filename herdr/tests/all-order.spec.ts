import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import {
  LEAD,
  SAME_ID,
  WORKER,
  type Panel,
  buttonOf,
  changedWhileHidden,
  fileOf,
  found,
  keyOf,
  now,
  openByName,
  openedOn,
  pathOf,
  scopedRow,
  startedAfresh,
  toAll,
  writeAsks,
} from './agents'
import { allOf, sessionFiles } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'
import { emptySession } from '../../core/view/session-files'

beforeEach(startedAfresh)

const namesIn = (root: Painted) =>
  allOf(root).flatMap(n => {
    const agent = [SAME_ID, WORKER].find(a => n.id === `open scoped-node ${keyOf(a)}`)
    return agent ? [agent.address] : []
  })
const orderOf = (panel: Panel) => namesIn(panel.paint())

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
  const at = list.kids.findIndex(kid => allOf(kid).some(n => n.id === `open scoped-node ${keyOf(WORKER)}`))
  expect(at).toBeGreaterThan(1)
  expect(handle.scrolledTo).toHaveLength(2)
  expect(handle.scrolledTo[1]).toBe(at - 1)
  await writeAsks(panel, SAME_ID, false)
  expect(orderOf(panel)).toEqual(SORTED)
  expect(handle.scrolledTo).toHaveLength(2)
})

test('back from a session opened with enter shows the row that was selected', async () => {
  const panel = await openedOn(LEAD)
  toAll(panel)
  const handle = panel.panel.scroll?.of('all') as unknown as { scrolledTo: number[] }
  const selected = () => panel.panel.blocks.find(b => b.kind === 'row' && b.isSelected)
  const rows = panel.panel.blocks.filter(b => b.kind === 'row' && b.opens === keyOf(WORKER))
  const last = rows.at(-1)
  for (let steps = 0; steps < 100 && selected()?.id !== last?.id; steps += 1) {
    panel.press('j')
    panel.paint()
  }
  expect([rows.length > 1, selected()?.id]).toEqual([true, last?.id])
  panel.press('enter')
  await panel.settle()
  panel.paint()
  expect(panel.panel.pages.list).toBeNull()
  handle.scrolledTo = []
  toAll(panel)
  const list = found(panel.paint(), 'inbox-list')
  const at = list.kids.findIndex(kid => allOf(kid).some(n => n.id === `row ${last?.id}`))
  expect(at).toBeGreaterThan(1)
  expect(handle.scrolledTo.at(-1)).toBe(at - 1)
  expect(selected()?.id).toBe(last?.id)
})

const returnTo = (panel: Panel, hasAsks: boolean, beforeReads?: () => void) =>
  changedWhileHidden(
    panel,
    () => {
      const file = JSON.parse(fileOf(SAME_ID, now()))
      sessionFiles.set(pathOf(SAME_ID), JSON.stringify(hasAsks ? file : { ...file, session: emptySession() }))
    },
    beforeReads,
  )

test('All sorts what the reads of a return find, at rest', async () => {
  const panel = await openedOn(LEAD)
  await writeAsks(panel, SAME_ID, false)
  toAll(panel)
  expect(orderOf(panel)).toEqual(OLD)

  const root = await returnTo(panel, true)
  expect(namesIn(root)).toEqual(SORTED)
  const drawings = allOf(root).filter(n => n.id?.startsWith(`drawing scoped:${keyOf(SAME_ID)}/`))
  expect(drawings.length).toBeGreaterThan(0)
  expect(drawings.filter(n => n.style.opacity !== undefined)).toEqual([])
})

test('All keeps its order after a return once the person moved, or while a reply is open there', async () => {
  const panel = await openedOn(LEAD)
  await writeAsks(panel, SAME_ID, false)
  toAll(panel)
  expect(orderOf(panel)).toEqual(OLD)
  expect(namesIn(await returnTo(panel, true, () => panel.press('j')))).toEqual(OLD)

  expect(namesIn(await returnTo(panel, false))).toEqual(OLD)
  panel.click(buttonOf(panel, scopedRow(WORKER, 'd12'), 'Reply'))
  panel.paint()
  expect(namesIn(await returnTo(panel, true))).toEqual(OLD)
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

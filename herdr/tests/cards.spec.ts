import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import {
  HERE,
  LEAD,
  WORKER,
  type Agent,
  type Panel,
  buttonOf,
  found,
  keyOf,
  later,
  openByName,
  openedOn,
  scopedRow,
  startedAfresh,
  toAll,
} from './agents'
import { allOf } from './gpui-stand-in'

beforeEach(startedAfresh)

const headerOf = (panel: Panel, a: Agent) => found(panel.paint(), `press card ${keyOf(a)}`)
const rowsOf = (panel: Panel, a: Agent) => {
  panel.paint()
  later(60_000)
  return allOf(panel.paint()).filter(n => n.id?.startsWith(scopedRow(a, 'd'))).length
}

test("a press on a coordinator's header folds and opens its own rows, and leaves every other header in place", async () => {
  const panel = await openedOn(LEAD)
  toAll(panel)
  const count = rowsOf(panel, HERE)
  expect(count).toBeGreaterThan(0)
  expect(rowsOf(panel, WORKER)).toBe(0)
  panel.click(headerOf(panel, HERE))
  expect(rowsOf(panel, HERE)).toBe(0)
  for (const a of [LEAD, HERE, WORKER]) expect(headerOf(panel, a).label).toStartWith('Unfold')
  panel.click(headerOf(panel, HERE))
  expect(rowsOf(panel, HERE)).toBe(count)
})

test("Open page on a folded card goes to that coordinator's page, and the card is still folded on the way back", async () => {
  const panel = await openedOn(LEAD)
  toAll(panel)
  openByName(panel, WORKER)
  expect(panel.panel.page.key).toBe(keyOf(WORKER))
  toAll(panel)
  expect(rowsOf(panel, WORKER)).toBe(0)
})

test('a row stays selected while its card is folded', async () => {
  const panel = await openedOn(LEAD)
  toAll(panel)
  buttonOf(panel, scopedRow(HERE, 'd13'), 'Explain')
  const { all } = panel.panel.scopes
  const selected = all.selectedKey
  panel.click(headerOf(panel, HERE))
  expect([rowsOf(panel, HERE), all.selectedKey]).toEqual([0, selected])
  panel.click(headerOf(panel, HERE))
  later(60_000)
  expect(allOf(found(panel.paint(), scopedRow(HERE, 'd13'))).some(n => n.label === 'Explain')).toBe(true)
})

import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { emptySession } from '../../core/view/session-files'
import {
  HERE,
  LEAD,
  SAME_ID,
  WORKER,
  type Agent,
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
  reread,
  scopedRow,
  startedAfresh,
  terminalOf,
  toAll,
  toOpenCards,
} from './agents'
import { allOf, sessionFiles, setExtraTerminals } from './gpui-stand-in'

beforeEach(startedAfresh)

const headerOf = (panel: Panel, a: Agent) => found(panel.paint(), `press card ${keyOf(a)}`)
const shownRows = (panel: Panel, a: Agent) => {
  panel.paint()
  later(60_000)
  return allOf(panel.paint()).flatMap(n => (n.id?.startsWith(scopedRow(a, 'd')) ? [n.id] : []))
}
const rowsOf = (panel: Panel, a: Agent) => shownRows(panel, a).length

test("a press on a coordinator's header folds and opens its own rows, and leaves every other header in place", async () => {
  const panel = await openedOn(LEAD)
  toAll(panel)
  const count = rowsOf(panel, LEAD)
  expect(count).toBeGreaterThan(0)
  expect(rowsOf(panel, WORKER)).toBe(0)
  panel.click(headerOf(panel, LEAD))
  expect(rowsOf(panel, LEAD)).toBe(0)
  for (const a of [LEAD, WORKER]) expect(headerOf(panel, a).label).toStartWith('Unfold')
  panel.click(headerOf(panel, LEAD))
  expect(rowsOf(panel, LEAD)).toBe(count)
})

test("Open page on a folded card goes to that coordinator's page, and the card is still folded on the way back", async () => {
  const panel = await openedOn(LEAD)
  toAll(panel)
  openByName(panel, WORKER)
  expect(panel.panel.page.key).toBe(keyOf(WORKER))
  toAll(panel)
  expect(rowsOf(panel, WORKER)).toBe(0)
})

test('a row stays selected while its card is folded, and j and k then go on from the place of the card', async () => {
  const panel = await openedOn(LEAD)
  toOpenCards(panel)
  const selected = scopedRow(WORKER, 'd13')
  buttonOf(panel, selected, 'Explain')
  const { all } = panel.panel.scopes
  const inBlocks = (row: string) => row.replace(/^row /, '')
  panel.click(headerOf(panel, WORKER))
  expect([rowsOf(panel, WORKER), all.selectedKey]).toEqual([0, inBlocks(selected)])
  panel.press('j')
  expect(all.selectedKey).toBe(inBlocks(shownRows(panel, HERE)[0] ?? ''))
  all.selectedKey = inBlocks(selected)
  panel.press('k')
  expect(all.selectedKey).toBe(inBlocks(shownRows(panel, SAME_ID).at(-1) ?? ''))
  all.selectedKey = inBlocks(selected)
  panel.click(headerOf(panel, WORKER))
  later(60_000)
  expect(allOf(found(panel.paint(), selected)).some(n => n.label === 'Explain')).toBe(true)
})

test('the cursor leaves a row that closes while its card is folded', async () => {
  const panel = await openedOn(LEAD)
  toOpenCards(panel)
  buttonOf(panel, scopedRow(WORKER, 'd13'), 'Explain')
  panel.click(headerOf(panel, WORKER))
  panel.paint()
  sessionFiles.set(pathOf(WORKER), JSON.stringify({ ...JSON.parse(fileOf(WORKER, now())), session: emptySession() }))
  await reread(panel)
  panel.paint()
  expect(`row ${panel.panel.scopes.all.selectedKey}`).toBe(shownRows(panel, LEAD)[0] ?? '')
})

test('a reply stays open when its session moves under a folded coordinator, whose card opens', async () => {
  const panel = await openedOn(LEAD)
  toAll(panel)
  panel.click(headerOf(panel, LEAD))
  panel.paint()
  panel.click(buttonOf(panel, scopedRow(HERE, 'd13'), 'Reply'))
  const field = panel.panel.input?.state
  const { 'fleet.role': _role, ...labels } = terminalOf(HERE).labels
  setExtraTerminals([{ ...terminalOf(HERE), labels }, terminalOf(LEAD), terminalOf(SAME_ID), terminalOf(WORKER)])
  for (let draws = 0; draws < 3; draws += 1) panel.paint()
  await panel.settle()
  expect(headerOf(panel, LEAD).label).toStartWith('Fold')
  expect(field).toBeDefined()
  expect(panel.panel.input?.state).toBe(field)
})

test('a blocked helper has one row, above the folded cards, that opens the page of its starter, and none once its own session was read', async () => {
  const withHelper = (a: Agent, ref: string) => {
    const envelope = JSON.parse(fileOf(a, now()))
    const { overview } = envelope.session.ledger
    const blocked = overview.children.find((c: { delegateState: string }) => c.delegateState === 'blocked')
    overview.children = [{ ...blocked, ref }]
    return JSON.stringify(envelope)
  }
  const withNoAsks = (a: Agent) => JSON.stringify({ ...JSON.parse(fileOf(a, now())), session: emptySession() })
  const panel = await openedOn(LEAD)
  const helperRows = () => {
    panel.paint()
    later(60_000)
    return allOf(panel.paint()).flatMap(n => (n.id?.startsWith('open scoped-helper') ? [n.id] : []))
  }
  for (const a of [SAME_ID, HERE, WORKER]) sessionFiles.set(pathOf(a), withNoAsks(a))
  sessionFiles.set(pathOf(LEAD), withHelper(LEAD, 'herdr:elsewhere'))
  await reread(panel)
  toAll(panel)
  panel.click(headerOf(panel, LEAD))
  const helperRow = `open scoped-helper ${keyOf(LEAD)} herdr:elsewhere`
  expect(helperRows()).toEqual([helperRow])
  const ids = allOf(panel.paint()).map(n => n.id)
  expect(ids.indexOf(helperRow)).toBeLessThan(ids.indexOf(`press card ${keyOf(LEAD)}`))
  panel.click(found(panel.paint(), helperRow))
  panel.paint()
  expect(panel.panel.page.key).toBe(keyOf(LEAD))
  toAll(panel)
  sessionFiles.set(pathOf(LEAD), withHelper(LEAD, 'herdr:t7'))
  await reread(panel)
  expect(helperRows()).toEqual([])
})

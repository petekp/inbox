import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { isKeyStop } from '../src/blocks'
import { GIVE_UP_MS } from '../src/out'
import {
  AT_SHELL,
  HERE,
  LEAD,
  SAME_ID,
  WORKER,
  type Agent,
  type Panel,
  buttonOf,
  found,
  keyOf,
  later,
  openByName,
  openedOn,
  reread,
  scopedRow,
  startedAfresh,
  terminalOf,
  toAll,
  writeAsks,
} from './agents'
import { allOf, setExtraTerminals } from './gpui-stand-in'

beforeEach(startedAfresh)

const headerId = (a: Agent) => `card ${keyOf(a)}`
const selectedOn = (panel: Panel) => panel.panel.scopes.all.selectedKey
const stopIds = (panel: Panel) => panel.panel.blocks.filter(isKeyStop).map(b => b.id)
const settledIds = (panel: Panel) => {
  panel.paint()
  later(60_000)
  return allOf(panel.paint()).flatMap(n => (n.id ? [n.id] : []))
}

async function onAll(at: Agent): Promise<Panel> {
  const panel = await openedOn(at)
  toAll(panel)
  return panel
}

for (const a of [LEAD, WORKER])
  test(`a press on the header of ${a.address} opens its page, and the way back leads to that header`, async () => {
    const panel = await onAll(HERE)
    openByName(panel, a)
    expect(panel.panel.page.key).toBe(keyOf(a))
    toAll(panel)
    expect(selectedOn(panel)).toBe(headerId(a))
  })

test('a card shows three things that wait, and a press on how many more there are opens the page with the rest', async () => {
  const panel = await onAll(HERE)
  const inCard = panel.panel.blocks.filter(b => b.kind === 'row' && b.opens === keyOf(WORKER))
  expect(inCard).toHaveLength(3)
  panel.click(found(panel.paint(), `press more ${headerId(WORKER)}`))
  panel.paint()
  expect(panel.panel.page.key).toBe(keyOf(WORKER))
  toAll(panel)
  expect(selectedOn(panel)).toBe(headerId(WORKER))
})

test('j and k walk the headers and rows in the order drawn, and enter on a header opens its page', async () => {
  const panel = await onAll(HERE)
  const stops = stopIds(panel)
  const walked = (key: string) =>
    stops.map(() => {
      panel.press(key)
      panel.paint()
      return selectedOn(panel) ?? ''
    })
  const from = stops.indexOf(selectedOn(panel) ?? '')
  const around = [...stops.slice(from), ...stops.slice(0, from)]
  expect(stops).toContain(headerId(WORKER))
  expect(walked('j')).toEqual([...around.slice(1), ...around.slice(0, 1)])
  expect(walked('k')).toEqual(around.toReversed())
  while (selectedOn(panel) !== headerId(WORKER)) {
    panel.press('j')
    panel.paint()
  }
  panel.press('enter')
  panel.paint()
  expect(panel.panel.page.key).toBe(keyOf(WORKER))
})

test('the cursor leaves a row that closes', async () => {
  const panel = await onAll(LEAD)
  buttonOf(panel, scopedRow(WORKER, 'd12'), 'Explain')
  await writeAsks(panel, WORKER, false)
  panel.paint()
  expect(settledIds(panel)).not.toContain(scopedRow(WORKER, 'd12'))
  expect(stopIds(panel)).toContain(selectedOn(panel) ?? '')
})

test('a row whose answer was not taken shows past the three rows once the person comes back to All', async () => {
  const panel = await onAll(HERE)
  const rowIds = () => panel.panel.blocks.flatMap(b => (b.kind === 'row' && b.opens === keyOf(WORKER) ? [b.id] : []))
  const answered = rowIds().find(id => id.startsWith('scoped:'))
  if (!answered) throw new Error('no row to answer')
  panel.click(buttonOf(panel, `row ${answered}`, 'Dismiss'))
  await panel.settle()
  openByName(panel, LEAD)
  toAll(panel)
  panel.paint()
  expect(rowIds()).not.toContain(answered)
  later(GIVE_UP_MS)
  await reread(panel)
  panel.paint()
  expect(rowIds()).toHaveLength(4)
  expect(rowIds().at(-1)).toBe(answered)
})

test('a reply stays open past the three rows of the card its session moves to', async () => {
  const panel = await onAll(LEAD)
  const row = scopedRow(HERE, 'd12')
  panel.click(buttonOf(panel, row, 'Reply'))
  const field = panel.panel.input?.state
  const { 'fleet.role': _role, ...labels } = terminalOf(HERE).labels
  setExtraTerminals([{ ...terminalOf(HERE), labels }, terminalOf(LEAD), terminalOf(SAME_ID), terminalOf(WORKER)])
  for (let draws = 0; draws < 3; draws += 1) panel.paint()
  await panel.settle()
  const { blocks } = panel.panel
  const header = blocks.findIndex(b => b.id === headerId(LEAD))
  const inCard = blocks.slice(
    header + 1,
    blocks.findIndex(b => b.kind === 'cardMore'),
  )
  expect(inCard).toHaveLength(4)
  expect(`row ${inCard.at(-1)?.id}`).toBe(row)
  expect(field).toBeDefined()
  expect(panel.panel.input?.state).toBe(field)
})

test('a session has a row in its card while its terminal is blocked, with no file read, and none once it ended or is back at its shell', async () => {
  const panel = await onAll(LEAD)
  const row = `row scoped-blocked ${WORKER.address}`
  const idsWhile = (status: string, program = terminalOf(WORKER).program, state = 'live') => {
    const worker = { ...terminalOf(WORKER, program), status, state }
    setExtraTerminals([terminalOf(LEAD), terminalOf(SAME_ID), worker])
    return settledIds(panel)
  }
  await writeAsks(panel, WORKER, false)
  expect(idsWhile('working')).not.toContain(row)
  const ids = idsWhile('blocked')
  expect(ids).toContain(row)
  expect(ids.indexOf(row)).toBeGreaterThan(ids.indexOf(`press ${headerId(WORKER)}`))
  expect(idsWhile('error')).toContain(row)
  expect(idsWhile('blocked', AT_SHELL)).not.toContain(row)
  expect(idsWhile('blocked', undefined, 'exited')).not.toContain(row)
  idsWhile('blocked')
  expect(buttonOf(panel, row, 'Go to terminal')).toBeDefined()
})

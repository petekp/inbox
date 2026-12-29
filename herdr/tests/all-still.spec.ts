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
  later,
  now,
  openedOn,
  openByName,
  pathOf,
  reread,
  scopedRow,
  startedAfresh,
  terminalOf,
  toAll,
  writeAsks,
  type Agent,
  type Panel,
} from './agents'
import { allOf, focusTerminal, openPanel, sessionFiles, setExtraTerminals } from './gpui-stand-in'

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

async function changeItems(panel: Panel, a: Agent, change: (items: Item[]) => Item[]) {
  const file = JSON.parse(fileOf(a, now()))
  const { ledger } = file.session
  ledger.items = change(ledger.items)
  sessionFiles.set(pathOf(a), JSON.stringify(file))
  await reread(panel)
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
  await changeItems(panel, SAME_ID, items => items.filter(i => i.id !== 'd12'))
  expect(linesOn(panel)).toEqual(before)
  await writeAsks(panel, HERE, false)
  expect(linesOn(panel)).toEqual(before)
})

test('a new question waits behind a button that names its project, and a press puts it in place and selects it', async () => {
  const panel = await onAll()
  expect(newRowsText(panel)).toBe('')
  await changeItems(panel, WORKER, withNew('d90'))
  expect(newRowsText(panel)).toMatch(/^New from t7( ↑| ↓)?$/)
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
  await changeItems(panel, WORKER, items => items.filter(i => i.id !== 'd12'))
  const row = rowOn(panel, WORKER, 'd12')
  if (row?.kind !== 'row') throw new Error('the row went')
  expect([row.isDim, row.mark?.text]).toEqual([true, '✓'])
  expect(row.buttons.filter(b => !b.isOut)).toEqual([])
})

test('a row the person dismissed goes while the others hold still', async () => {
  const panel = await onAll()
  panel.click(buttonOf(panel, scopedRow(WORKER, 'd12'), 'Dismiss'))
  await panel.settle()
  await changeItems(panel, WORKER, items => withNew('d90')(items).filter(i => i.id !== 'd12'))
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

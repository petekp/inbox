import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { isKeyStop } from '../src/blocks'
import { GIVE_UP_MS } from '../src/out'
import { PRESS_GUARD_MS } from '../../core/view/timing'
import {
  AT_SHELL,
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
  pageRow,
  pathOf,
  projectId,
  reread,
  scopedRow,
  startedAfresh,
  terminalOf,
  toAll,
  withStepNoRowNames,
  writeAsks,
  visitAllAgain,
} from './agents'
import { CONTROLS_COPY } from '../../core/view/row-controls'
import { allOf, sessionFiles, setExtraTerminals } from './gpui-stand-in'

const { framesOf } = await import('./frames')

beforeEach(startedAfresh)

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

const blockOf = (panel: Panel, id: string) => panel.panel.blocks.find(b => b.id === id)
const foldText = (panel: Panel, id: string) => {
  const b = blockOf(panel, id)
  return b?.kind === 'fold' ? b.text : null
}
const rowsOf = (panel: Panel, a: Agent) =>
  panel.panel.blocks.flatMap(b => (b.kind === 'row' && b.opens === keyOf(a) ? [b.id] : []))

async function withLeadQuiet() {
  const panel = await openedOn(HERE)
  setExtraTerminals([terminalOf(LEAD)])
  for (const a of [LEAD, SAME_ID, WORKER]) await writeAsks(panel, a, false)
  toAll(panel)
  panel.paint()
  return panel
}

test('a project with nothing for the person takes one line, a press on it opens its page, and the way back leads to it', async () => {
  const panel = await withLeadQuiet()
  expect(blockOf(panel, projectId(LEAD))?.kind).toBe('work')
  openByName(panel, LEAD)
  expect(panel.panel.page.key).toBe(keyOf(LEAD))
  toAll(panel)
  expect(selectedOn(panel)).toBe(projectId(LEAD))
})

test('All lights the project of the session the person came back from until their next move', async () => {
  const panel = await onAll(LEAD)
  const isLit = () => found(panel.paint(), `press ${projectId(LEAD)}`).style.isFilled === true
  expect(isLit()).toBe(true)
  panel.press('j')
  expect(isLit()).toBe(false)
})

test('a goal shows three things that wait, and a press shows the rest in place', async () => {
  const panel = await onAll(HERE)
  const more = `more ${keyOf(HERE)}`
  expect(rowsOf(panel, HERE)).toHaveLength(3)
  expect(foldText(panel, more)).toBe('7 more open')
  panel.click(found(panel.paint(), `fold press ${more}`))
  panel.paint()
  expect(rowsOf(panel, HERE)).toHaveLength(10)
  expect(panel.panel.pages.top.is).toBe('all')
})

test('a press on a goal shows the steps left that no row names, and another hides them', async () => {
  const panel = await onAll(HERE)
  await withStepNoRowNames(panel, HERE, 'Release notes written')
  visitAllAgain(panel)
  const left = `left ${keyOf(HERE)}`
  const pressGoal = () => {
    panel.click(found(panel.paint(), `press goal ${keyOf(HERE)}`))
    later(PRESS_GUARD_MS + 1)
    panel.paint()
  }
  expect(blockOf(panel, left)).toBeUndefined()
  pressGoal()
  expect(blockOf(panel, left)).toMatchObject({ kind: 'note', text: 'Also left: Release notes written' })
  pressGoal()
  expect(blockOf(panel, left)).toBeUndefined()
})

test('j and k walk the rows and the lines that open in the order drawn, and enter on a line opens its page', async () => {
  const panel = await withLeadQuiet()
  const stops = stopIds(panel)
  const walked = (key: string) =>
    stops.map(() => {
      panel.press(key)
      panel.paint()
      return selectedOn(panel) ?? ''
    })
  const from = stops.indexOf(selectedOn(panel) ?? '')
  const around = [...stops.slice(from), ...stops.slice(0, from)]
  expect(stops).toContain(projectId(LEAD))
  expect(walked('j')).toEqual([...around.slice(1), ...around.slice(0, 1)])
  expect(walked('k')).toEqual(around.toReversed())
  while (selectedOn(panel) !== projectId(LEAD)) {
    panel.press('j')
    panel.paint()
  }
  panel.press('enter')
  panel.paint()
  expect(panel.panel.page.key).toBe(keyOf(LEAD))
})

test('a question on All folds and opens its answers as on its session’s own page', async () => {
  const options = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven']
  const labelsOf = (panel: Panel, id: string) =>
    panel.panel.blocks.flatMap(b =>
      b.kind === 'row' && b.id === id ? b.buttons.flatMap(k => (k.isFolded ? [] : [k.label])) : [],
    )
  const panel = await openedOn(HERE)
  const file = JSON.parse(fileOf(HERE, now()))
  for (const item of file.session.ledger.items) if (item.id === 'd12') Object.assign(item, { options, rec: 'Six' })
  sessionFiles.set(pathOf(HERE), JSON.stringify(file))
  await reread(panel)
  const answersOn = (row: string) => {
    const id = row.replace(/^row /, '')
    const shown = () => labelsOf(panel, id).filter(l => options.includes(l))
    const more = buttonOf(panel, row, CONTROLS_COPY.more)
    const folded = shown()
    panel.click(more)
    panel.paint()
    return { folded, all: shown() }
  }
  const onPage = answersOn(pageRow('d12'))
  toAll(panel)
  expect(answersOn(scopedRow(HERE, 'd12'))).toEqual(onPage)
  expect(onPage.folded).toEqual(['Six'])
  expect(onPage.all).toEqual(['Six', 'One', 'Two', 'Three', 'Four', 'Five', 'Seven'])
})

test('the cursor leaves a row that closes', async () => {
  const panel = await onAll(LEAD)
  buttonOf(panel, scopedRow(WORKER, 'd12'), 'Explain')
  await writeAsks(panel, WORKER, false)
  visitAllAgain(panel)
  expect(settledIds(panel)).not.toContain(scopedRow(WORKER, 'd12'))
  expect(stopIds(panel)).toContain(selectedOn(panel) ?? '')
})

test('a row whose answer was not taken shows past the three rows once the person comes back to All', async () => {
  const panel = await onAll(HERE)
  const answered = rowsOf(panel, HERE).find(id => id.startsWith('scoped:'))
  if (!answered) throw new Error('no row to answer')
  panel.click(buttonOf(panel, `row ${answered}`, 'Dismiss'))
  await panel.settle()
  openByName(panel, LEAD)
  toAll(panel)
  panel.paint()
  later(GIVE_UP_MS)
  await reread(panel)
  panel.paint()
  expect(rowsOf(panel, HERE)).toContain(answered)
})

test('a reply stays open past the three rows of the goal its session moves under', async () => {
  const panel = await onAll(LEAD)
  const row = scopedRow(HERE, 'd13')
  panel.click(buttonOf(panel, row, 'Reply'))
  const field = panel.panel.input?.state
  const { 'fleet.role': _role, ...labels } = terminalOf(HERE).labels
  setExtraTerminals([{ ...terminalOf(HERE), labels }, terminalOf(LEAD), terminalOf(SAME_ID), terminalOf(WORKER)])
  for (let draws = 0; draws < 3; draws += 1) panel.paint()
  await panel.settle()
  visitAllAgain(panel)
  const { blocks } = panel.panel
  const goal = blocks.findIndex(b => b.id === `goal ${keyOf(LEAD)}`)
  const fold = blocks.findIndex(b => b.id === `more ${keyOf(LEAD)}`)
  const above = blocks.slice(goal, fold).map(b => `row ${b.id}`)
  expect(blockOf(panel, projectId(HERE))).toBeUndefined()
  expect(above).toContain(row)
  expect(above).not.toContain(scopedRow(HERE, 'd14'))
  expect(field).toBeDefined()
  expect(panel.panel.input?.state).toBe(field)
})

test('the line over rows that are all settled does not call them open', async () => {
  const panel = await onAll(HERE)
  const file = JSON.parse(fileOf(HERE, now()))
  const { ledger } = file.session
  ledger.items = ledger.items.filter((i: { id: string }) => ['d11', 'd12', 'd13'].includes(i.id))
  file.session.prViews = { ...file.session.prViews, views: {}, branchRef: null }
  sessionFiles.set(pathOf(HERE), JSON.stringify(file))
  await reread(panel)
  visitAllAgain(panel)
  const more = `more ${keyOf(HERE)}`
  expect(foldText(panel, more)).toBe('1 more open')
  panel.click(buttonOf(panel, scopedRow(HERE, 'd13'), 'Dismiss'))
  await panel.settle()
  panel.paint()
  expect(foldText(panel, more)).toBe('1 more')
})

test('a session has a row in its project while its terminal is blocked, with no file read, and none once it ended or is back at its shell', async () => {
  const panel = await onAll(LEAD)
  const row = `row scoped-blocked ${WORKER.address}`
  const idsWhile = (status: string, program = terminalOf(WORKER).program, state = 'live') => {
    const worker = { ...terminalOf(WORKER, program), status, state }
    setExtraTerminals([terminalOf(LEAD), terminalOf(SAME_ID), worker])
    panel.paint()
    visitAllAgain(panel)
    return settledIds(panel)
  }
  await writeAsks(panel, WORKER, false)
  expect(idsWhile('working')).not.toContain(row)
  const ids = idsWhile('blocked')
  expect(ids).toContain(row)
  expect(ids.indexOf(row)).toBeGreaterThan(ids.indexOf(`press ${projectId(WORKER)}`))
  expect(idsWhile('error')).toContain(row)
  expect(idsWhile('blocked', AT_SHELL)).not.toContain(row)
  expect(idsWhile('blocked', undefined, 'exited')).not.toContain(row)
  idsWhile('blocked')
  expect(buttonOf(panel, row, 'Go there')).toBeDefined()
})

async function settledBlocks(panel: Panel) {
  for (let draws = 0; draws < 4; draws += 1) {
    panel.paint()
    later(3_000)
  }
  panel.paint()
  return panel.panel.blocks
}

test('a project opens and goes back to one line with no word cut, no jump and no gap in a connector', async () => {
  const panel = await withLeadQuiet()
  const quiet = await settledBlocks(panel)
  await writeAsks(panel, LEAD, true)
  visitAllAgain(panel)
  const busy = await settledBlocks(panel)
  expect([quiet, busy].map(all => all.find(b => b.id === projectId(LEAD))?.kind)).toEqual(['work', 'project'])
  for (const [from, to] of [
    [quiet, busy],
    [busy, quiet],
  ] as const) {
    const { jumps, cuts, gaps } = framesOf(
      [
        [0, from],
        [400, to],
      ],
      3_000,
      16,
    )
    expect({ jumps, cuts, gaps }).toEqual({ jumps: [], cuts: [], gaps: [] })
  }
})

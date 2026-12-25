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
  writeAsks,
} from './agents'
import { allOf, sessionFiles, setExtraTerminals } from './gpui-stand-in'

const { framesOf } = await import('./frames')
const { spacesOf } = await import('../src/paint-gaps')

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

const DOES = 'Checks the anchors'

async function headerBlocks(panel: Panel) {
  for (let draws = 0; draws < 4; draws += 1) {
    panel.paint()
    later(3_000)
  }
  panel.paint()
  return panel.panel.blocks.map(b => (b.kind === 'card' ? { ...b, sentence: DOES } : b))
}

async function writeQuiet(panel: Panel, a: Agent) {
  const file = JSON.parse(fileOf(a, now()))
  const { ledger } = file.session
  const overview = { ...ledger.overview, children: [] }
  const session = { ...file.session, stop: null, ledger: { ...ledger, items: [], overview } }
  sessionFiles.set(pathOf(a), JSON.stringify({ ...file, session }))
  await reread(panel)
}

const oneLineIds = (panel: Panel) => {
  settledIds(panel)
  return panel.panel.blocks.flatMap(b => (b.kind === 'card' && b.isOneLine ? [b.id] : []))
}

test('a coordinator inside a card takes one line once nothing in it needs the person, nor in the coordinators it runs', async () => {
  const panel = await onAll(LEAD)
  const { labels, ...terminal } = terminalOf(HERE)
  const underWorker = { ...terminal, labels: { ...labels, 'fleet.parent': keyOf(WORKER) } }
  setExtraTerminals([terminalOf(LEAD), terminalOf(SAME_ID), terminalOf(WORKER), underWorker])
  await writeQuiet(panel, WORKER)
  expect(oneLineIds(panel)).toEqual([])
  await writeQuiet(panel, HERE)
  expect(oneLineIds(panel)).toEqual([headerId(WORKER), headerId(HERE)])
  await writeQuiet(panel, SAME_ID)
  await writeQuiet(panel, LEAD)
  expect(oneLineIds(panel).toSorted()).toEqual([headerId(SAME_ID), headerId(WORKER), headerId(HERE)].toSorted())
})

test('the label of a one-line coordinator says what it does, since a narrow pane cuts the line', async () => {
  const panel = await onAll(LEAD)
  await writeQuiet(panel, SAME_ID)
  settledIds(panel)
  const sentence = panel.panel.blocks.flatMap(b =>
    b.id === headerId(SAME_ID) && b.kind === 'card' ? [b.sentence] : [],
  )
  expect(sentence[0]).toBeTruthy()
  expect(found(panel.paint(), `press ${headerId(SAME_ID)}`).label).toBe(`Open: box-2/t1, box-2, ${sentence[0]}`)
})

test('one-line coordinators stand together, apart from the row above them', async () => {
  const panel = await onAll(LEAD)
  await writeQuiet(panel, SAME_ID)
  await writeQuiet(panel, WORKER)
  settledIds(panel)
  const spaces = new Map(spacesOf(panel.panel.blocks, () => false).map(s => [s.block.id, s.above]))
  const [first, second] = oneLineIds(panel)
  expect(spaces.get(first ?? '')).toBeGreaterThan(0)
  expect(spaces.get(second ?? '')).toBe(0)
})

test('the name of a coordinator that leaves another card for its own fades to its size there', async () => {
  const panel = await onAll(LEAD)
  const inside = await headerBlocks(panel)
  const top = inside.map(b =>
    b.id === headerId(WORKER) && b.kind === 'card' ? { ...b, depth: 0, tree: [], isInside: false } : b,
  )
  const { shown } = framesOf(
    [
      [0, inside],
      [400, top],
    ],
    3_000,
    16,
  )
  const names = shown.filter(s => s.block === headerId(WORKER) && s.place.startsWith('card name'))
  expect(names.some(s => s.opacity < 0.1)).toBe(true)
  expect(names.at(-1)?.opacity).toBe(1)
})

test('a coordinator grows to two lines and back with its name still and no word cut', async () => {
  const panel = await onAll(LEAD)
  await writeAsks(panel, WORKER, false)
  const quiet = await headerBlocks(panel)
  await writeAsks(panel, WORKER, true)
  const busy = await headerBlocks(panel)
  for (const [from, to] of [
    [quiet, busy],
    [busy, quiet],
  ] as const) {
    const { jumps, cuts, gaps, shown } = framesOf(
      [
        [0, from],
        [400, to],
      ],
      3_000,
      16,
    )
    const inHeader = shown.filter(s => s.block === headerId(WORKER))
    const names = inHeader.filter(
      s => s.text === terminalOf(WORKER).labels['inbox.title'] && s.place.startsWith('card name'),
    )
    expect({ jumps, cuts, gaps }).toEqual({ jumps: [], cuts: [], gaps: [] })
    expect(names.length).toBeGreaterThan(0)
    expect(names.every(s => s.opacity === 1)).toBe(true)
    expect(inHeader.some(s => s.text === DOES && s.opacity < 0.1)).toBe(true)
  }
})

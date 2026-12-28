import './gpui-stand-in'
import { expect, test } from 'bun:test'
import { MIN_STEP_PT, STATUS_DEEPEST_DEPTH } from '../../core/view/layout'
import { demoSession } from '../../core/view/demo'
import { sessionView } from '../../core/view/session-view'
import { SETTLED_MS } from '../../core/view/timing'
import { AGENT, NOW, demoScreen, uiOn } from './fixtures'
import { EDGE, FILL_INSET, MARK_W, TEXT_X } from '../src/paint-theme'

const { layoutAtRest } = await import('./frames')
const { tabBlocks } = await import('../src/draw')

const NARROW_PANE = 140
const WIDE_PANE = 360

function deepStatusLineAt(paneWidth: number): number {
  const blocks = tabBlocks(demoScreen(), uiOn('overview'))
  const subject = blocks.find(b => b.kind === 'status' && b.depth > 0)
  if (subject === undefined) throw new Error('the demo Status has no nested line')
  const deepened = blocks.map(b => (b === subject ? { ...subject, depth: STATUS_DEEPEST_DEPTH } : b))
  const { placed } = layoutAtRest(deepened, {}, paneWidth - TEXT_X - EDGE)
  const line = [...placed.keys()].find(n => n.id === `indent ${subject.id}`)
  if (line?.style.left === undefined) throw new Error(`the Status line ${subject.id} is not drawn at a nesting`)

  return line.style.left
}

test('a Status line at the deepest nesting steps in less in a narrow pane, so its text keeps a column for whole words', () => {
  expect(deepStatusLineAt(WIDE_PANE)).toBe(STATUS_DEEPEST_DEPTH * MARK_W)
  expect(deepStatusLineAt(NARROW_PANE)).toBe(STATUS_DEEPEST_DEPTH * MIN_STEP_PT)
})

const NESTED_ASK = 'm3-d11'

function nestedAskButtonsAt(paneWidth: number): number {
  const blocks = tabBlocks(demoScreen(), uiOn('overview'))
  const { placed } = layoutAtRest(blocks, {}, paneWidth - TEXT_X - EDGE)
  const buttons = [...placed.keys()].find(n => n.id === `status buttons at ${NESTED_ASK}`)
  if (buttons?.style.left === undefined) throw new Error(`the Status line ${NESTED_ASK} has no buttons`)

  return buttons.style.left
}

test("a nested Status line's buttons start left of its text as the step shrinks, so a label keeps its words whole", () => {
  expect(nestedAskButtonsAt(WIDE_PANE)).toBe(MARK_W)
  expect(nestedAskButtonsAt(NARROW_PANE)).toBe(0)
})

const TREE_ASK = 'd12'

function treeAskMarkAt(paneWidth: number): number {
  const blocks = tabBlocks(demoScreen(), uiOn('needsYou')).map(b =>
    b.kind === 'row' && b.id === TREE_ASK ? { ...b, depth: 1, tree: [{ depth: 0, is: 'last' as const }] } : b,
  )
  const { placed } = layoutAtRest(blocks, {}, paneWidth - TEXT_X - EDGE)
  const row = [...placed.keys()].find(n => n.id === `row ${TREE_ASK}`)
  if (row?.style.pl === undefined) throw new Error(`the ask ${TREE_ASK} is not drawn`)

  return row.style.pl - (EDGE - FILL_INSET)
}

test("an ask in a session tree steps in as far as the tree's arm, at every pane width", () => {
  expect(treeAskMarkAt(WIDE_PANE)).toBe(MARK_W)
  expect(treeAskMarkAt(NARROW_PANE)).toBe(MIN_STEP_PT)
})

const SMALLEST_PANE = 144

function metGoalSession() {
  const s = demoSession(NOW, AGENT)
  const o = s.ledger.overview
  if (!o?.goal) throw new Error('the demo has no goal')
  const met = {
    ...o,
    goal: { ...o.goal, metAt: NOW },
    milestones: o.milestones.map(m => (m.id === 'm2' ? m : { ...m, status: 'done' as const })),
    lastLookAt: 0,
  }

  return { ...s, ledger: { ...s.ledger, overview: met } }
}

const HOLDS = { replies: {}, discarded: {}, shownSince: NOW, listInput: null }

const metGoalScreen = () => ({ ...demoScreen(), view: sessionView(metGoalSession(), NOW, SETTLED_MS, HOLDS) })

function goalButtonBoxesAt(paneWidth: number) {
  const blocks = tabBlocks(metGoalScreen(), uiOn('overview'))
  const { placed } = layoutAtRest(blocks, {}, paneWidth - TEXT_X - EDGE, false, paneWidth)
  const heading = blocks.find(b => b.id === 'goal heading')
  if (heading?.kind !== 'heading' || heading.buttons.length < 2) throw new Error('the met goal has no buttons')

  return heading.buttons.map(b => {
    const label = [...placed].find(([n]) => n.text === b.label)
    if (label === undefined) throw new Error(`the goal's ${b.label} is not drawn`)
    return { label: b.label, top: label[1].top, height: label[1].height }
  })
}

test("the goal's buttons share a line when wide, and in a pane too narrow for both each wraps whole to its own line in the plan's order", () => {
  const wide = goalButtonBoxesAt(WIDE_PANE)
  const narrow = goalButtonBoxesAt(SMALLEST_PANE)
  const [wideFirst, wideSecond] = wide
  const [narrowFirst, narrowSecond] = narrow
  if (!wideFirst || !wideSecond || !narrowFirst || !narrowSecond) throw new Error('the goal has fewer than two buttons')

  expect(narrow.map(b => b.label)).toEqual(wide.map(b => b.label))
  expect(wideSecond.top).toBe(wideFirst.top)
  expect(narrowSecond.top).toBeGreaterThanOrEqual(narrowFirst.top + narrowFirst.height)
  expect(narrow.map(b => b.height)).toEqual(wide.map(b => b.height))
})

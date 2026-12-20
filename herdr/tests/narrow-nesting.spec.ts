import './gpui-stand-in'
import { expect, test } from 'bun:test'
import { EDGE_PT, MIN_STEP_PT, MIN_TEXT_COLUMN_PT, STATUS_DEEPEST_DEPTH } from '../../core/view/layout'
import { demoSession } from '../../core/view/demo'
import { sessionView } from '../../core/view/session-view'
import { shownTabs } from '../../core/view/tabs'
import { SETTLED_MS } from '../../core/view/timing'
import { AGENT, NOW, demoScreen, uiOn } from './fixtures'
import { showsMetGoal } from '../src/screen'
import { EDGE, FILL_INSET, MARK_W, TEXT_X, paneFit } from '../src/paint-theme'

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

const NESTED_ASK = 's3-ask'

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

function closedRowMarkAt(paneWidth: number): number {
  const screen = demoScreen()
  const fold = tabBlocks(screen, uiOn('needsYou')).find(b => b.kind === 'fold' && 'closedFold' in b.change)
  if (fold?.kind !== 'fold' || !('closedFold' in fold.change)) throw new Error('the demo has no Closed fold')
  const blocks = tabBlocks(screen, uiOn('needsYou', { unfolded: [fold.change.closedFold] }))
  const closedRow = blocks.find(b => b.kind === 'row' && b.depth === 1 && b.tree === undefined)
  if (closedRow === undefined) throw new Error('the open Closed fold shows no row')
  const { placed } = layoutAtRest(blocks, {}, paneWidth - TEXT_X - EDGE)
  const row = [...placed.keys()].find(n => n.id === `row ${closedRow.id}`)
  if (row?.style.pl === undefined) throw new Error(`the closed row ${closedRow.id} is not drawn`)

  return row.style.pl - (EDGE - FILL_INSET)
}

test("a row under a Closed fold keeps its mark under the fold's label in a narrow pane", () => {
  expect(closedRowMarkAt(NARROW_PANE)).toBe(closedRowMarkAt(WIDE_PANE))
  expect(closedRowMarkAt(NARROW_PANE)).toBe(MARK_W)
})

const MET_GOAL_PANE = 202

test("in a narrow pane, a met goal's milestones step in less, so their deepest row keeps a text column", () => {
  const stepOf = (isGoalMet: boolean) => paneFit({ paneWidth: MET_GOAL_PANE, listHeight: null }, 1, isGoalMet).step
  const deepestText = (step: number, inset: number) =>
    MET_GOAL_PANE - 2 * EDGE_PT - MARK_W - inset - STATUS_DEEPEST_DEPTH * step
  expect(deepestText(stepOf(true), MARK_W)).toBe(MIN_TEXT_COLUMN_PT)
  expect(deepestText(stepOf(false), 0)).toBe(MIN_TEXT_COLUMN_PT)
})

test('only the Status tab with Help shut counts a met goal in the step, so tree rows on other tabs keep theirs', () => {
  const s = demoSession(NOW, AGENT)
  const o = s.ledger.overview
  if (!o?.goal) throw new Error('the demo has no goal')
  const met = {
    ...o,
    goal: { ...o.goal, metAt: NOW },
    milestones: o.milestones.map(m => ({ ...m, status: 'done' as const })),
  }
  const holds = { replies: {}, discarded: {}, shownSince: NOW, listInput: null }
  const metView = sessionView({ ...s, ledger: { ...s.ledger, overview: met } }, NOW, SETTLED_MS, holds)
  const metScreen = { is: 'inbox' as const, view: metView }
  const openScreen = { is: 'inbox' as const, view: demoScreen().view }
  const shown = (screen: Parameters<typeof showsMetGoal>[0], isHelpShown: boolean) =>
    shownTabs().map(t => [t.id, showsMetGoal(screen, { tab: t.id, isHelpShown })])

  expect(shown(metScreen, false)).toEqual([
    ['overview', true],
    ['needsYou', false],
    ['findings', false],
    ['prs', false],
  ])
  expect(shown(metScreen, true).every(([, isMet]) => isMet === false)).toBe(true)
  expect(shown(openScreen, false).every(([, isMet]) => isMet === false)).toBe(true)
  expect(showsMetGoal({ is: 'message' }, { tab: 'overview', isHelpShown: false })).toBe(false)
  expect(showsMetGoal(null, { tab: 'overview', isHelpShown: false })).toBe(false)
})

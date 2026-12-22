import './gpui-stand-in'
import { expect, test } from 'bun:test'
import { EDGE_PT, MIN_STEP_PT, MIN_TEXT_COLUMN_PT, STATUS_DEEPEST_DEPTH } from '../../core/view/layout'
import { demoSession } from '../../core/view/demo'
import { sessionView } from '../../core/view/session-view'
import { shownTabs } from '../../core/view/tabs'
import { SETTLED_MS } from '../../core/view/timing'
import { DONE_FOLD_PAGE } from '../../core/view/status-folds'
import { AGENT, NOW, demoScreen, uiOn } from './fixtures'
import { showsMetGoal } from '../src/screen'
import { HERDR_LOOK } from '../src/controller'
import { freshUi } from '../../core/view/ui-controller-types'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { readSession } from '../../core/remote/herdr-read'
import { EDGE, FILL_INSET, MARK_W, TEXT_X, paneFit } from '../src/paint-theme'

const { layoutAtRest } = await import('./frames')
const { tabBlocks } = await import('../src/draw')
const { fittedScreen } = await import('../src/fetched')
const { ReflowHold } = await import('../src/reflow-hold')
const { PressQueue } = await import('../src/press-queue')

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

const SMALLEST_PANE = 144

function metGoalSession() {
  const s = demoSession(NOW, AGENT)
  const o = s.ledger.overview
  if (!o?.goal) throw new Error('the demo has no goal')
  const met = {
    ...o,
    goal: { ...o.goal, metAt: NOW },
    milestones: o.milestones.map(m => ({ ...m, status: 'done' as const })),
    serves: { ...o.serves, s7: 'm2', s8: 'm2' },
  }

  return { ...s, ledger: { ...s.ledger, overview: met } }
}

const QUIET_IO = {
  now: () => NOW,
  random: () => 0,
  write: async () => null,
  isGone: async () => false,
  claim: async () => false,
  wake: async () => {},
}

const HOLDS = { replies: {}, discarded: {}, shownSince: NOW, listInput: null }

const metGoalScreen = () => ({ ...demoScreen(), view: sessionView(metGoalSession(), NOW, SETTLED_MS, HOLDS) })

function fittedAt(paneWidth: number, session = metGoalSession()) {
  const source = { host: 'claude-code' as const, agent: AGENT, sessionId: 's1', terminal: 't1', writtenAt: NOW }
  const look = {
    followed: {
      is: 'session' as const,
      terminal: 't1',
      sessionId: 's1',
      machine: null,
      appHome: null,
      agent: 'Claude',
    },
    queue: new PressQueue(QUIET_IO),
    unreachable: null,
    place: { machine: null },
    read: readSession(JSON.stringify(herdrEnvelope(source, session))),
    paneWidth,
    listHeight: null,
    reflow: new ReflowHold(),
  }
  const ui = { ...freshUi(HERDR_LOOK, 'overview'), statusUnfolded: ['m2-done'] }
  const { screen, fit } = fittedScreen(look, ui, sessionView(session, NOW, SETTLED_MS, HOLDS), NOW, 1)
  if (screen.is !== 'inbox') throw new Error('the met goal session shows no inbox')

  return { blocks: screen.blocks, fit }
}

function metGoalLinesAt(paneWidth: number) {
  const { blocks, fit } = fittedAt(paneWidth)
  const { placed } = layoutAtRest(blocks, {}, fit.rowTextRoom)
  const leftOf = (id: string) => {
    const drawing = [...placed.keys()].find(n => n.id === `drawing ${id}`)
    const line = [...placed.keys()].find(n => n.id === `indent ${id}`)
    if (drawing?.style.left === undefined || line?.style.left === undefined) throw new Error(`${id} is not drawn`)

    return drawing.style.left + line.style.left
  }

  return { milestone: leftOf('m2'), doneRow: leftOf('s7') }
}

test("in the smallest pane, a met goal's milestones step in one step and an open done fold's rows sit level with it, so a deep row keeps whole words", () => {
  expect(metGoalLinesAt(WIDE_PANE)).toEqual({ milestone: MARK_W, doneRow: MARK_W + 2 * MARK_W })
  expect(metGoalLinesAt(SMALLEST_PANE)).toEqual({ milestone: MIN_STEP_PT, doneRow: MIN_STEP_PT + MIN_STEP_PT })
})

function manyDoneSession() {
  const session = metGoalSession()
  const o = session.ledger.overview
  const done = o.subjects.find(x => x.id === 's7')
  if (!done) throw new Error('the demo has no done subject s7')
  const more = Array.from({ length: DONE_FOLD_PAGE + 1 }, (_, n) => ({
    ...done,
    id: `d${n}`,
    closedAt: (done.closedAt ?? NOW) - (n + 1) * 60_000,
  }))
  const serves = { ...o.serves, ...Object.fromEntries(more.map(x => [x.id, 'm2'])) }

  return { ...session, ledger: { ...session.ledger, overview: { ...o, subjects: [...o.subjects, ...more], serves } } }
}

test("a leveled done fold's Show earlier line joins its milestone's column with an arm, as the rows above it do", () => {
  const earlier = fittedAt(SMALLEST_PANE, manyDoneSession()).blocks.find(b => b.id.startsWith('m2-done-earlier'))
  if (earlier?.kind !== 'more') throw new Error('the open done fold shows no Show earlier line')

  expect(earlier.tree?.[0]?.depth).toBe(0)
})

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

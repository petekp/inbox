import './gpui-stand-in'
import { expect, setDefaultTimeout, test } from 'bun:test'
import type { Block } from '../src/blocks'
import { demoSession } from '../../core/view/demo'
import { sessionView } from '../../core/view/session-view'
import { SETTLED_MS } from '../../core/view/timing'
import { removeGoal, restoreGoal } from '../../core/domain/status-goal-ops'
import { parseStatus } from '../../core/domain/status'
import { applyStatus } from '../../core/domain/status-ops'

const { framesOf } = await import('./frames')
const { tabBlocks } = await import('../src/draw')
const { AGENT, NOW, demoScreen, uiOn } = await import('./fixtures')

setDefaultTimeout(60_000)

type Overview = NonNullable<ReturnType<typeof demoSession>['ledger']['overview']>

function statusOf(change: (o: Overview) => Overview): Block[] {
  const s = demoSession(NOW, AGENT)
  const holds = { replies: {}, discarded: {}, shownSince: NOW, listInput: null }
  const overview = s.ledger.overview
  if (!overview) throw new Error('the demo session has no Status')
  const ledger = { ...s.ledger, overview: change(overview) }
  const view = sessionView({ ...s, ledger }, NOW, SETTLED_MS, holds)

  return tabBlocks({ ...demoScreen(), view }, uiOn('overview'))
}

const PATH_FROM_SUBJECT_TO_MILESTONE =
  /^(stroke s1 path bottom|stroke (c1|c3|c4) path |space path (c1|c3|c4|m3)|stroke m3 path top)/
const SHOWN_EARLIER = 0.05

for (const undoAt of [150, 220, 450]) {
  test(`after Undo ${undoAt} ms after Remove on the Status goal, the path from a subject down to the next milestone shows as soon as both of them do`, () => {
    const kept = statusOf(o => o)
    const removed = statusOf(o => removeGoal(o, 1))
    const restored = statusOf(o => restoreGoal(removeGoal(o, 1)))
    const { fading, strokes } = framesOf(
      [
        [0, kept],
        [0, removed, 'input'],
        [undoAt, restored, 'input'],
      ],
      undoAt + 1200,
    )
    const opacityOf = (id: string, at: number) => fading.find(f => f.id === id && f.at === at)?.opacity ?? 1
    const late = strokes
      .filter(s => s.at > undoAt && PATH_FROM_SUBJECT_TO_MILESTONE.test(s.id))
      .filter(s => s.opacity < Math.min(opacityOf('box s1', s.at), opacityOf('box m3', s.at)) - SHOWN_EARLIER)
      .map(s => `${s.id} at ${s.at}: ${s.opacity.toFixed(2)}, milestone ${opacityOf('box m3', s.at).toFixed(2)}`)
    expect(late).toEqual([])
  })
}

const PATH_ROUND_DROPPED_SUBJECT = /^stroke (m5 path bottom|s5 path top|s5 arm )/

test('after Undo long after Remove on the Status goal of a page with a dropped milestone, the path round a subject shows no sooner than what it joins', () => {
  const answer = parseStatus('DROP: Release notes | Ship it')
  if (answer === null) throw new Error('the DROP answer does not parse')
  const askIds = new Set(demoSession(NOW, AGENT).ledger.items.map(i => i.id))
  const drop = (o: Overview) => applyStatus(o, answer, NOW, askIds) ?? o
  const removed = statusOf(o => removeGoal(drop(o), 1))
  const restored = statusOf(o => restoreGoal(removeGoal(drop(o), 1)))
  const undoneAt = 10161
  const { fading, strokes } = framesOf(
    [
      [0, statusOf(o => o)],
      [2, statusOf(drop), 'input'],
      [82, removed, 'input'],
      [10081, removed, 'input'],
      [undoneAt, restored, 'input'],
    ],
    undoneAt + 1200,
  )
  const after = strokes.filter(s => s.at > undoneAt)
  const strokeAt = (id: string, at: number) => after.find(s => s.id === id && s.at === at)?.opacity ?? 1
  const milestoneAt = (at: number) => fading.find(f => f.id === 'box m5' && f.at === at)?.opacity ?? 1
  const aheadOfMilestone = after
    .filter(s => PATH_ROUND_DROPPED_SUBJECT.test(s.id) && s.opacity > milestoneAt(s.at) + SHOWN_EARLIER)
    .map(s => `${s.id} at ${s.at}: ${s.opacity.toFixed(2)}, milestone ${milestoneAt(s.at).toFixed(2)}`)
  const aheadOfPathAbove = after
    .filter(s => s.id === 'stroke s1 path bottom' && s.opacity > strokeAt('stroke s1 path top', s.at) + SHOWN_EARLIER)
    .map(
      s => `${s.id} at ${s.at}: ${s.opacity.toFixed(2)}, path above ${strokeAt('stroke s1 path top', s.at).toFixed(2)}`,
    )
  expect({ aheadOfMilestone, aheadOfPathAbove }).toEqual({ aheadOfMilestone: [], aheadOfPathAbove: [] })
})

const COLUMN_FROM_SUBJECT_TO_CHILD = ['stroke s1 column 0 bottom', 'space column c1 1', 'stroke c1 column 1 top']

test('a Status answer while lines still glide after Undo on the Status goal leaves the column between two lines that stay in place drawn', () => {
  const restoredWithChild = (o: Overview): Overview => {
    const restored = restoreGoal(removeGoal(o, 1))
    const [child] = restored.children
    if (!child) throw new Error('the demo Status has no children')
    const added = {
      ...child,
      id: 'c9',
      ref: 'c9',
      name: 'Probe the flick',
      subjectId: 's1',
      startedAt: NOW - 1000,
      lastActivityAt: NOW - 1000,
    }
    return { ...restored, children: [...restored.children, added] }
  }
  const answerAt = 700
  const { strokes } = framesOf(
    [
      [0, statusOf(o => o)],
      [0, statusOf(o => removeGoal(o, 1)), 'input'],
      [450, statusOf(o => restoreGoal(removeGoal(o, 1))), 'input'],
      [answerAt, statusOf(restoredWithChild)],
    ],
    answerAt + 1500,
  )
  const faded = strokes
    .filter(s => s.at >= answerAt && COLUMN_FROM_SUBJECT_TO_CHILD.includes(s.id) && s.opacity < 1)
    .map(s => `${s.id} at ${s.at}: ${s.opacity.toFixed(2)}`)
  expect(faded).toEqual([])
})

test('a goal that is met moves its text to the text column with no text jumping sideways', () => {
  const met = statusOf(o => (o.goal ? { ...o, goal: { ...o.goal, metAt: NOW } } : o))
  const { jumps } = framesOf(
    [
      [0, statusOf(o => o)],
      [100, met],
    ],
    1200,
  )
  expect(jumps).toEqual([])
})

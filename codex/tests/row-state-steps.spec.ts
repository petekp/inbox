import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  ENTER_FADE_MS,
  LEAVE_FADE_MS,
  ROW_STATE_MS,
  SLIDE_PX,
  drawsFormLeft,
  drawsPanel,
  enterDelayMs,
  leaveFaintMs,
  moveMs,
  stepRow,
} from '../../core/view/row-motion'
import { FRAME_MS, HEIGHT_SETTLE_MS, springStep } from '../../core/view/springs'
import { LINE_PT } from '../../core/view/layout'
import type { RowState, RowTarget, RowTrack } from '../../core/view/row-motion'

const ROW_STATES: RowState[] = [
  'entering',
  'closed',
  'opening',
  'open',
  'closing',
  'settling',
  'settled',
  'undoing',
  'leaving',
]
const ROW_TARGETS: RowTarget[] = ['closed', 'open', 'settled', 'undoing', 'gone']
const RESTS: Record<RowTarget, RowState | null> = {
  closed: 'closed',
  open: 'open',
  settled: 'settled',
  undoing: 'undoing',
  gone: null,
}

const OPEN_FORM = new Set<RowState>(['opening', 'open', 'closing', 'settling'])
const trackOf = (state: RowState, hasOpenForm = OPEN_FORM.has(state)): RowTrack => ({ state, since: 0, hasOpenForm })

test('every row state reaches every target, a row drawing its panel keeps it until its height has shrunk over it, and a settling row draws none', () => {
  for (const state of ROW_STATES)
    for (const target of ROW_TARGETS) {
      const first = stepRow(trackOf(state), target, 0)
      if (drawsPanel(trackOf(state)) && first && first.state !== 'settling')
        assert.ok(drawsPanel(first), `${state} toward ${target} dropped its panel as ${first.state}`)
      if (first?.state === 'settling') assert.equal(drawsPanel(first), false, `${state} toward ${target}`)
      let track = first
      for (let n = 0; n < 2 && track && track.state !== RESTS[target]; n++)
        track = stepRow(track, target, track.since + moveMs(track))
      assert.equal(track?.state ?? null, RESTS[target], `${state} toward ${target}`)
      if (track) assert.equal(track.hasOpenForm, track.state === 'open', `${state} toward ${target}`)
    }
  assert.equal(drawsPanel(stepRow(trackOf('open'), 'gone', 0)!), true)
  assert.equal(drawsPanel(stepRow(trackOf('closed'), 'gone', 0)!), false)
})

test('a row turned around mid-move starts the new move at once, and with reduced motion every move ends as it starts', () => {
  assert.equal(stepRow(trackOf('closing'), 'open', 50)?.state, 'opening')
  assert.equal(stepRow(trackOf('opening'), 'closed', 50)?.state, 'closing')
  assert.equal(stepRow(trackOf('settling'), 'open', 50)?.state, 'opening')
  assert.equal(stepRow(trackOf('entering', false), 'open', 50)?.state, 'opening')
  const closing = trackOf('closing')
  assert.equal(stepRow(closing, 'closed', 50), closing)
  for (const state of ROW_STATES)
    for (const target of ROW_TARGETS)
      assert.equal(
        stepRow(trackOf(state), target, 0, false, true)?.state ?? null,
        RESTS[target],
        `${state} toward ${target}`,
      )
  assert.deepEqual(stepRow(undefined, 'open', 0, true), { state: 'entering', since: 0, hasOpenForm: true })
  assert.equal(stepRow(undefined, 'closed', 0, true)?.hasOpenForm, false)
  assert.equal(stepRow(undefined, 'closed', 0, true, true)?.state, 'closed')
  assert.equal(stepRow(undefined, 'open', 0)?.state, 'open')
  const settledIn = stepRow(undefined, 'settled', 0, true)
  assert.equal(settledIn?.state, 'entering')
  assert.equal(stepRow(settledIn!, 'settled', ROW_STATE_MS.entering)?.state, 'settled')
})

test('a row Undo brought back that opens or closes before its settled form shows faint keeps that fade, moving from when Undo did, and one moved after moves on its own', () => {
  const settled: RowTrack = { state: 'settled', since: 0, hasOpenForm: false }
  const faintAt = 1000 + leaveFaintMs(1)
  for (const [undoTo, then, state] of [
    ['closed', 'open', 'opening'],
    ['open', 'closed', 'closing'],
  ] as const) {
    const undone = stepRow(settled, undoTo, 1000)
    if (!undone) throw new Error(`Undo to ${undoTo} left no track`)
    const moved = stepRow(undone, then, faintAt - 1)
    assert.deepEqual(moved, { state, since: 1000, hasOpenForm: true, leavesSettled: true }, undoTo)
    assert.ok(moved && drawsFormLeft(moved, 1000 + LEAVE_FADE_MS), undoTo)
    assert.deepEqual(stepRow(undone, then, faintAt), {
      state,
      since: faintAt,
      hasOpenForm: true,
    })
  }
})

test('an entering space’s content waits until the space is within half the slide of open, and its fade ends as the space rests', () => {
  assert.equal(enterDelayMs(0), 0)
  for (const height of [LINE_PT, 2 * LINE_PT, 100, 400, 2000]) {
    const wait = enterDelayMs(height)
    const isCapped = wait === HEIGHT_SETTLE_MS - ENTER_FADE_MS
    const opened = springStep({ x: 0, v: 0 }, height, wait).x
    const frameBefore = springStep({ x: 0, v: 0 }, height, wait - FRAME_MS).x
    assert.ok(isCapped || height - opened <= SLIDE_PX / 2, `${height} px is ${height - opened} px from open`)
    assert.ok(isCapped || height - frameBefore > SLIDE_PX / 2, `${height} px waits a frame longer than it needs`)
    assert.ok(wait + ENTER_FADE_MS <= HEIGHT_SETTLE_MS, `${height} px fades past its rest`)
  }
})

test('a space that already moves toward open waits less than one of the same height that starts at rest', () => {
  const atRest = enterDelayMs(100)
  const moving = enterDelayMs(100, { x: 0, v: 500 })
  assert.ok(moving < atRest, `${moving} ms moving, ${atRest} ms at rest`)
})

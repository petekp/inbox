import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LEAVE_FADE_MS, ROW_STATE_MS } from '../../core/view/row-motion'
import {
  demoOverview,
  holds,
  HOUR,
  milestoneOf,
  movedEl,
  openStatus,
  setOverview,
  waitOut,
  withSecondUnderFade,
  workRow,
} from './status-tab-fixture'
import { inTab } from './tab-harness'

test("once seen, a done milestone's finished work fades out, then its space closes, and the milestone's line stays on its element with no fold", async context => {
  await inTab(async ({ state, settle, after, fades, moves }) => {
    const now = Date.now()
    const overview = withSecondUnderFade(demoOverview(now), now)
    setOverview(state, { ...overview, lastLookAt: now - 60 * HOUR })
    const reread = await openStatus({}, settle, after)
    const line = movedEl('goal-m1')
    assert.equal(workRow('s12') === null, false, 'the unseen finished work is not drawn')

    fades.length = 0
    moves.length = 0
    setOverview(state, { ...overview, lastLookAt: now })
    await reread()
    assert.equal(movedEl('goal-m1') === line, true, "the milestone's line is drawn on a new element")
    assert.ok(
      fades.some(f => f.to === 0 && f.delay === 0 && holds('s12')(f.el)),
      'the finished work does not fade out',
    )
    const shrink = moves.find(m => m.heights.at(-1) === 0 && holds('s12')(movedEl(m.key)))
    assert.equal(shrink?.delay, LEAVE_FADE_MS, 'the space closes before the finished work has faded')

    await waitOut(after, ROW_STATE_MS.leaving)
    assert.equal(workRow('s12') === null, true, 'the finished work stays drawn')
    assert.equal(milestoneOf(state, 'm1').rows.length, 0)
    assert.equal(movedEl('goal-m1')?.querySelector('button, .icon') === null, true, 'the milestone still opens')
  }, context)
})

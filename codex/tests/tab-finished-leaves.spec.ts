import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LEAVE_FADE_MS, ROW_STATE_MS } from '../../core/view/row-motion'
import {
  demoOverview,
  holds,
  HOUR,
  movedEl,
  openStatus,
  setOverview,
  waitOut,
  withSecondUnderFade,
  workRow,
} from './status-tab-fixture'
import { inTab } from './tab-harness'

test("once seen, finished work in the open fold fades out, then its space closes, and the finished milestone's line stays on its element", async context => {
  await inTab(async ({ state, settle, after, fades, moves }) => {
    const now = Date.now()
    const overview = withSecondUnderFade(demoOverview(now), now)
    setOverview(state, { ...overview, lastLookAt: now - 60 * HOUR })
    const reread = await openStatus({ statusUnfolded: ['finished-work'] }, settle, after)
    const milestoneLine = () => document.querySelector('[data-work~="m1"]')
    const line = milestoneLine()
    assert.equal(line === null, false, 'the finished milestone is not drawn')
    assert.equal(workRow('s12') === null, false, 'the unseen finished work is not drawn')

    fades.length = 0
    moves.length = 0
    setOverview(state, { ...overview, lastLookAt: now })
    await reread()
    assert.equal(milestoneLine() === line, true, "the milestone's line is drawn on a new element")
    assert.ok(
      fades.some(f => f.to === 0 && f.delay === 0 && holds('s12')(f.el)),
      'the finished work does not fade out',
    )
    const shrink = moves.find(m => m.heights.at(-1) === 0 && holds('s12')(movedEl(m.key)))
    assert.equal(shrink?.delay, LEAVE_FADE_MS, 'the space closes before the finished work has faded')

    await waitOut(after, ROW_STATE_MS.leaving)
    assert.equal(workRow('s12') === null, true, 'the finished work stays drawn')
  }, context)
})

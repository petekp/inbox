import assert from 'node:assert/strict'
import { test } from 'node:test'
import { demoOverview, finished, foldButton, goalOf, HOUR, openStatus, setOverview } from './status-tab-fixture'
import { inTab } from './tab-harness'

const reported = (id: string) => document.querySelector(`[data-work~="${id}"]`) !== null

test('under a goal, the tab reports each open milestone as on screen, and none of the finished work its shut fold counts', async context => {
  await inTab(async ({ state, settle, after }) => {
    const now = Date.now()
    const overview = demoOverview(now)
    const piece = finished('s21', 'Piece', now - HOUR)
    setOverview(state, { ...overview, lastLookAt: now - 60 * HOUR, subjects: [...overview.subjects, piece] })
    await openStatus({}, settle, after)
    const milestoneIds = goalOf(state).milestones.map(m => m.id)

    assert.ok(milestoneIds.length > 0)
    assert.deepEqual(milestoneIds.filter(reported), milestoneIds)
    assert.match(foldButton('done')?.textContent ?? '', /^5 done/)
    assert.deepEqual(['s21', 'm1', 'm4'].filter(reported), [])
  }, context)
})

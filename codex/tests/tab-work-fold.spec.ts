import assert from 'node:assert/strict'
import { test } from 'node:test'
import { demoOverview, finished, holds, HOUR, movedEl, openStatus, setOverview, workRow } from './status-tab-fixture'
import { inTab } from './tab-harness'

test('open work that joins the open fold of work the goal does not need fades in once its space has opened', async context => {
  await inTab(async ({ state, settle, after, fades, moves }) => {
    const now = Date.now()
    const overview = demoOverview(now)
    const working = (id: string, name: string) => ({
      ...finished(id, name, now - 2 * HOUR),
      status: 'working' as const,
      closedAt: null,
    })
    const base = {
      ...overview,
      lastLookAt: now,
      subjects: [...overview.subjects, working('s21', 'Pressure curve'), working('s22', 'Pinch sound')],
      serves: { ...overview.serves, s21: 'none', s22: 'none' },
    }
    setOverview(state, base)
    const reread = await openStatus({ statusUnfolded: ['more-open-work'] }, settle, after)
    assert.equal(workRow('s21') === null, false, 'the open fold does not list its rows')

    fades.length = 0
    moves.length = 0
    setOverview(state, {
      ...base,
      subjects: [...base.subjects, working('s23', 'Pinch strength')],
      serves: { ...base.serves, s23: 'none' },
    })
    await reread()
    const holdsJoined = holds('s23')
    assert.ok(
      moves.some(m => m.heights[0] === 0 && holdsJoined(movedEl(m.key))),
      'the row does not grow in',
    )
    const fadeIn = fades.find(f => f.from === 0 && f.to === 1 && holdsJoined(f.el))
    assert.ok(fadeIn !== undefined && fadeIn.delay > 0, 'the row shows before its space has opened')
  }, context)
})

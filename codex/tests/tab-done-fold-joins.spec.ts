import assert from 'node:assert/strict'
import { test } from 'node:test'
import { doneFoldOf, finished, holds, openStatus, setOverview, withFinishedUnderPinch } from './done-fold-fixture'
import { inTab } from './tab-harness'

test('a subject that finishes into an open done fold fades in once its space has opened', async context => {
  await inTab(async ({ state, settle, after, fades, moves }) => {
    const now = Date.now()
    withFinishedUnderPinch(state, now)
    const reread = await openStatus({ statusUnfolded: [doneFoldOf(state, 'm2').id] }, settle, after)
    const overview = state.ledger.overview
    if (!overview) throw new Error('the Status is gone')

    fades.length = 0
    moves.length = 0
    setOverview(state, {
      ...overview,
      subjects: [...overview.subjects, finished('s11', 'Pinch strength', now - 4 * 60 * 60_000)],
      serves: { ...overview.serves, s11: 'm2' },
    })
    await reread()
    const holdsJoined = holds('s11')
    assert.ok(
      moves.some(m => m.heights[0] === 0 && holdsJoined(document.querySelector(`[data-motion="${m.key}"]`))),
      'the finished row does not grow in',
    )
    const fadeIn = fades.find(f => f.from === 0 && f.to === 1 && holdsJoined(f.el))
    assert.ok(fadeIn !== undefined, 'the finished row shows at full opacity while its space opens')
    assert.ok(fadeIn.delay > 0, 'the finished row fades in before its space has opened')
  }, context)
})

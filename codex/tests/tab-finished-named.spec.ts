import assert from 'node:assert/strict'
import { test } from 'node:test'
import { demoOverview, finished, HOUR, openStatus, setOverview } from './status-tab-fixture'
import { inTab } from './tab-harness'

const reported = (id: string) => document.querySelector(`[data-work~="${id}"]`) !== null

function withFinished(now: number) {
  const overview = demoOverview(now)
  const more = ['s21', 's22', 's23', 's24'].map((id, n) => finished(id, `Piece ${n}`, now - (n + 2) * HOUR))

  return { ...overview, lastLookAt: now - 60 * HOUR, subjects: [...overview.subjects, ...more] }
}

test('with no goal, the tab reports as on screen each subject a finished-work line names, and none it only counts', async context => {
  await inTab(async ({ state, settle, after }) => {
    setOverview(state, { ...withFinished(Date.now()), goal: null, milestones: [], serves: {} })
    await openStatus({}, settle, after)
    const named = document.querySelector('[data-work="s21 s22"]')

    assert.match(named?.textContent ?? '', /Done: Piece 0, Piece 1, \+2 more/)
    assert.deepEqual(['s23', 's24'].filter(reported), [])
  }, context)
})

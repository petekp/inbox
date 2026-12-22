import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ROW_STATE_MS } from '../../core/view/row-motion'
import { demoOverview, finished, goalOf, HOUR, movedEl, openStatus, setOverview, waitOut } from './status-tab-fixture'
import { inTab } from './tab-harness'

test("a met goal's milestones leave and one line that takes no press names them, once their finished work was seen", async context => {
  await inTab(async ({ state, settle, after, fades }) => {
    const now = Date.now()
    const closedAt = now - 2 * HOUR
    const overview = demoOverview(now)
    const met = {
      ...overview,
      goal: overview.goal ? { ...overview.goal, metAt: now - HOUR } : null,
      subjects: overview.subjects.map(s => finished(s.id, s.name, closedAt)),
      children: [],
      askSubjects: {},
      milestones: overview.milestones.map(m => ({ ...m, status: 'done' as const, changedAt: closedAt, closedAt })),
    }
    setOverview(state, { ...met, lastLookAt: now - 60 * HOUR })
    const reread = await openStatus({}, settle, after)
    const namesLine = () => document.querySelector<HTMLElement>('.milestones-line')
    assert.equal(namesLine() === null, true)
    assert.equal(movedEl('goal-m1') === null, false)

    fades.length = 0
    setOverview(state, { ...met, lastLookAt: now })
    await reread()
    assert.equal(namesLine()?.textContent, goalOf(state).milestonesLine)
    assert.equal(namesLine()?.querySelector('button') === null, true)
    assert.ok(
      fades.some(f => f.el === namesLine() && f.from === 0 && f.to === 1),
      'the line that names the milestones does not fade in',
    )
    await waitOut(after, ROW_STATE_MS.leaving)
    assert.equal(movedEl('goal-m1') === null, true, 'the milestones stay drawn beside the line that names them')
  }, context)
})

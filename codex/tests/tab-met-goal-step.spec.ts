import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EDGE_PT, MARK_PT, MIN_TEXT_COLUMN_PT, STATUS_DEEPEST_DEPTH } from '../../core/view/layout'
import { demoOverview, finished, goalOf, HOUR, openStatus, setOverview, withSecondUnderFade } from './done-fold-fixture'
import { inTab } from './tab-harness'

const NARROW_TAB = 202

const statusStep = () => parseFloat(document.documentElement.style.getPropertyValue('--status-step'))

const isStepGliding = () => document.documentElement.classList.contains('status-step-glides')

const deepestTextAt = (step: number, inset: number) =>
  NARROW_TAB - 2 * EDGE_PT - MARK_PT - inset - STATUS_DEEPEST_DEPTH * step

test("in a narrow tab, a met goal's milestones step in less, so their deepest row keeps a text column, and the step glides back once the goal is open again", async context => {
  await inTab(async ({ state, settle, after }) => {
    const now = Date.now()
    const overview = withSecondUnderFade(demoOverview(now), now)
    const met = {
      ...overview,
      lastLookAt: now,
      goal: overview.goal ? { ...overview.goal, metAt: now - HOUR } : null,
      subjects: overview.subjects.map(s => finished(s.id, s.name, now - 2 * HOUR)),
      children: [],
      askSubjects: {},
      milestones: overview.milestones.map(m => ({
        ...m,
        status: 'done' as const,
        changedAt: now - 2 * HOUR,
        closedAt: now - 2 * HOUR,
      })),
    }
    setOverview(state, met)
    const goal = goalOf(state)
    const done = goal.milestones.find(m => m.id === 'm1')
    if (!goal.isMet || !goal.milestonesFold || !done?.foldId) throw new Error('the goal is not met with a done fold')
    Object.defineProperty(document.body, 'clientWidth', { value: NARROW_TAB, configurable: true })
    const reread = await openStatus({ statusUnfolded: [goal.milestonesFold.id, done.foldId] }, settle, after)

    assert.equal(deepestTextAt(statusStep(), MARK_PT), MIN_TEXT_COLUMN_PT)
    assert.equal(isStepGliding(), false)

    setOverview(state, { ...overview, lastLookAt: now })
    await reread()
    assert.equal(goalOf(state).isMet, false)
    assert.equal(deepestTextAt(statusStep(), 0), MIN_TEXT_COLUMN_PT)
    assert.equal(isStepGliding(), true)
  }, context)
})

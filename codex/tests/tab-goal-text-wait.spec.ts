import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LEAVE_FADE_MS } from '../../core/view/row-motion'
import { demoOverview, openStatus, setOverview } from './status-tab-fixture'
import { inTab } from './tab-harness'

test("the goal's text changes height once the steps that leave have faded, and keeps the name of a goal that starts", async context => {
  await inTab(async ({ state, moves, fades, settle, after }) => {
    const overview = demoOverview(Date.now())
    const suggestion = overview.suggestions?.[0]
    if (!suggestion || !overview.goal) throw new Error('the demo has no goal or no suggestion')
    setOverview(state, overview)
    const reread = await openStatus({}, settle, after)
    const textMove = () => moves.findLast(m => m.key === 'goal-text')
    const nameFades = (from: number) =>
      fades.slice(from).filter(f => f.el.dataset.motion === 'goal-text' || f.el.tagName === 'H1').length

    setOverview(state, { ...overview, goal: null, milestones: [] })
    await reread()
    assert.equal(textMove()?.delay, LEAVE_FADE_MS)
    await after(2_000)

    const fadesBefore = fades.length
    setOverview(state, { ...overview, goal: { ...overview.goal, text: suggestion.text } })
    await reread()
    const step = moves.findLast(m => m.key.startsWith('goal-m'))
    assert.ok(step)
    assert.equal(step.delay, LEAVE_FADE_MS)
    assert.equal(textMove()?.startsAt, step.startsAt)
    assert.equal(nameFades(fadesBefore), 0)
  }, context)
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LEAVE_FADE_MS, ROW_STATE_MS } from '../../core/view/row-motion'
import { viewOf } from '../src/core'
import { demoOverview, foldButton, openStatus, setOverview, waitOut, workRow } from './status-tab-fixture'
import { inTab } from './tab-harness'

test('a step that finishes fades out before its space closes, and the shut fold counts it at once', async context => {
  await inTab(async ({ state, settle, after, fades, moves }) => {
    const now = Date.now()
    const overview = { ...demoOverview(now), lastLookAt: now }
    setOverview(state, overview)
    const reread = await openStatus({}, settle, after)
    const step = viewOf(state, now).steps.steps.at(-1)
    if (!step) throw new Error('the goal has no step left')
    const stepRow = () =>
      [...document.querySelectorAll<HTMLElement>('main .row')].find(r => r.textContent?.includes(step.name))
    const row = stepRow()
    assert.ok(row !== undefined && workRow(step.id) !== null, 'the active step must be listed before it finishes')
    assert.match(foldButton('done')?.textContent ?? '', /^2 done/)

    fades.length = 0
    moves.length = 0
    setOverview(state, {
      ...overview,
      milestones: overview.milestones.map(m =>
        m.id === step.id ? { ...m, status: 'done', changedAt: now, closedAt: now } : m,
      ),
    })
    await reread()
    assert.match(foldButton('done')?.textContent ?? '', /^3 done/)
    assert.ok(stepRow() === row)
    assert.ok(fades.some(f => f.el === row && f.to === 0 && f.delay === 0))
    const shrink = moves.find(m => m.key === row?.dataset.motion && m.heights.at(-1) === 0)
    assert.equal(shrink?.delay, LEAVE_FADE_MS)
    assert.ok(workRow(step.id) === null)

    await waitOut(after, ROW_STATE_MS.leaving)
    assert.ok(stepRow() === undefined)
  }, context)
})

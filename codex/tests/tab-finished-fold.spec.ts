import assert from 'node:assert/strict'
import { test } from 'node:test'
import { viewOf } from '../src/core'
import { demoOverview, foldButton, openStatus, setOverview } from './status-tab-fixture'
import { inTab } from './tab-harness'

const reported = (id: string) => document.querySelector(`[data-work~="${id}"]`) !== null

test('the tab reports each step left as on screen, and a finished one only while its fold is open', async context => {
  await inTab(async ({ state, settle, after }) => {
    const now = Date.now()
    setOverview(state, demoOverview(now))
    await openStatus({}, settle, after)
    const page = viewOf(state, now).steps
    const left = page.steps.map(s => s.id)
    const done = page.done?.rows.map(r => r.id) ?? []

    assert.ok(left.length > 0 && done.length > 0)
    assert.deepEqual([...left, ...done].filter(reported), left)
    foldButton('done')?.click()
    await settle()
    assert.deepEqual([...left, ...done].filter(reported), [...left, ...done])
  }, context)
})

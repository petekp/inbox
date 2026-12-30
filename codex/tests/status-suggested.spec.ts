import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SessionState } from '../src/state'
import { demoOverview, openStatus, setOverview } from './status-tab-fixture'
import { inTab } from './tab-harness'

function openWithNoGoal(state: SessionState, count = 3) {
  const overview = demoOverview(Date.now())
  setOverview(state, { ...overview, goal: null, milestones: [], suggestions: overview.suggestions?.slice(0, count) })
}

const text = () => document.querySelector('main')?.textContent ?? ''

function button(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll<HTMLButtonElement>('main button')].find(b => b.textContent === label)
  if (!found) throw new Error(`no button reads ${label}`)
  return found
}

test('with no goal the page leads with a suggestion the person can swap, edit or replace', async context => {
  await inTab(async ({ state, settle, after }) => {
    openWithNoGoal(state)
    const reread = await openStatus({}, settle, after)
    assert.match(text(), /Suggested next.*Glances survive a restart.*An open finding says snoozed glances/)
    assert.match(text(), /Snoozed glances stay hidden.*Start this.*Edit.*Or.*Glances hold still.*Something else…/)
    assert.doesNotMatch(text(), /Poor tracking is noticed/)

    button('Glances hold still in a dim room').click()
    await settle()
    assert.match(text(), /Suggested next.*Glances hold still.*Poor tracking is noticed.*Or.*Glances survive a restart/)
    assert.doesNotMatch(text(), /Snoozed glances stay hidden/)

    const field = () => document.querySelector<HTMLTextAreaElement>('main textarea')
    button('Edit').click()
    await settle()
    assert.equal(field()?.value, 'Glances hold still in a dim room')
    assert.match(text(), /Suggested next.*Cancel.*Poor tracking is noticed.*Or.*Something else…/)
    assert.doesNotMatch(text(), /Start this/)
    button('Cancel').click()
    await settle()
    assert.ok(field() === null)
    button('Something else…').click()
    await settle()
    assert.equal(field()?.value, '')
    button('Cancel').click()
    await settle()

    openWithNoGoal(state, 0)
    await reread()
    await after(1_000)
    assert.doesNotMatch(text(), /Suggested next/)
    assert.equal(button('Set a goal').disabled, false)
  }, context)
})

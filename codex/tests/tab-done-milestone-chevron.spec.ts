import assert from 'node:assert/strict'
import { test } from 'node:test'
import { demoOverview, milestoneOf, movedEl, openStatus, setOverview, withSecondUnderFade } from './done-fold-fixture'
import { inTab } from './tab-harness'

test("a done milestone's chevron stays with its name's last word, so a wrap never leaves it between the lines", async context => {
  await inTab(async ({ state, settle, after }) => {
    const now = Date.now()
    const overview = withSecondUnderFade(demoOverview(now), now)
    setOverview(state, { ...overview, lastLookAt: now })
    const name = milestoneOf(state, 'm1').name
    await openStatus({}, settle, after)
    const fold = movedEl('goal-m1')?.querySelector<HTMLElement>('.milestone-fold')
    if (!fold) throw new Error('the done milestone draws no fold')
    const unbroken = fold.querySelector<HTMLElement>('.unbroken')
    if (!unbroken) throw new Error("the fold's name has no last word kept whole with its chevron")
    assert.equal(unbroken.querySelector('.last')?.textContent, name.split(' ').at(-1))
    assert.equal(unbroken.querySelector('.icon') === null, false, "the chevron is not on its name's last line")
  }, context)
})

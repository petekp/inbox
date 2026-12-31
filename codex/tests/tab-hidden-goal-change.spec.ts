import assert from 'node:assert/strict'
import { test } from 'node:test'
import { demoOverview, openStatus, setOverview } from './status-tab-fixture'
import { inTab } from './tab-harness'

test('a goal removed just before the tab is hidden leaves no fade and no copy of its heading when the tab comes back', async context => {
  await inTab(async ({ window, state, settle, after }) => {
    let visibility = 'visible'
    Object.defineProperty(window.document, 'visibilityState', { get: () => visibility })
    const turn = async (to: 'visible' | 'hidden') => {
      visibility = to
      window.document.dispatchEvent(new window.Event('visibilitychange'))
      await settle()
    }
    const overview = demoOverview(Date.now())
    setOverview(state, overview)
    const readAgain = await openStatus({}, settle, after)
    const leftovers = () => ({
      moves: document.body.getAnimations({ subtree: true }).length,
      copies: document.querySelectorAll('body > .status-page[inert]').length,
    })
    assert.deepEqual(leftovers(), { moves: 0, copies: 0 })

    setOverview(state, { ...overview, goal: null })
    await readAgain()
    await after(40)
    assert.equal(leftovers().copies, 1, 'the goal heading does not fade')
    await turn('hidden')
    await after(60)
    await turn('visible')
    assert.deepEqual(leftovers(), { moves: 0, copies: 0 })
  }, context)
})

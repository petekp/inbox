import assert from 'node:assert/strict'
import { test } from 'node:test'
import { prMarkId } from '../../core/view/pr-rows'
import { withLateReview } from '../../tests/review-ask-session'
import { FIX_REF } from '../../tests/session-helpers'
import { openStatus } from './status-tab-fixture'
import { inTab } from './tab-harness'

test('Ask again on a PR line draws its button out from the press, and comes back with the reason when the press fails', async context => {
  await inTab(
    async ({ state, settle, after, answerPresses }) => {
      Object.assign(state, withLateReview(state, Date.now()))
      await openStatus({}, settle, after)
      const pageText = () => document.querySelector('main')?.textContent ?? ''
      const button = () => [...document.querySelectorAll('button')].find(b => b.textContent === 'Ask again')
      assert.match(pageText(), /Waiting\son\sa\sreviewer\s·\s1d/)
      const ask = button()
      if (!ask) throw new Error('the Status draws no Ask again')

      ask.click()
      await settle()
      assert.match(pageText(), /Asking\sfor\sa\sreview…/)
      assert.equal(button() === undefined, true)

      state.lastActions = {
        [prMarkId(FIX_REF)]: {
          kind: 'handoff',
          action: 'pr-ask-review',
          text: 'Ask again',
          at: Date.now(),
          turnsStarted: state.presence.turnsStarted,
          delivery: { state: 'failed', reason: 'codex binary missing' },
        },
      }
      answerPresses('codex binary missing')
      await settle()
      await after(1_000)
      assert.match(pageText(), /Not\ssent:\scodex\sbinary\smissing/)
      assert.equal(button()?.disabled, false)
    },
    context,
    { isPressHeld: true },
  )
})

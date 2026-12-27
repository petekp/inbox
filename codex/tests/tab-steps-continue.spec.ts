import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CONTINUED_LABEL, CONTINUE_LABEL } from '../../core/view/steps-summary'
import { demoOverview, openStatus, setOverview } from './status-tab-fixture'
import { inTab } from './tab-harness'

test('Tell the agent to continue reads as told at once and takes no second press, and comes back with the reason when the press fails', async context => {
  await inTab(
    async ({ state, settle, after, answerPresses }) => {
      const now = Date.now()
      setOverview(state, demoOverview(now))
      state.presence = {
        ...state.presence,
        isTurnRunning: false,
        lastReplyAt: now - 120_000,
        activeTurn: { turn: state.presence.turnsStarted, runner: null, at: now - 60_000, isLost: true },
      }
      await openStatus({}, settle, after)
      const button = () => {
        const found = [...document.querySelectorAll('button')].find(b =>
          b.textContent?.includes('the agent to continue'),
        )
        if (!found) throw new Error('the Status draws no button to continue')
        return found
      }
      assert.deepEqual([button().textContent, button().disabled], [CONTINUE_LABEL, false])

      button().click()
      await settle()
      assert.deepEqual([button().textContent, button().disabled], [`✓ ${CONTINUED_LABEL}`, true])

      state.lastActions = {
        ...state.lastActions,
        session: {
          kind: 'talk',
          action: 'resume',
          text: CONTINUE_LABEL,
          at: now,
          turnsStarted: state.presence.turnsStarted,
          delivery: { state: 'failed', reason: 'codex binary missing' },
        },
      }
      answerPresses('codex binary missing')
      await settle()
      assert.deepEqual([button().textContent, button().disabled], [CONTINUE_LABEL, false])
      assert.match(document.querySelector('main')?.textContent ?? '', /Not sent: codex binary missing/)
    },
    context,
    { isPressHeld: true },
  )
})

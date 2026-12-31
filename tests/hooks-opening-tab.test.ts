import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { TAB_KEPT_MS } from '../core/view/timing'
import { w, world } from './hooks-world'
import { PANE, SAVED_SESSION } from './hooks-helpers'

test('a mod that loads again under an open pane keeps the Status page the person has in view', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.stored.set('p:/tmp/project', JSON.stringify(SAVED_SESSION))
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'ok', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  w.paneState = { isShown: true, isFocused: true }
  await $.command.run({ command: 'inbox', args: '' } as never)
  const pane = await $.ui.mount(PANE)
  await clock.settle()
  expect(await pane.find({ key: 'answer-i1-0' })).toBeDefined()
  await pane.press({ key: 'tab-overview' })
  await clock.advance(2 * TAB_KEPT_MS)
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()
  expect(await pane.find({ key: 'answer-i1-0' })).toBeUndefined()
})

import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { SETTLED_MS } from '../core/view/timing'
import { TYPED_SAVE_MS } from '../core/view/typed-words'
import type { TypedWords } from '../types'
import { PANE, promptIn, replyField, replyKey, SAVED_SESSION } from './hooks-helpers'
import { w, world } from './hooks-world'

const storedTyped = (): TypedWords | null | undefined => JSON.parse(w.stored.get('s:session-1') ?? '{}').typed

test('words typed in an open field are saved within a second, and at once when the conversation ends', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.stored.set('s:session-1', JSON.stringify(SAVED_SESSION))
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await promptIn($, 'session-1')
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'typekey-i1' })
  await pane.input({ key: await replyKey(pane, 'i1'), text: 'Use De', kind: 'change' })
  await clock.advance(TYPED_SAVE_MS)
  expect(storedTyped()?.drafts.i1?.text).toBe('Use De')

  await pane.input({ key: await replyKey(pane, 'i1'), text: 'Use Deno', kind: 'change' })
  expect(storedTyped()?.drafts.i1?.text).toBe('Use De')
  await $.session.end({ reason: 'prompt_input_exit', sessionId: 'session-1' } as never)
  expect(storedTyped()?.drafts.i1?.text).toBe('Use Deno')
  expect(w.sent).toEqual([])
})

test('a new process shows the words an earlier one saved when Reply opens, sends them only on Send, and then forgets them', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  const typed: TypedWords = { drafts: { i1: { text: 'Use Deno', since: 950_000 } }, sent: {} }
  w.stored.set('s:session-1', JSON.stringify({ ...SAVED_SESSION, typed }))
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await promptIn($, 'session-1')
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  expect(await replyField(pane, 'i1')).toBeUndefined()
  await pane.press({ key: 'typekey-i1' })
  expect((await replyField(pane, 'i1'))?.props.value).toBe('Use Deno')
  await clock.advance(SETTLED_MS)
  expect(w.sent).toEqual([])
  await $.turn.complete({ answer: 'ok', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  expect(storedTyped()).toEqual(typed)

  await pane.press({ key: 'send-i1' })
  await clock.advance(SETTLED_MS)
  expect(w.sent).toEqual(['Re "Use Node or Python?": Use Deno'])
  await promptIn($, 'session-1', 'Re "Use Node or Python?": Use Deno')
  await clock.settle()
  expect(storedTyped()).toBe(null)
})

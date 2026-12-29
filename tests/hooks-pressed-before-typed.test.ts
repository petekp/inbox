import { expect, mock } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { SETTLED_MS } from '../core/view/timing'
import { w, world } from './hooks-world'
import { PANE } from './hooks-helpers'

const ANSWER = 'Re "Use Node or Python?": Node'
const TYPED = { text: 'stop, use neither', wait: false, origin: { kind: 'composer' } } as const

async function answered($: Engine, on: Parameters<typeof world>[1]) {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  on('ui.focus', () => ({}))
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({
    answer: 'Plan ready. 1. Node or Python? 2. Call it greet?',
    durationMs: 5,
    isAborted: false,
    turnId: 't1',
    reason: 'answer',
  })
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'answer-i1-0' })
  await clock.advance(SETTLED_MS / 4)

  return { clock, pane }
}

test('an answer still waiting for Cancel goes beside the message typed after it, and is not sent after it', async ($, on) => {
  const { clock } = await answered($, on)

  const typed = await $.prompt.submit(TYPED)
  await clock.advance(SETTLED_MS * 2)

  expect(typed.context?.[0]).toContain(ANSWER)
  expect(typed.context?.[0]).toContain('The typed message is newer.')
  expect(w.sent).toEqual([])
})

test('an answer beside a message typed while a turn runs reads Queued until Claude Code stores that message', async ($, on) => {
  const { clock, pane } = await answered($, on)
  await $.turn.start({ text: 'write the README too', turnId: 't2' })

  const typed = await $.prompt.submit({ ...TYPED, turnId: 't2' })
  await clock.advance(SETTLED_MS * 2)
  expect(typed.context?.[0]).toContain(ANSWER)
  expect(await pane.find({ text: /Queued: Node/ })).toBeDefined()

  await $.session.append({
    message: { type: 'user', role: 'user', content: [{ type: 'text', text: TYPED.text }] },
    door: 'prompt',
    origin: TYPED.origin,
    uuid: 'typed-row',
  })
  await clock.settle()

  expect(await pane.find({ text: /Queued/ })).toBeUndefined()
  expect(w.sent).toEqual([])
})

test('an answer beside a typed message that another hook blocked opens its question again and says it was not sent', async ($, on) => {
  const { clock, pane } = await answered($, on)
  w.typedDrop = 'blocked by a hook'

  await $.prompt.submit(TYPED)
  await clock.advance(SETTLED_MS * 2)

  expect(await pane.find({ text: /Not sent: blocked by a hook/ })).toBeDefined()
  expect(await pane.find({ key: 'row-i1' })).toBeDefined()
  expect(w.sent).toEqual([])
})

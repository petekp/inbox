import { expect, mock } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { SETTLED_MS } from '../core/view/timing'
import { BAND, PANE } from './hooks-helpers'
import { w, world } from './hooks-world'

type On = Parameters<typeof world>[1]

const REMOVED = 'the prompt was removed from the queue before it ran'
const HELD = 'the session was stopped and nobody has sent input since'
const ANSWER = 'Re "Use Node or Python?": Node'
const PRESSED_EARLIER =
  'The user pressed this before the last message they typed. If that message is above, follow it where the two differ. If you see none, go by this answer.'

async function answered($: Engine, on: On) {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  on('ui.focus', () => ({}))
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  const type = async (text: string, turnId?: string) => {
    const typed = await $.prompt.submit({ text, wait: false, origin: { kind: 'composer' }, ...(turnId && { turnId }) })
    await clock.settle()

    return (typed.context ?? []).join('\n')
  }
  const end = async (reason: 'answer' | 'aborted', answer = '') => {
    await $.turn.complete({ answer, durationMs: 5, isAborted: reason === 'aborted', turnId: 't1', reason })
    await clock.settle()
  }
  await type('add a greeting cli')
  await end('answer', 'Plan ready. 1. Node or Python? 2. Call it greet?')
  const pane = await $.ui.mount(PANE)
  const isWaiting = async () => (await pane.find({ text: /Not\s+sent\s+until\s+you\s+write:\s+Node/ })) !== undefined

  return { clock, type, end, pane, isWaiting }
}

async function stoppedWithAnswer($: Engine, on: On, typedAfterPress?: string) {
  const t = await answered($, on)
  let remove = () => {}
  const removed = new Promise<void>(resolve => (remove = resolve))
  w.submitAnswer = { drop: REMOVED, beforeDrop: () => removed }
  await t.type('keep going')
  await t.pane.press({ key: 'answer-i1-0' })
  await t.clock.advance(SETTLED_MS)
  expect(w.sent.at(-1)).toBe(ANSWER)
  if (typedAfterPress) await t.type(typedAfterPress, 't1')
  await t.end('aborted')
  remove()
  await t.clock.settle()
  w.submitAnswer = 'enter'

  return t
}

test('an answer Escape takes out of Claude Code’s queue waits for the next typed message and goes beside it', async ($, on) => {
  const t = await stoppedWithAnswer($, on)
  expect(await t.isWaiting()).toBe(true)
  const sent = w.sent.length
  await t.clock.advance(10 * SETTLED_MS)
  expect(w.sent).toHaveLength(sent)

  const note = await t.type('do not touch Node')
  expect(note).toContain(ANSWER + '\nThe prompt is newer.')
  expect(note).not.toContain('→ Node')
  expect(await t.isWaiting()).toBe(false)
  expect(w.sent).toHaveLength(sent)
  expect(await t.type('and now?')).not.toContain(ANSWER)
})

test('while the only answer waits for the next message, the band names it in place of Nothing needed', async ($, on) => {
  const t = await stoppedWithAnswer($, on)
  await $.tool.call({ tool: 'mcp__inbox__close', id: 'i2', reason: 'done' })
  await t.clock.settle()
  for (const surface of ['terminal', 'desktop'] as const) {
    const band = await $.ui.mount({ plugin: 'inbox', surface, ...BAND })
    expect(await band.find({ text: /^Not sent until you write: Node$/ })).toBeDefined()
    await band.unmount()
  }
})

test('an answer that waits stays older than a message typed after it and before Escape', async ($, on) => {
  const t = await stoppedWithAnswer($, on, 'stop, use neither')
  await t.end('answer', 'Stopped.')
  expect(await t.isWaiting()).toBe(true)

  expect(await t.type('and now?')).toContain(`${ANSWER}\n${PRESSED_EARLIER}\nThe prompt is newer.`)
})

test('an answer that waits goes beside the first message typed after a quit and a resume, which is the newer one', async ($, on) => {
  const t = await stoppedWithAnswer($, on)
  await t.clock.advance(1_000)
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  const sent = w.sent.length

  expect(await t.type('use neither')).toContain(`${ANSWER}\nThe prompt is newer.`)
  await t.end('answer', 'Fine.')
  await t.clock.advance(SETTLED_MS)
  expect(w.sent).toHaveLength(sent)
  expect(await t.type('go on')).not.toContain('Node')
})

test('Cancel on an answer that waits after Escape opens its question, and the next typed message leaves it out', async ($, on) => {
  const t = await stoppedWithAnswer($, on)
  await t.pane.press({ key: 'undo-i1' })
  await t.clock.advance(SETTLED_MS)
  expect(await t.pane.find({ key: 'answer-i1-0' })).toBeDefined()

  expect(await t.type('and now?')).not.toContain('Node')
})

test('only a message the person types releases an answer that waits after Escape', async ($, on) => {
  const t = await stoppedWithAnswer($, on)
  expect(await t.type('<hc from="t1">status?</hc>')).not.toContain(ANSWER)
  await t.end('answer', 'Fine.')
  await t.clock.advance(SETTLED_MS)
  expect(await t.isWaiting()).toBe(true)

  expect(await t.type('go on')).toContain(ANSWER)
})

test('an answer that waits goes as its own message when the person types into a running turn', async ($, on) => {
  const t = await stoppedWithAnswer($, on)
  const sent = w.sent.length
  await t.type('<hc from="t1">status?</hc>')
  expect(await t.type('go on', 't1')).not.toContain(ANSWER)
  await t.end('answer', 'Fine.')
  await t.clock.advance(SETTLED_MS)
  expect(w.sent.slice(sent)).toHaveLength(1)
  expect(w.sent.at(-1)).toContain(ANSWER)
})

test('an answer Claude Code holds back after a stop waits for the next typed message', async ($, on) => {
  const t = await answered($, on)
  w.submitAnswer = { drop: HELD }
  await t.pane.press({ key: 'answer-i1-0' })
  await t.clock.advance(SETTLED_MS)
  expect(await t.isWaiting()).toBe(true)

  expect(await t.type('go on')).toContain(ANSWER)
})

test('an answer waits on when another hook blocks the message it would go beside', async ($, on) => {
  const t = await stoppedWithAnswer($, on)
  w.typedDrop = 'blocked by a hook'
  await t.type('go on')
  expect(await t.isWaiting()).toBe(true)

  w.typedDrop = null
  expect(await t.type('go on')).toContain(ANSWER)
})

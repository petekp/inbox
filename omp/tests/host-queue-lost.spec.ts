import { afterEach, beforeEach, expect, test } from 'bun:test'

import { messages } from '../../core/domain/press-messages'
import { NO_HOLDS } from '../../core/view/timing'
import { createInbox } from '../src/host'
import { call, deps, endAgent, endWorld, makeCtx, pi, prompt, settle, startWorld, state, w } from './host-harness'

beforeEach(startWorld)
afterEach(endWorld)

test('a queued answer reads unconfirmed once a new omp starts the session, since omp’s queue ended with the old one', async () => {
  const inbox = createInbox(pi(), deps())
  await prompt('Add a greeting CLI')
  await endAgent('Plan written. Which runtime?')
  await settle()
  const id = state().ledger.items[0].id
  await inbox.press(makeCtx(), { action: 'answer', id, option: 'Node' }, NO_HOLDS)
  w.clock += 5000
  w.timers.at(-1)?.fn()
  await settle()
  expect(state().lastActions[id].delivery.state).toBe('queued')

  w.handlers = new Map()
  createInbox(pi(), deps())
  await call('session_start', { type: 'session_start' })
  await settle()

  expect(state().lastActions[id].delivery.state).toBe('unconfirmed')
  expect(state().sent.map((x: { phase: string }) => x.phase)).toEqual(['uncertain'])
})

test.each(['', 'Also: '])('Escape preserves the quoted Explain in a replaced reply with prefix %j', async prefix => {
  const inbox = createInbox(pi(), deps())
  await prompt('Add a greeting CLI')
  await endAgent('Plan written. Which runtime?')
  await settle()
  const item = state().ledger.items[0]
  const id = item.id
  const text = ['Keep these words', messages.explain(item), 'And this paragraph'].join('\n\n')
  await inbox.press(makeCtx(), { action: 'type', id, text }, NO_HOLDS)
  w.clock += 5000
  w.timers.at(-1)?.fn()
  await settle()
  const first = w.sent[0]
  if (!first) throw new Error('no reply queued')
  await inbox.press(makeCtx(), { action: 'explain', id }, NO_HOLDS)
  const second = w.sent[1]
  if (!second) throw new Error('no explanation queued')
  expect(first.text).toContain(second.text)
  w.editorText = [prefix + first.text, second.text, 'Existing draft'].join('\n\n')
  await prompt('Go on')
  await endAgent('', { messages: [{ role: 'assistant', content: [], stopReason: 'aborted' }] })
  await settle()
  expect(state().sent).toEqual([])
  expect(w.editorText).toBe([prefix + first.text, 'Existing draft'].join('\n\n'))
  expect(state().lastActions[id].delivery.state).toBe('failed')
})

test.each(['', 'Also: '])('Escape matches the complete longer reply before its prefix with edit %j', async prefix => {
  const inbox = createInbox(pi(), deps())
  await prompt('Add a greeting CLI')
  await endAgent('Plan written. Which runtime?')
  await settle()
  const id = state().ledger.items[0].id
  for (const text of ['Node', 'Node and tests']) {
    await inbox.press(makeCtx(), { action: 'type', id, text }, NO_HOLDS)
    w.clock += 5000
    w.timers.at(-1)?.fn()
    await settle()
  }
  const [first, second] = w.sent
  if (!first || !second) throw new Error('Missing queued replies')
  w.editorText = prefix + second.text
  await prompt('Go on')
  await endAgent('', { messages: [{ role: 'assistant', content: [], stopReason: 'aborted' }] })
  await settle()
  expect(state().lastActions[id].delivery.state).toBe('failed')
  expect(state().sent.map((x: { text: string }) => x.text)).toEqual([first.text])
  expect(w.editorText).toBe(prefix ? prefix + second.text : '')
})

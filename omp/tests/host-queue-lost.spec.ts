import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, beforeEach, expect, test } from 'bun:test'

import { messages } from '../../core/domain/press-messages'
import { NO_HOLDS } from '../../core/view/timing'
import type { Point } from '../../types'
import { createInbox } from '../src/host'
import {
  call,
  deps,
  endAgent,
  endWorld,
  makeCtx,
  pi,
  prompt,
  record,
  settle,
  startWorld,
  state,
  w,
} from './host-harness'

beforeEach(startWorld)
afterEach(endWorld)

async function afterCancelWait() {
  w.clock += 5000
  w.timers.at(-1)?.fn()
  await settle()
}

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
  expect(state().lastActions[id].delivery.state).toBe(prefix ? 'failed' : 'held')
  expect(state().sent.map((x: { text: string }) => x.text)).toEqual([first.text])
  expect(w.editorText).toBe(prefix ? prefix + second.text : '')
})

const isAnswered = () => state().ledger.items[0].points.map((p: Point) => p.answer !== undefined)
const save = (s: unknown) => writeFileSync(join(w.dir, 'sessions', 's1.json'), JSON.stringify(s))

async function withTwoAnswersQueued(): Promise<string> {
  const inbox = createInbox(pi(), deps())
  await prompt('Add a greeting CLI')
  await endAgent('Plan written. Which runtime?')
  await settle()
  const saved = state()
  const { id } = saved.ledger.items[0]
  const points = ['Rule 1', 'Rule 2', 'Rule 3'].map((name): Point => ({ name, text: '' }))
  saved.ledger.items[0] = { ...saved.ledger.items[0], options: [], points }
  save(saved)
  const answer = async (name: string) => {
    const answers = { [name]: { comment: null, on: { text: '' } } }
    await inbox.press(makeCtx(), { action: 'answer-points', id, answers }, NO_HOLDS)
    w.clock += 5000
    w.timers.at(-1)?.fn()
    await settle()
  }
  await answer('Rule 1')
  await answer('Rule 2')
  expect(isAnswered()).toEqual([true, true, false])

  return id
}

test('Escape takes back the answers of a withdrawn send that a later one replaced, and the later one waits', async () => {
  await withTwoAnswersQueued()
  w.editorText = w.sent.map(x => x.text).join('\n\n')
  await prompt('Go on')
  await endAgent('', { messages: [{ role: 'assistant', content: [], stopReason: 'aborted' }] })
  await settle()
  expect(isAnswered()).toEqual([false, true, false])
})

test('answers queued before a later press read unconfirmed once a new omp starts the session', async () => {
  const id = await withTwoAnswersQueued()
  const saved = state()
  saved.lastActions[id].delivery = { state: 'arrived' }
  save({ ...saved, shownSince: null })

  w.handlers = new Map()
  createInbox(pi(), deps())
  await call('session_start', { type: 'session_start' })
  await settle()
  expect(state().lastActions[id].earlierSends[0].delivery.state).toBe('unconfirmed')
})

const release = async () => {
  w.clock += 5000
  w.timers.at(-1)?.fn()
  await settle()
}

async function withAnswerReplacedByHeldReply() {
  const inbox = createInbox(pi(), deps())
  await prompt('Add a greeting CLI')
  await endAgent('Plan written. Which runtime?')
  await settle()
  await record({ kind: 'question', ask: 'Which cache should the API use?', options: ['Redis', 'In-memory'] })
  const [runtime, cache] = state().ledger.items.map((i: { id: string }) => i.id)
  await inbox.press(makeCtx(), { action: 'answer', id: runtime, option: 'Node' }, NO_HOLDS)
  await inbox.press(makeCtx(), { action: 'answer', id: cache, option: 'Redis' }, NO_HOLDS)
  await release()
  expect(w.sent).toHaveLength(1)
  await inbox.press(makeCtx(), { action: 'type', id: cache, text: 'In-memory' }, NO_HOLDS)
  expect(state().lastActions[cache].delivery.previous.delivery.state).toBe('queued')

  return { inbox, cache }
}

const withdrawn = async (texts: string[]) => {
  w.editorText = texts.join('\n\n')
  await prompt('Go on')
  await endAgent('', { messages: [{ role: 'assistant', content: [], stopReason: 'aborted' }] })
  await settle()
}
const openIds = () => state().ledger.items.map((i: { id: string }) => i.id)

test('a question opens again when Escape withdraws its answer while a later reply is held, and Cancel keeps it open', async () => {
  const { inbox, cache } = await withAnswerReplacedByHeldReply()
  await withdrawn([w.sent[0]?.text ?? ''])
  expect(openIds()).toContain(cache)
  await inbox.press(makeCtx(), { action: 'undo', id: cache }, NO_HOLDS)
  expect(state().lastActions[cache]).toMatchObject({ text: 'Redis', delivery: { state: 'failed' } })
  expect(openIds()).toContain(cache)
})

test('Cancel on a later reply leaves a question closed that the agent closed after Escape withdrew its answer', async () => {
  const { inbox, cache } = await withAnswerReplacedByHeldReply()
  await withdrawn([w.sent[0]?.text ?? ''])
  await inbox.press(makeCtx(), { action: 'undo', id: cache }, NO_HOLDS)
  await w.tools.get('close').execute('call', { id: cache, reason: 'overtaken' }, undefined, undefined, makeCtx())
  await inbox.press(makeCtx(), { action: 'type', id: cache, text: 'Hmm, wait' }, NO_HOLDS)
  expect(state().lastActions[cache].delivery.state).toBe('held')
  await inbox.press(makeCtx(), { action: 'undo', id: cache }, NO_HOLDS)
  expect(openIds()).not.toContain(cache)
})

test('a question opens again when Escape withdraws both its answer and the later reply', async () => {
  const { cache } = await withAnswerReplacedByHeldReply()
  await release()
  expect(w.sent).toHaveLength(2)
  await withdrawn(w.sent.map((x: { text: string }) => x.text))
  expect(state().lastActions[cache]).toMatchObject({
    reply: 'In-memory',
    delivery: { state: 'held', waitsForMessage: true },
  })
  expect(openIds()).toContain(cache)
})

test('an answer queued behind a held reply reads unconfirmed once a new omp starts the session', async () => {
  const { cache } = await withAnswerReplacedByHeldReply()
  const saved = state()
  const lastActions = { [cache]: saved.lastActions[cache] }
  save({ ...saved, lastActions, sent: [], shownSince: null })

  w.handlers = new Map()
  createInbox(pi(), deps())
  await call('session_start', { type: 'session_start' })
  await settle()
  expect(state().lastActions[cache].delivery.previous?.delivery.state ?? 'gone').toBe('unconfirmed')
})

test('an answer Escape puts back in the editor leaves it, waits, and goes beside the next typed message', async () => {
  const inbox = createInbox(pi(), deps())
  await prompt('Add a greeting CLI')
  await endAgent('Plan written. Which runtime?')
  await settle()
  const id = state().ledger.items[0].id
  await inbox.press(makeCtx(), { action: 'answer', id, option: 'Node' }, NO_HOLDS)
  await afterCancelWait()
  const [sent] = w.sent
  if (!sent) throw new Error('the press sent no message')
  const draft = '  keep this indentation\n'
  w.editorText = sent.text + '\n\n' + draft
  await prompt('Go on')
  await endAgent('', { messages: [{ role: 'assistant', content: [], stopReason: 'aborted' }] })
  await settle()

  expect(w.editorText).toBe(draft)
  expect(state().sent).toEqual([])
  expect(state().ledger.items.map((i: { id: string }) => i.id)).not.toContain(id)
  expect(state().lastActions[id].delivery).toMatchObject({ state: 'held', waitsForMessage: true })
  await afterCancelWait()
  expect(w.sent).toHaveLength(1)

  await call('input', { type: 'input', text: 'use bun', source: 'interactive' })
  expect(JSON.stringify(await prompt('use bun'))).toContain('The prompt is newer.')
  expect(state().lastActions[id].delivery.state).toBe('arrived')
  expect(w.sent).toHaveLength(1)
})

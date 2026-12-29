import { afterEach, beforeEach, expect, test } from 'bun:test'

import { AWAY_SYSTEM } from '../../core/domain/away-sentences'
import { AWAY_ANSWER, AWAY_TEXT, leftWithWork } from '../../tests/away-helpers'
import { createInbox } from '../src/host'
import { updateState } from '../src/state'
import { call, deps, endWorld, makeCtx, pi, settle, startWorld, state, w } from './host-harness'

beforeEach(startWorld)
afterEach(endWorld)

test('omp tells what changed once, when four hours pass with the session open', async () => {
  const leftFor = 5 * 60_000
  w.reply = AWAY_ANSWER
  await updateState(w.dir, 's1', s => leftWithWork(s, w.clock + leftFor))
  createInbox(pi(), deps())
  await call('session_start', {}, makeCtx('s1'))
  await settle()
  const calls = () => w.completions.filter(c => c.system[0] === AWAY_SYSTEM).length
  const minute = async () => {
    for (const timer of w.timers.splice(0)) timer.fn()
    await settle()
  }
  await minute()
  expect(calls()).toBe(0)

  w.clock += leftFor
  await minute()
  await minute()
  expect(calls()).toBe(1)
  expect(state().presence.awayNote.answer.sentences.map((x: { text: string }) => x.text)).toEqual([AWAY_TEXT])
})

test('omp still checks each minute after /clear', async () => {
  createInbox(pi(), deps())
  await call('session_start', {}, makeCtx('s1'))
  await settle()
  await call('session_clear', { type: 'session_clear' }, makeCtx('s1'))
  await settle()
  await updateState(w.dir, 's1', s => leftWithWork(s, w.clock))
  w.reply = AWAY_ANSWER
  for (const timer of w.timers.splice(0)) timer.fn()
  await settle()
  expect(w.completions.filter(c => c.system[0] === AWAY_SYSTEM)).toHaveLength(1)
  expect(state().presence.awayNote.answer.sentences.map((x: { text: string }) => x.text)).toEqual([AWAY_TEXT])
})

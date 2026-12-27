import { afterEach, beforeEach, expect, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { lostTurn } from '../../core/domain/presence'
import { createInbox } from '../src/host'
import { call, deps, endAgent, endWorld, makeCtx, pi, prompt, settle, startWorld, state, w } from './host-harness'

beforeEach(startWorld)
afterEach(endWorld)

const start = async (id = 's1') => {
  await call('session_start', {}, makeCtx(id))
  await settle()
}
const open = async () => {
  createInbox(pi(), deps())
  await start()
}
const beginTurn = async () => {
  await prompt('fix the parser')
  await call('agent_start', {})
  await settle()
}
const isLost = () => lostTurn(state().presence) !== null

const ENDED_PID = 2_147_483_000

function endProcess() {
  const path = join(w.dir, 'sessions', 's1.json')
  const saved = JSON.parse(readFileSync(path, 'utf8'))
  const { activeTurn } = saved.presence
  const presence = { ...saved.presence, activeTurn: { ...activeTurn, runner: { pid: ENDED_PID, startedAt: 1 } } }
  writeFileSync(path, JSON.stringify({ ...saved, presence }))
}

test('a turn whose omp process ended reads as stopped once the session opens again, until the next turn', async () => {
  await open()
  await beginTurn()
  const { at } = state().presence.activeTurn
  endProcess()
  await open()
  expect(isLost()).toBe(true)
  expect(state().presence.activeTurn.at).toBe(at)

  await beginTurn()
  expect(isLost()).toBe(false)
})

test('Esc, a reload in the same process, /clear and a switch to another session say nothing', async () => {
  await open()
  await beginTurn()
  await endAgent('', { messages: [{ role: 'assistant', content: [], stopReason: 'aborted' }] })
  expect(state().presence.lastTurnEnd.how).toBe('cancelled')
  await open()
  expect(isLost()).toBe(false)

  await beginTurn()
  await open()
  expect(isLost()).toBe(false)

  await beginTurn()
  await call('session_clear', {})
  await open()
  expect(isLost()).toBe(false)

  await beginTurn()
  await start('s2')
  expect(state().presence.activeTurn).toBeNull()
  await open()
  expect(isLost()).toBe(false)
})

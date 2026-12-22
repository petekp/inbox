import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { parseStatus } from '../core/domain/status'
import { removeGoal, restoreGoal, setTypedGoal } from '../core/domain/status-goal-ops'
import { EMPTY_SESSION_STATUS } from '../core/domain/status-limits'
import { applyStatus } from '../core/domain/status-ops'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { noteActivity, notePrompt, turnStarted } from '../core/runtime/session-turns'
import { refreshStatus } from '../core/runtime/status-records'
import { after, NO_ASKS } from './status-helpers'
import { fakeHost } from './session-fake-host'

test('a GOAL or RETIRE line from a call that read the Status before the person removed a goal changes nothing, and its other lines apply', () => {
  const o = after(
    null,
    'NEW: working | Import | CSV works\nGOAL: Import ready to demo | working Import works; queued Error messages\nSERVES: s1 | m1',
    20,
  )
  const noGoal = { ...o, goal: null, milestones: [], serves: {} }
  const answer = (line: string) => {
    const parsed = parseStatus(`${line}\nSET: s1 | working | bad rows named`)
    if (parsed === null) throw new Error(`not an answer: ${line}`)
    return parsed
  }
  const replacement = 'GOAL: CSV uploads ready to ship | working Import works; queued Error messages'
  const readRemoved = removeGoal(setTypedGoal(noGoal, 'Clean the sample files', 25), 26)
  const removedAfterRead = [
    { read: o, removed: removeGoal(o, 30) },
    { read: noGoal, removed: removeGoal(setTypedGoal(noGoal, 'Fix the CSV import', 30), 31) },
    { read: o, removed: removeGoal(setTypedGoal(o, 'Fix the CSV import', 30), 31) },
    { read: readRemoved, removed: removeGoal(setTypedGoal(readRemoved, 'Fix the CSV import', 30), 31) },
    { read: readRemoved, removed: removeGoal(restoreGoal(readRemoved), 31) },
  ]

  for (const { read, removed } of removedAfterRead)
    for (const line of [replacement, 'RETIRE: moved on']) {
      const readSetAt = read.goal?.setAt ?? null
      const readRemovedAt = read.goalRemoved?.removedAt ?? null
      const applied = applyStatus(removed, answer(line), 40, NO_ASKS, readSetAt, readRemovedAt)
      expect({ read: read.goal?.text, readRemoved: read.goalRemoved?.goal.text, line, ...applied }).toMatchObject({
        read: read.goal?.text,
        readRemoved: read.goalRemoved?.goal.text,
        line,
        goal: null,
        goalRefused: null,
        goalRemoved: removed.goalRemoved,
      })
      expect(applied?.subjects[0]?.text).toBe('bad rows named')
    }
  const removed = removeGoal(o, 30)
  const readRemoval = applyStatus(removed, answer(replacement), 40, NO_ASKS, null, 30)
  expect(readRemoval).toMatchObject({ goal: { text: 'CSV uploads ready to ship' }, goalRemoved: null })
})

test('a Status call that read no goal keeps a goal the person typed and removed while it ran, with its Undo', async () => {
  let isPressed = false
  const { host } = fakeHost(async () => {
    if (!isPressed) {
      isPressed = true
      await host.update(s => {
        const typed = setTypedGoal(s.ledger.overview ?? EMPTY_SESSION_STATUS, 'Fix the CSV import', 1)
        return { ...s, ledger: { ...s.ledger, overview: removeGoal(typed, 2) } }
      })
    }
    return 'NEW: working | Import | CSV works\nGOAL: CSV uploads ready to ship | working Import works; queued Error messages'
  })
  await host.update(s =>
    noteActivity(notePrompt(CLAUDE_CODE, turnStarted(s, 0), 'go', false, null).state, 'edited import.ts'),
  )
  await refreshStatus(host)
  const o = (await host.read()).ledger.overview

  expect({ goal: o?.goal, removed: o?.goalRemoved?.goal.text }).toEqual({ goal: null, removed: 'Fix the CSV import' })
  expect(o?.subjects.map(x => x.name)).toEqual(['Import'])
})

test('a Status call that read a removed goal applies its GOAL line and ends the Undo', async () => {
  const { host } = fakeHost(
    async () =>
      'NEW: working | Import | CSV works\nGOAL: CSV uploads ready to ship | working Import works; queued Error messages',
  )
  await host.update(s => {
    const started = noteActivity(
      notePrompt(CLAUDE_CODE, turnStarted(s, 0), 'go', false, null).state,
      'edited import.ts',
    )
    const typed = setTypedGoal(started.ledger.overview ?? EMPTY_SESSION_STATUS, 'Fix the CSV import', 1)
    return { ...started, ledger: { ...started.ledger, overview: removeGoal(typed, 2) } }
  })
  await refreshStatus(host)
  const o = (await host.read()).ledger.overview

  expect({ goal: o?.goal?.text, removed: o?.goalRemoved }).toEqual({ goal: 'CSV uploads ready to ship', removed: null })
})

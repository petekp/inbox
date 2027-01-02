import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { isInUse } from '../core/domain/away-sentences'
import { startSuggestion, undoStart } from '../core/domain/goal-suggestions'
import { parseStatus } from '../core/domain/status'
import { removeGoal, restoreGoal, setTypedGoal } from '../core/domain/status-goal-ops'
import { EMPTY_SESSION_STATUS } from '../core/domain/status-limits'
import { applyStatus } from '../core/domain/status-ops'
import { notInYet } from '../core/domain/status-steps'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { noteActivity, notePrompt, turnStarted } from '../core/runtime/session-turns'
import { refreshStatus } from '../core/runtime/status-records'
import { after, NO_ASKS } from './status-helpers'
import { fakeHost } from './session-fake-host'
import type { SessionStatus } from '../types'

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

describe('a finished step that Undo brings back', () => {
  const NEED = 'the next release'
  const SUGGESTION = { text: 'Shop open', evidence: 'themes are drawn', steps: ['Theme list', 'Theme prices'] }
  const begun = after(
    null,
    [
      'NEW: working | Guide | being written',
      'NEW: working | Import | CSV works',
      'GOAL: Import ready to demo | working Import works; queued Error messages',
      'SERVES: s1 | m1',
      'SERVES: s2 | m1',
    ].join('\n'),
    20,
  )
  const SAYINGS = [
    `DONE: s1 | written\nDONE: s2 | CSV works | ${NEED}\nDONE: m1 | files import`,
    `DONE: s1 | written\nDONE: s2 | CSV works\nDONE: m1 | files import | ${NEED}`,
    `DONE: s1 | written\nDONE: s2 | CSV works | ${NEED}\nDONE: m1 | files import, not released`,
    `DROP: s1 | not wanted\nDONE: s2 | CSV works | ${NEED}\nDONE: m1 | files import | ${NEED}`,
  ]
  const undone = (saying: string, meanwhile: string) => {
    const from = after(begun, saying, 25)
    const answers = meanwhile.split('\n\n')
    const later = (o: SessionStatus) => answers.reduce((x, answer, n) => after(x, answer, 40 + n), o)
    return [restoreGoal(later(removeGoal(from, 30))), undoStart(later(startSuggestion(from, SUGGESTION, 30)))].map(
      o => {
        const step = o.milestones.find(m => m.id === 'm1')
        if (o.goal?.text !== 'Import ready to demo' || step === undefined) throw new Error('Undo brought no goal back')
        return { hasStep: isInUse(step), waiting: notInYet(o).map(w => w.stillNeeds) }
      },
    )
  }

  test('waits for nothing once its work has reached the person meanwhile', () => {
    for (const saying of SAYINGS)
      for (const result of undone(saying, 'DONE: s2 | released in 2.4'))
        expect({ saying, ...result }).toEqual({ saying, hasStep: true, waiting: [] })
  })

  test('still waits while nothing shows that its work has', () => {
    const [, onStep = ''] = SAYINGS
    for (const meanwhile of [
      'SET: s1 | working | more to write',
      `DONE: s2 | tested | ${NEED}`,
      'DROP: s2 | not wanted',
      'SET: s2 | working | big files\n\nDONE: s2 | handles big files',
    ])
      for (const { hasStep } of undone(onStep, meanwhile))
        expect({ meanwhile, hasStep }).toEqual({ meanwhile, hasStep: false })

    const inText = 'DONE: s1 | written\nDONE: s2 | CSV works\nDONE: m1 | files import, not released'
    for (const { hasStep } of undone(inText, 'SET: s1 | working | wording\n\nDONE: s1 | wording fixed'))
      expect(hasStep).toBe(false)
  })
})

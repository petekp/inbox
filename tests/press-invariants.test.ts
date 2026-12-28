import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { NO_SESSION_PRS } from '../core/domain/help-steps'
import { EMPTY } from '../core/domain/ledger'
import { actionId } from '../core/domain/press-labels'
import type { RowPress } from '../core/domain/presses'
import { rowKeyPlan } from '../core/view/action-plan'
import { applyPress } from '../core/view/press-reducer'
import {
  drawnPreconditions,
  drawnVersions,
  isCancelOfHeld,
  missingCheck,
  pressRefusal,
} from '../core/view/press-preconditions'
import type { PrPress } from '../core/view/pr-press'
import { allRows } from '../core/view/rows'
import { sessionView } from '../core/view/session-view'
import { emptySession } from '../core/view/session-files'
import { NO_HOLDS, SETTLED_MS } from '../core/view/timing'
import type { Finding, Item, PressKind, PrView, Session } from '../types'

const VALID_PRESS_KINDS = new Set<PressKind>(['talk', 'handoff', 'local', 'mark', 'view'])

const SAMPLE_PR: PrView = {
  ref: 'acme/app#42',
  number: 42,
  title: 'Ship guardrail checks',
  url: 'https://github.com/acme/app/pull/42',
  state: 'OPEN',
  base: 'next',
  isDraft: false,
  headSha: 'abc1234',
  mergeable: 'MERGEABLE',
  reviewDecision: 'APPROVED',
  checks: [],
  threads: [],
  isYours: true,
  wasSeenOpen: true,
  error: null,
  fetchedAt: 1000,
}

const CTX = {
  now: 10_000,
  turnsStarted: 1,
  holdMs: 1_500,
  sessionPrs: NO_SESSION_PRS,
  comparePage: '/plugin/hooks/compare-page.html',
  compareInBackground: true,
}

function makeQuestion(id: string, ask: string, options: string[]): Item {
  return {
    id,
    kind: 'question',
    label: null,
    ask,
    options,
    rec: options[0] ?? null,
    helps: [],
    turn: 1,
    at: 1_000,
    reportedAt: 1_000,
    from: 'record',
  }
}

function makeFinding(id: string, title: string): Finding {
  return {
    id,
    kind: 'issue',
    title,
    detail: 'Found during review',
    path: 'core/example.ts',
    at: 1_500,
  }
}

describe('press invariants', () => {
  test('missingCheck enforces row-version on answer/type and pr-head-sha on pr-merge', () => {
    const answer: RowPress = { action: 'answer', id: 'q1', option: 'Yes' }
    const reply: RowPress = { action: 'type', id: 'q1', text: 'Let us wait' }
    const merge: PrPress = { action: 'pr-merge', ref: SAMPLE_PR.ref }

    expect(missingCheck(answer, [])).not.toBeNull()
    expect(missingCheck(reply, [])).not.toBeNull()
    expect(missingCheck(merge, [])).not.toBeNull()

    expect(missingCheck(answer, [{ kind: 'row-version', row: 'other', version: 'v1' }])).not.toBeNull()
    expect(missingCheck(merge, [{ kind: 'pr-head-sha', ref: 'other#1', sha: 'abc' }])).not.toBeNull()

    const drawn = {
      drawnVersions: {
        rows: { q1: 'v1' },
        prHeads: { [SAMPLE_PR.ref]: 'abc1234' },
      },
    }
    expect(missingCheck(answer, drawnPreconditions(drawn, answer))).toBeNull()
    expect(missingCheck(reply, drawnPreconditions(drawn, reply))).toBeNull()
    expect(missingCheck(merge, drawnPreconditions(drawn, merge))).toBeNull()
  })

  test('pressRefusal allows cancelling a held send after the row changes and refuses once sent', () => {
    const q = makeQuestion('q1', 'Deploy now?', ['Yes', 'No'])
    const ledger = { ...EMPTY, items: [q] }
    const beforeSession: Session = {
      ...emptySession(),
      ledger,
      presence: { ...emptySession().presence, turnsStarted: 1 },
    }
    const drawnBefore = { drawnVersions: drawnVersions(beforeSession, ['q1'], []) }

    const pressed = applyPress(ledger, undefined, { action: 'answer', id: 'q1', option: 'Yes' }, CTX)
    if ('stale' in pressed || !pressed.last) throw new Error('expected held press result')

    const cancel: RowPress = { action: 'undo', id: 'q1' }
    const otherAnswer: RowPress = { action: 'answer', id: 'q1', option: 'No' }
    const changedLedger = { ...ledger, items: [{ ...q, ask: 'Deploy later?' }] }
    const changedSession: Session = {
      ...beforeSession,
      ledger: changedLedger,
      lastActions: { q1: pressed.last },
    }

    expect(isCancelOfHeld(changedSession, cancel)).toBe(true)
    expect(isCancelOfHeld({ ...changedSession, lastActions: {} }, cancel)).toBe(false)
    expect(
      pressRefusal(changedSession, otherAnswer, drawnPreconditions(drawnBefore, otherAnswer), CTX.now),
    ).not.toBeNull()
    expect(pressRefusal(changedSession, cancel, drawnPreconditions(drawnBefore, cancel), CTX.now)).toBeNull()

    const sentSession: Session = {
      ...changedSession,
      lastActions: {
        q1: { ...pressed.last, delivery: { state: 'queued', message: 'Yes', sentAt: CTX.now } },
      },
    }
    expect(pressRefusal(sentSession, cancel, drawnPreconditions(drawnBefore, cancel), CTX.now)).toContain(
      'Too late to cancel',
    )
  })

  test('actionId returns distinct concrete IDs and rowKeyPlan uses valid PressKinds', () => {
    expect(actionId({ action: 'explain', id: 'q1' })).toBe('explain')
    expect(actionId({ action: 'discuss', id: 'q1' })).toBe('discuss')
    expect(actionId({ action: 'answer', id: 'q1', option: 'Yes' })).toBe('answer')
    expect(actionId({ action: 'address', id: 'f1' })).toBe('address')
    expect(actionId({ action: 'step', id: 't1', step: 0, label: 'Run migrate' })).toBe('step-0')
    expect(actionId({ action: 'step', id: 't1', step: 1, label: 'Run seed' })).toBe('step-1')

    const items: Item[] = [
      makeQuestion('q1', 'Use Postgres or SQLite?', ['Postgres', 'SQLite']),
      makeQuestion('q2', 'Pick a theme?', ['Light', 'Dark', 'System', 'High contrast', 'Solarized']),
      {
        id: 't1',
        kind: 'task',
        label: null,
        ask: 'Run database setup',
        options: [],
        rec: null,
        helps: [
          { kind: 'run', command: 'npm run migrate', name: 'Migrate' },
          { kind: 'run', command: 'npm run seed', name: 'Seed' },
        ],
        turn: 1,
        at: 2_000,
        reportedAt: 2_000,
        from: 'record',
      },
    ]
    const session = {
      ...emptySession(),
      ledger: { ...EMPTY, items },
      prViews: { views: { [SAMPLE_PR.ref]: SAMPLE_PR }, branchRef: SAMPLE_PR.ref, fetchedAt: 1000, isFetching: false },
    }
    const view = sessionView(session, 10_000, SETTLED_MS, NO_HOLDS)
    const rows = allRows(view)
    expect(rows.length).toBeGreaterThanOrEqual(3)

    let sawMultipleSteps = false
    for (const row of rows) {
      for (const isAllShown of [false, true]) {
        const plan = rowKeyPlan(row, isAllShown)
        const ids: string[] = []
        for (const opt of plan.options) {
          expect(VALID_PRESS_KINDS.has(opt.action.kind)).toBe(true)
          expect(actionId(opt.action.press)).toBe('answer')
        }
        for (const key of [...plan.keys, ...plan.more]) {
          if (key.slot === 'allOptions' || key.slot === 'retry') continue
          expect(VALID_PRESS_KINDS.has(key.action.kind)).toBe(true)
          ids.push(actionId(key.action.press))
        }
        expect(new Set(ids).size).toBe(ids.length)
        if (ids.includes('step-0') && ids.includes('step-1')) sawMultipleSteps = true
      }
    }
    expect(sawMultipleSteps).toBe(true)
  })

  test('applyPress records immediate feedback for talk, handoff, and answer presses', () => {
    const q = makeQuestion('q1', 'Keep strict mode?', ['Yes', 'No'])
    const f = makeFinding('f1', 'Unchecked null read')
    const ledger = { ...EMPTY, items: [q], findings: [f] }

    const talk = applyPress(ledger, undefined, { action: 'explain', id: 'q1' }, CTX)
    if ('stale' in talk || !talk.last) throw new Error('expected talk press')
    expect(talk.last.kind).toBe('talk')
    expect(talk.last.delivery?.state).toBe('queued')
    expect(talk.last.action).toBe('explain')

    const handoff = applyPress(ledger, undefined, { action: 'address', id: 'f1' }, CTX)
    if ('stale' in handoff || !handoff.last) throw new Error('expected handoff press')
    expect(handoff.last.kind).toBe('handoff')
    expect(handoff.last.delivery?.state).toBe('held')
    expect(handoff.last.action).toBe('address')

    const answer = applyPress(ledger, undefined, { action: 'answer', id: 'q1', option: 'Yes' }, CTX)
    if ('stale' in answer || !answer.last) throw new Error('expected answer press')
    expect(answer.last.kind).toBe('mark')
    expect(answer.last.delivery?.state).toBe('held')
    expect(answer.last.action).toBe('answer')
  })
})

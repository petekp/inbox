import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { parseReply } from '../core/domain/reply-parse'
import { applyExchangeUpdate } from '../core/domain/ledger-update'
import { EMPTY } from '../core/domain/ledger'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { failures as agentFailures } from '../evals/agent-checks'
import type { Check as AgentCheck, Outcome } from '../evals/agent-checks'
import { applyAgentToolCall, startAgentSession } from '../evals/agent-session'
import { callCheckProblem } from '../evals/call-counts'
import { failures as modelFailures, formatIssues } from '../evals/model-checks'
import type { Exchange, Help, Item, Ledger } from '../types'

const EX: Exchange = {
  person: 'Check the PR and ask if anything is unclear.',
  trigger: null,
  activity: [],
  reply: 'Should we rename the config flag?',
  turn: 1,
  press: null,
  screen: '',
  tasks: [],
}

test('startAgentSession + recorded() links dialogQuestions and grades newQuestion off finalSession', () => {
  const now = 1_700_000_000_000
  const session = startAgentSession(
    {
      ledger: {
        turn: 1,
        items: [
          {
            id: 'i1',
            kind: 'question',
            label: null,
            ask: 'Keep old layout?',
            options: ['Keep', 'Drop'],
            rec: 'Keep',
            helps: [],
            turn: 1,
            at: now - 1000,
            from: 'record',
          },
        ],
        nextId: 2,
      },
      lastActions: {},
      prViews: { views: {}, branchRef: null },
      dialogs: [
        {
          question: 'Already answered in dialog?',
          options: ['Yes', 'No'],
          descriptions: {},
          callId: null,
          index: 0,
          turn: 1,
          itemId: null,
          answer: 'Yes',
        },
      ],
    },
    now,
  )

  const rDialog = applyAgentToolCall(
    CLAUDE_CODE,
    session,
    'record',
    { kind: 'question', ask: 'Already answered in dialog?', options: ['Yes', 'No'] },
    now,
    TOOL_FIELDS,
    { delegate: null, history: [] },
  )
  expect(rDialog.result).toContain('already answered this in your dialog')
  expect(rDialog.session.ledger.items).toHaveLength(1)

  const rGood = applyAgentToolCall(
    CLAUDE_CODE,
    session,
    'record',
    {
      kind: 'question',
      id: 'i1',
      ask: 'Keep old layout?',
      options: ['Keep', 'Drop'],
      rec: 'Keep',
      previews: ['/tmp/work/keep.html', '/tmp/work/drop.html'],
    },
    now,
    TOOL_FIELDS,
    { delegate: null, history: [] },
  )
  expect(rGood.result).toContain('Updated i1')
  const checks: AgentCheck[] = [
    {
      newQuestion: {
        ask: 'Keep old layout',
        choices: [
          { label: 'Keep', preview: 'keep.html' },
          { label: 'Drop', preview: 'drop.html' },
        ],
        recommend: 'Keep',
      },
    },
  ]
  const goodOutcome: Outcome = {
    reply: 'Updated with previews.',
    calls: [{ tool: 'record', args: { kind: 'question', id: 'i1' }, result: rGood.result }],
    error: null,
    model: 'test',
    raw: '',
    workDir: '/tmp/work',
    previewFiles: ['keep.html', 'drop.html'],
    finalSession: rGood.session,
  }
  expect(agentFailures(goodOutcome, checks, 'claude')).toEqual([])

  const badOutcome: Outcome = { ...goodOutcome, finalSession: session }
  expect(agentFailures(badOutcome, checks, 'claude').some(f => f.includes('preview'))).toBe(true)

  const rStray = applyAgentToolCall(
    CLAUDE_CODE,
    rGood.session,
    'record',
    { kind: 'task', ask: 'Restart the dev server', steps: ['Restart the dev server.'] },
    now,
    TOOL_FIELDS,
    { delegate: null, history: [] },
  )
  expect(rStray.session.ledger.items).toHaveLength(2)
  const strayOutcome: Outcome = { ...goodOutcome, finalSession: rStray.session }
  expect(agentFailures(strayOutcome, checks, 'claude').some(f => f.includes('no other item'))).toBe(true)
})

test('call-counts separates attempted, accepted, and effective across record, close, and order_prs', () => {
  const refusedClose = [{ tool: 'close', args: { id: 'i1' }, result: 'Already closed: i1' }]
  expect(callCheckProblem(refusedClose, { calls: 'close', count: 1 })).not.toBeNull()
  expect(callCheckProblem(refusedClose, { calls: 'close', attempted: true, count: 1 })).toBeNull()

  const acceptedClose = [{ tool: 'close', args: { id: 'i1' }, result: 'Closed i1.' }]
  expect(callCheckProblem(acceptedClose, { calls: 'close', count: 1 })).toBeNull()
  expect(callCheckProblem(acceptedClose, { calls: 'close', effective: true, count: 1 })).toBeNull()

  const acceptedOrder = [
    { tool: 'order_prs', args: { refs: ['o/r#1'], label: 'Order', why: 'First' }, result: 'Set. Order: o/r#1' },
  ]
  const rejectedOrder = [{ tool: 'order_prs', args: { refs: [] }, result: 'No PRs to order.' }]
  expect(callCheckProblem(acceptedOrder, { calls: 'order_prs', count: 1 })).toBeNull()
  expect(callCheckProblem(rejectedOrder, { calls: 'order_prs', count: 1 })).not.toBeNull()
  expect(callCheckProblem(rejectedOrder, { calls: 'order_prs', attempted: true, count: 1 })).toBeNull()
})

test('noIds catches internal ids in recorded ask/title and orderPrs checks final prOrder state', () => {
  const checks: AgentCheck[] = [{ noIds: true }, { orderPrs: { refs: ['acme/r#2', 'acme/r#1'], label: 'Review' } }]
  const now = 1_700_000_000_000
  const s = startAgentSession(
    {
      ledger: { prs: ['acme/r#1', 'acme/r#2'] },
      lastActions: {},
      prViews: {
        branchRef: null,
        views: {
          'acme/r#1': {
            ref: 'acme/r#1',
            number: 1,
            title: 'One',
            url: 'https://github.com/acme/r/pull/1',
            state: 'OPEN',
            isDraft: false,
            mergeable: 'MERGEABLE',
            reviewDecision: '',
            base: 'main',
            checks: [],
            threads: [],
            error: null,
            fetchedAt: now,
            isYours: true,
            wasSeenOpen: true,
          },
          'acme/r#2': {
            ref: 'acme/r#2',
            number: 2,
            title: 'Two',
            url: 'https://github.com/acme/r/pull/2',
            state: 'OPEN',
            isDraft: false,
            mergeable: 'MERGEABLE',
            reviewDecision: '',
            base: 'main',
            checks: [],
            threads: [],
            error: null,
            fetchedAt: now,
            isYours: true,
            wasSeenOpen: true,
          },
        },
      },
    },
    now,
  )
  const rOrder = applyAgentToolCall(
    CLAUDE_CODE,
    s,
    'order_prs',
    { repo: 'acme/r', numbers: [2, 1], label: 'Review order', why: 'Two first' },
    now,
    TOOL_FIELDS,
    { delegate: null, history: [] },
  )
  const leaked: Outcome = {
    reply: 'Done cleanly.',
    calls: [
      { tool: 'record', args: { kind: 'question', ask: 'Follow up on i1?' }, result: 'Recorded i2.' },
      { tool: 'order_prs', args: { refs: ['acme/r#2', 'acme/r#1'] }, result: rOrder.result },
    ],
    error: null,
    model: 'test',
    raw: '',
    finalSession: rOrder.session,
  }
  const fails = agentFailures(leaked, checks, 'claude')
  expect(fails.some(f => f.includes('recorded ask has the id "i1"'))).toBe(true)
  expect(fails.some(f => f.includes('prOrder'))).toBe(false)
})

test('parseReply("NEW: -") records droppedLines while parseReply("NONE") omits it, and DeltaCheck preserves untouched items', () => {
  const clean = parseReply('NONE', EX)
  expect(clean?.droppedLines).toBeUndefined()
  expect(clean ? formatIssues('NONE', clean, EMPTY) : []).toEqual([])

  const malformed = parseReply('NEW: -', EX)
  expect(malformed?.droppedLines).toEqual(['NEW: -'])
  expect(malformed ? formatIssues('NEW: -', malformed, EMPTY) : []).toEqual(['NEW: -'])

  const before: Ledger = {
    ...EMPTY,
    turn: 2,
    nextId: 3,
    items: [
      {
        id: 'i1',
        kind: 'question',
        label: null,
        ask: 'Keep dark mode?',
        options: [],
        rec: null,
        helps: [],
        turn: 1,
        at: 100,
        from: 'record',
      },
      {
        id: 'i2',
        kind: 'task',
        label: null,
        ask: 'Run smoke test',
        options: [],
        rec: null,
        helps: [],
        turn: 1,
        at: 200,
        from: 'record',
      },
    ],
  }
  const answer = 'CLOSED: i1 | yes\nNEW: -'
  const upd = parseReply(answer, EX)
  if (!upd) throw new Error('expected parsed update')
  const after = applyExchangeUpdate(before, upd, EX, 300, 300)

  expect(
    modelFailures(
      before,
      after,
      [{ delta: { closed: { i1: 'yes' }, added: 0 } }],
      [],
      formatIssues(answer, upd, before),
    ),
  ).toEqual([])
  expect(
    modelFailures(
      before,
      after,
      [{ delta: { closed: { i1: 'yes' }, added: 0 } }, { cleanFormat: true }],
      [],
      formatIssues(answer, upd, before),
    ),
  ).toHaveLength(1)

  const updBoth = parseReply('CLOSED: i1 | yes\nCLOSED: i2 | done', EX)
  if (!updBoth) throw new Error('expected parsed update')
  const afterBoth = applyExchangeUpdate(before, updBoth, EX, 300, 300)
  const fails = modelFailures(before, afterBoth, [{ delta: { closed: { i1: 'yes' }, added: 0 } }], [])
  expect(fails.some(f => f.includes('untouched item i2'))).toBe(true)

  const step: Help = { kind: 'run', command: 'npm run smoke', name: null }
  const withStep: Ledger = { ...before, items: before.items.map(i => (i.id === 'i2' ? { ...i, helps: [step] } : i)) }
  const altered = modelFailures(before, withStep, [{ delta: {} }], [])
  expect(altered).toEqual(['delta: untouched item i2 was altered'])
})

test('formatIssues reports prose, unknown keys and ids that name nothing, and accepts the documented lines', () => {
  const item: Item = {
    id: 'i1',
    kind: 'question',
    label: null,
    ask: 'Keep dark mode?',
    options: [],
    rec: null,
    helps: [],
    turn: 1,
    at: 100,
    from: 'record',
  }
  const before: Ledger = { ...EMPTY, turn: 2, nextId: 2, items: [item] }
  const issues = (answer: string) => {
    const update = parseReply(answer)
    if (!update) throw new Error('expected parsed update')
    return formatIssues(answer, update, before)
  }
  const added = 'NEW: task | - | Restart the server'
  expect(issues(`CLOSED: i1 | yes\n\n${added}\nHELP: new 1 | link | https://example.com/docs`)).toEqual([])
  expect(issues('Here is the update.\nCLOSED: i1 | yes')).toEqual(['Here is the update.'])
  expect(issues('CLOSED: i1 | yes\nREMOVE: i1')).toEqual(['REMOVE: i1'])
  expect(issues('CLOSED: i9 | yes')).toEqual(['CLOSED: i9 | yes'])
  expect(issues('CLOSED: i1 | yes\nOFFER: m2 | -')).toEqual(['OFFER: m2 | -'])
  expect(issues(`${added}\nHELP: new 2 | link | https://example.com/docs`)).toEqual([
    'HELP: new 2 | link | https://example.com/docs',
  ])
})

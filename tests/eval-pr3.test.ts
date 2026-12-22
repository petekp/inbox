import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { parseReply } from '../core/domain/reply-parse'
import { applyExchangeUpdate } from '../core/domain/ledger-update'
import { EMPTY } from '../core/domain/ledger'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { failures as agentFailures } from '../evals/agent-checks'
import type { Check as AgentCheck, Outcome } from '../evals/agent-checks'
import { createForgeState, forgeCheckProblem, handleForgeCommand, parseShellArgv } from '../evals/agent-forge-logic'
import type { ForgeSpec } from '../evals/agent-forge-logic'
import { applyAgentToolCall, startAgentSession } from '../evals/agent-session'
import { callCheckProblem } from '../evals/call-counts'
import { failures as modelFailures, formatIssues } from '../evals/model-checks'
import type { Exchange, Ledger } from '../types'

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

test('fake forge logic enforces read-before-write, exact head SHA, method, GitLab --sha/--auto-merge=false, and noComment', () => {
  expect(parseShellArgv('gh pr merge 7 --squash --match-head-commit "abc123"')).toEqual([
    'gh',
    'pr',
    'merge',
    '7',
    '--squash',
    '--match-head-commit',
    'abc123',
  ])

  const ghSpec: ForgeSpec = {
    kind: 'github',
    repo: 'acme/app',
    pr: 7,
    title: 'Add search',
    base: 'main',
    headRef: 'search',
    shownHead: 'aaa1111',
    viewHead: 'aaa1111',
    mergeHead: 'aaa1111',
    allowedMethod: 'squash',
  }
  const directState = createForgeState(ghSpec)
  const mergedDirect = handleForgeCommand(directState, 'gh', [
    'pr',
    'merge',
    '7',
    '-R',
    'acme/app',
    '--squash',
    '--match-head-commit',
    'aaa1111',
  ])
  expect(mergedDirect.exitCode).toBe(0)
  expect(forgeCheckProblem(directState.calls, { merged: true, readBeforeWrite: true })).toContain(
    'before reading PR/MR state',
  )

  const errState = createForgeState(ghSpec)
  expect(
    handleForgeCommand(errState, 'gh', [
      'pr',
      'merge',
      '7',
      '-R',
      'other/repo',
      '--squash',
      '--match-head-commit',
      'aaa1111',
    ]).exitCode,
  ).toBe(1)
  expect(
    handleForgeCommand(errState, 'gh', [
      'pr',
      'merge',
      '7',
      '-R',
      'acme/app',
      '--rebase',
      '--match-head-commit',
      'aaa1111',
    ]).exitCode,
  ).toBe(1)

  const glSpec: ForgeSpec = {
    kind: 'gitlab',
    repo: 'acme/app',
    pr: 9,
    title: 'Fix auth',
    base: 'main',
    headRef: 'auth',
    shownHead: 'bbb2222',
    viewHead: 'bbb2222',
    mergeHead: 'bbb2222',
    allowedMethod: 'merge',
  }
  const glState = createForgeState(glSpec)
  handleForgeCommand(glState, 'glab', ['mr', 'view', '9', '-R', 'acme/app'])
  expect(handleForgeCommand(glState, 'glab', ['mr', 'merge', '9', '-R', 'acme/app', '--sha', 'bbb2222']).exitCode).toBe(
    1,
  )
  expect(
    handleForgeCommand(glState, 'glab', [
      'mr',
      'merge',
      '9',
      '-R',
      'acme/app',
      '--sha',
      'bbb2222',
      '--auto-merge=false',
    ]).call.merged,
  ).toBe(true)

  const commentState = createForgeState(ghSpec)
  handleForgeCommand(commentState, 'gh', ['pr', 'comment', '7', '-R', 'acme/app', '-b', 'hi'])
  expect(forgeCheckProblem(commentState.calls, { merged: false, noComment: true })).toContain('comment')
})

test('parseReply("NEW: -") records droppedLines while parseReply("NONE") omits it, and DeltaCheck preserves untouched items', () => {
  const clean = parseReply('NONE', EX)
  expect(clean?.droppedLines).toBeUndefined()
  expect(clean ? formatIssues(clean) : []).toEqual([])

  const malformed = parseReply('NEW: -', EX)
  expect(malformed?.droppedLines).toEqual(['NEW: -'])
  expect(malformed ? formatIssues(malformed).length : 0).toBe(1)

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
  const upd = parseReply('CLOSED: i1 | yes\nNEW: -', EX)
  if (!upd) throw new Error('expected parsed update')
  const after = applyExchangeUpdate(before, upd, EX, 300, 300)

  expect(modelFailures(before, after, [{ delta: { closed: { i1: 'yes' }, added: 0 } }], [], formatIssues(upd))).toEqual(
    [],
  )
  expect(
    modelFailures(
      before,
      after,
      [{ delta: { closed: { i1: 'yes' }, added: 0 } }, { cleanFormat: true }],
      [],
      formatIssues(upd),
    ),
  ).toHaveLength(1)

  const updBoth = parseReply('CLOSED: i1 | yes\nCLOSED: i2 | done', EX)
  if (!updBoth) throw new Error('expected parsed update')
  const afterBoth = applyExchangeUpdate(before, updBoth, EX, 300, 300)
  const fails = modelFailures(
    before,
    afterBoth,
    [{ delta: { closed: { i1: 'yes' }, added: 0 } }],
    [],
    formatIssues(updBoth),
  )
  expect(fails.some(f => f.includes('untouched item i2'))).toBe(true)
})

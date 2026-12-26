import { expect, test } from 'bun:test'

import { STATUS_REFRESH_MS } from '../../core/runtime/session-status'
import { markSentToAgent } from '../../core/view/press-reducer'
import { NO_TRACKER, parseHook, turnEvents } from '../src/hook-events'
import { applyTurnEvent } from '../src/session'
import { emptyAgyState } from '../src/state'
import type { AgyState } from '../src/state'
import { ANTIGRAVITY } from '../src/texts'
import { payloadsOf } from './replay'

const [, preInvocation] = payloadsOf('hooks-spike.json')

test('resumed detects unseen sessions, missed steps via lastStepCount, and crashed running turns', () => {
  const unseen = applyTurnEvent(
    { ...emptyAgyState('root'), endedAt: 500 },
    { kind: 'resumed', session: 'root', cwd: '/repo', transcriptPath: '/tmp/t.jsonl', initialNumSteps: 5 },
    { now: 1000, isOpen: false, reply: '' },
  )
  expect(unseen.state.presence.ledgerState).toBe('behind')
  expect(unseen.state.root).toBe('/repo')
  expect(unseen.state.transcriptPath).toBe('/tmp/t.jsonl')
  expect(unseen.state.lastStepCount).toBe(5)
  expect(unseen.state.endedAt).toBeNull()
  expect(unseen.notes[0]).toContain(ANTIGRAVITY.recordTool)
  expect(unseen.update).toBe('exchange')

  const seen: AgyState = {
    ...emptyAgyState('root'),
    lastStepCount: 5,
    endedAt: 500,
    presence: { ...emptyAgyState('root').presence, turnsStarted: 2, turnsApplied: 2, ledgerState: 'current' },
  }
  const cleanResume = applyTurnEvent(
    seen,
    { kind: 'resumed', session: 'root', cwd: '/repo', transcriptPath: '/tmp/t.jsonl', initialNumSteps: 6 },
    { now: 2000, isOpen: false, reply: '' },
  )
  expect(cleanResume.state.presence.ledgerState).toBe('current')
  expect(cleanResume.state.lastStepCount).toBe(6)
  expect(cleanResume.notes).toEqual([])
  expect(cleanResume.update).toBe('none')

  const missedSteps = applyTurnEvent(
    seen,
    { kind: 'resumed', session: 'root', cwd: '/repo', transcriptPath: '/tmp/t.jsonl', initialNumSteps: 8 },
    { now: 2000, isOpen: false, reply: '' },
  )
  expect(missedSteps.state.presence.ledgerState).toBe('behind')
  expect(missedSteps.state.lastStepCount).toBe(8)
  expect(missedSteps.update).toBe('exchange')

  let crashed = applyTurnEvent(
    emptyAgyState('root'),
    { kind: 'prompt', session: 'root', text: 'old prompt', cwd: '/repo', transcriptPath: null, initialNumSteps: 1 },
    { now: 100, isOpen: false, reply: '' },
  ).state
  crashed = applyTurnEvent(
    crashed,
    { kind: 'turn-start', session: 'root' },
    { now: 100, isOpen: false, reply: '' },
  ).state
  const hook = parseHook(
    JSON.stringify({
      ...preInvocation,
      conversationId: 'root',
      rootConversationId: 'root',
      initialNumSteps: 5,
      lastUserInput: 'new prompt',
    }),
  )
  if (hook.kind === 'unreadable') throw new Error(hook.why)
  const resumedEvents = turnEvents(NO_TRACKER, hook, {
    isTurnRunning: crashed.presence.isTurnRunning,
    isStartedByAgy: false,
  }).events
  let afterCrash = crashed
  for (const e of resumedEvents)
    afterCrash = applyTurnEvent(afterCrash, e, { now: 5000, isOpen: false, reply: '' }).state
  expect(afterCrash.turn.person).toBe('new prompt')
  expect(afterCrash.presence.turnStartedAt).toBe(5000)
})

test('left keeps the ledger, cuts off the running turn and subagents, fails held presses, and sets endedAt', () => {
  const question = {
    id: 'q1',
    kind: 'question' as const,
    label: null,
    ask: 'Ship now?',
    context: '',
    options: ['Yes', 'No'],
    rec: 'Yes',
    helps: [],
    from: 'record' as const,
    turn: 1,
    at: 10,
  }
  const doneTask = {
    id: 't1',
    kind: 'task' as const,
    label: null,
    ask: 'Run migration',
    context: '',
    options: [],
    rec: null,
    helps: [],
    from: 'record' as const,
    turn: 1,
    at: 10,
  }
  const base = emptyAgyState('root')
  let state: AgyState = {
    ...base,
    ledger: markSentToAgent(
      {
        ...base.ledger,
        items: [],
        closed: [
          { id: 'q1', kind: 'question', ask: 'Ship now?', how: 'answered', outcome: 'Yes', at: 100, item: question },
          { id: 't1', kind: 'task', ask: 'Run migration', how: 'done', outcome: 'done', at: 200, item: doneTask },
        ],
      },
      ['t1'],
      'd-done',
    ),
    lastActions: {
      q1: {
        action: 'answer:Yes',
        kind: 'mark',
        text: 'Yes',
        at: 100,
        delivery: { state: 'queued', message: 'Re "Ship now?": Yes', id: 'd-ans' },
      },
      t1: {
        action: 'done',
        kind: 'mark',
        text: 'Done',
        at: 200,
        delivery: { state: 'queued', message: 'Done: Run migration', id: 'd-done' },
      },
    },
    sent: [
      {
        text: 'Re "Ship now?": Yes',
        press: { id: 'q1', action: 'answer' },
        at: 100,
        row: 'q1',
        queuedId: 'd-ans',
        pressedAt: 100,
        deliveryId: 'd-ans',
        phase: 'accepted',
      },
      {
        text: 'Done: Run migration',
        press: { id: 't1', action: 'done' },
        at: 200,
        row: 't1',
        queuedId: 'd-done',
        pressedAt: 200,
        deliveryId: 'd-done',
        phase: 'accepted',
      },
    ],
    held: [
      { text: 'Re "Ship now?": Yes', deliveryId: 'd-ans', waitsFor: 'turn' },
      { text: 'Done: Run migration', deliveryId: 'd-done', waitsFor: 'turn' },
    ],
    openDialog: { kind: 'permission', text: 'run npm test', since: 250 },
    stopAwaited: { since: 260, error: null },
    signInSince: 270,
  }
  state = applyTurnEvent(state, { kind: 'turn-start', session: 'root' }, { now: 300, isOpen: false, reply: '' }).state
  state = applyTurnEvent(
    state,
    {
      kind: 'tool',
      session: 'root',
      toolCall: { id: 'c1', name: 'invoke_subagent', args: { Role: 'Checker' } },
      result: 'Created the following subagent:\n{\n  "conversationId": "child-1"\n}',
      error: '',
    },
    { now: 310, isOpen: false, reply: '' },
  ).state
  state = applyTurnEvent(
    state,
    {
      kind: 'tool',
      session: 'root',
      toolCall: { id: 'c2', name: 'run_command', args: { CommandLine: 'herdr agent start helper' } },
      result: 'ok',
      error: '',
    },
    { now: 320, isOpen: false, reply: '' },
  ).state

  const left = applyTurnEvent(
    state,
    { kind: 'left', session: 'root', next: 'other' },
    { now: 500, isOpen: false, reply: '' },
  ).state
  expect(left.endedAt).toBe(500)
  expect(left.held).toEqual([])
  expect(left.sent).toEqual([])
  expect(left.openDialog).toBeNull()
  expect(left.stopAwaited).toBeNull()
  expect(left.signInSince).toBeNull()
  expect(left.presence.isTurnRunning).toBe(false)
  expect(left.turn.cutOff).toBeDefined()
  expect(left.ledger.items.map(i => i.id)).toEqual(['q1'])
  expect(left.lastActions.q1?.delivery?.state).toBe('failed')
  expect(left.lastActions.t1?.delivery?.state).toBe('failed')
  const closedTask = left.ledger.closed.find(c => c.id === 't1')
  expect(closedTask?.isSentToAgent).toBeUndefined()
  expect(closedTask?.doneNotification?.error).toBeDefined()
  const subagent = left.ledger.overview?.children.find(c => c.ref === 'child-1')
  const delegate = left.ledger.overview?.children.find(c => c.ref === 'herdr:helper')
  expect(subagent?.endedAt).toBe(500)
  expect(delegate?.endedAt).toBeNull()
})

test('tool activity covers edits, MCP tools, PR links, delegates, subagent lifecycle, and mid-turn Status refresh', () => {
  let s = emptyAgyState('root')
  s = applyTurnEvent(s, { kind: 'turn-start', session: 'root' }, { now: 1000, isOpen: false, reply: '' }).state
  const runTool = (name: string, args: Record<string, unknown>, result = 'ok', now = 1100) => {
    const r = applyTurnEvent(
      s,
      { kind: 'tool', session: 'root', toolCall: { id: 'c', name, args }, result, error: '' },
      { now, isOpen: false, reply: '' },
    )
    s = r.state
    return r
  }

  runTool('edit_file', { Path: 'src/a.ts' })
  runTool('write_file', { Path: 'src/b.ts' })
  runTool('mcp_inbox_inbox_record', { ask: 'skip' })
  runTool('call_mcp_tool', { ServerName: 'inbox_inbox', ToolName: 'close', Arguments: {} })
  runTool('mcp_docs_srv_find', { q: 'hooks' })
  runTool('call_mcp_tool', { ServerName: 'other_srv', ToolName: 'ping', Arguments: {} })
  runTool(
    'run_command',
    { CommandLine: 'gh pr create --fill' },
    'https://github.com/acme/app/pull/42\nhttp://localhost:8080',
  )
  runTool('run_command', { CommandLine: 'herdr agent start reviewer' }, 'started')
  runTool(
    'invoke_subagent',
    { Role: 'Kiwi Replier', TypeName: 'research' },
    'Created the following subagent:\n{\n  "conversationId":  "3fbbd769-08e9-431e-8a2a-b4877274d5b6"\n}',
  )

  expect(s.turn.activity).toEqual([
    'edited src/a.ts',
    'edited src/b.ts',
    'called docs_srv_find',
    'called other_srv/ping',
    'ran: gh pr create --fill',
    'URL in output: http://localhost:8080',
    'ran: herdr agent start reviewer',
    'started agent: Kiwi Replier',
  ])
  expect(s.ledger.prs).toEqual(['acme/app#42'])
  expect(s.ledger.overview?.children.map(c => ({ ref: c.ref, kind: c.kind, name: c.name }))).toEqual([
    { ref: 'herdr:reviewer', kind: 'delegate', name: 'reviewer' },
    { ref: '3fbbd769-08e9-431e-8a2a-b4877274d5b6', kind: 'subagent', name: 'Kiwi Replier' },
  ])

  s = applyTurnEvent(
    s,
    {
      kind: 'child-activity',
      session: 'root',
      child: '3fbbd769-08e9-431e-8a2a-b4877274d5b6',
      hook: 'Stop',
      fullyIdle: false,
    },
    { now: 50_000, isOpen: false, reply: '' },
  ).state
  expect(s.ledger.overview?.children.find(c => c.kind === 'subagent')?.endedAt).toBeNull()

  s = applyTurnEvent(
    s,
    {
      kind: 'child-activity',
      session: 'root',
      child: '3fbbd769-08e9-431e-8a2a-b4877274d5b6',
      hook: 'Stop',
      fullyIdle: true,
    },
    { now: 60_000, isOpen: false, reply: '' },
  ).state
  expect(s.ledger.overview?.children.find(c => c.kind === 'subagent')?.endedAt).toBe(60_000)

  const due = runTool('edit_file', { Path: 'src/c.ts' }, 'ok', 1000 + STATUS_REFRESH_MS)
  expect(due.update).toBe('status-refresh')
  const rightAfter = runTool('edit_file', { Path: 'src/d.ts' }, 'ok', 1000 + STATUS_REFRESH_MS + 1000)
  expect(rightAfter.update).toBe('none')
})

test('dialog-answered closes copied inbox questions with clean answer text and dismisses skipped questions', () => {
  const base = emptyAgyState('root')
  const withCopies: AgyState = {
    ...base,
    openDialog: { kind: 'question', text: 'Do you prefer red or blue?', since: 100 },
    ledger: {
      ...base.ledger,
      turn: 1,
      items: [
        {
          id: 'i1',
          kind: 'question',
          label: null,
          ask: 'Do you prefer red or blue?',
          context: '',
          options: ['Red', 'Blue'],
          rec: null,
          helps: [],
          from: 'record',
          turn: 1,
          at: 90,
        },
        {
          id: 'i2',
          kind: 'question',
          label: null,
          ask: 'Which size?',
          context: '',
          options: ['Small', 'Large'],
          rec: null,
          helps: [],
          from: 'record',
          turn: 1,
          at: 90,
        },
      ],
    },
  }
  const answered = applyTurnEvent(
    withCopies,
    {
      kind: 'dialog-answered',
      session: 'root',
      toolCall: {
        id: 'call_1',
        name: 'ask_question',
        args: {
          questions: [
            { question: 'Do you prefer red or blue?', options: ['Red', 'Blue'], is_multi_select: false },
            { question: 'Which size?', options: ['Small', 'Large'], is_multi_select: false },
          ],
        },
      },
      result: 'Duration: 9s\nA1: Blue\nA2: User Skipped',
      error: null,
    },
    { now: 200, isOpen: false, reply: '' },
  )
  expect(answered.state.openDialog).toBeNull()
  expect(answered.state.ledger.items.map(i => i.id)).toEqual(['i2'])
  expect(answered.state.ledger.closed.find(c => c.id === 'i1')).toMatchObject({ how: 'answered', outcome: 'Blue' })
  expect(answered.state.turn.activity[0]).toContain('answer: Blue')
  expect(answered.state.turn.activity[0]).not.toContain('A1:')
  expect(answered.state.turn.activity[0]).not.toContain('Duration:')

  const skipped = applyTurnEvent(
    withCopies,
    {
      kind: 'dialog-answered',
      session: 'root',
      toolCall: {
        id: 'call_2',
        name: 'ask_question',
        args: { questions: [{ question: 'Do you prefer red or blue?', options: ['Red', 'Blue'] }] },
      },
      result: 'A1: User Skipped',
      error: null,
    },
    { now: 200, isOpen: false, reply: '' },
  )
  expect(skipped.state.ledger.items.map(i => i.id)).toEqual(['i1', 'i2'])
  expect(skipped.state.turn.activity[0]).toContain('the user dismissed it without answering')
})

test('continuation records unknown trigger, and Stop keeps either its own error or stopAwaited error', () => {
  let s = emptyAgyState('root')
  s = applyTurnEvent(
    s,
    { kind: 'continuation', session: 'root', cwd: null, transcriptPath: null },
    { now: 1000, isOpen: false, reply: '' },
  ).state
  s = applyTurnEvent(s, { kind: 'turn-start', session: 'root' }, { now: 1000, isOpen: false, reply: '' }).state
  const ended = applyTurnEvent(
    s,
    { kind: 'turn-end', session: 'root', terminationReason: 'NO_TOOL_CALL', error: '' },
    { now: 2000, isOpen: false, reply: 'Subagent finished.' },
  )
  expect(ended.state.presence.lastTypedMessageAt).toBeNull()
  expect(ended.state.pending[0]?.ex.person).toBeNull()
  expect(ended.state.pending[0]?.ex.trigger).toBe('unknown')
  expect(ended.update).toBe('exchange')

  const failedStart = applyTurnEvent(
    emptyAgyState('root'),
    { kind: 'turn-start', session: 'root' },
    { now: 3000, isOpen: false, reply: '' },
  ).state
  const failedEnd = applyTurnEvent(
    failedStart,
    { kind: 'turn-end', session: 'root', terminationReason: 'ERROR', error: '429 rate limit exceeded' },
    { now: 4000, isOpen: false, reply: '' },
  )
  expect(failedEnd.state.stop).toEqual({
    kind: 'api-error',
    apiError: { cause: 'rate-limit', text: null },
    detail: 'rate_limit',
    resets: null,
    at: 4000,
  })

  const awaitedError: AgyState = { ...failedStart, stopAwaited: { since: 3500, error: 'Model error' } }
  const cleanStopAfterErrorStatus = applyTurnEvent(
    awaitedError,
    { kind: 'turn-end', session: 'root', terminationReason: 'NO_TOOL_CALL', error: '' },
    { now: 4000, isOpen: false, reply: '' },
  )
  expect(cleanStopAfterErrorStatus.state.stop).toEqual({
    kind: 'api-error',
    apiError: { cause: 'other', text: 'Model error' },
    detail: 'Model error',
    resets: null,
    at: 4000,
  })
})

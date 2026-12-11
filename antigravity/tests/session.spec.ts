import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { press, wakeAfterSettle } from '../../core/runtime/host-press'
import { exclusiveKeys, runUpdates } from '../../core/runtime/session-host'
import type { SessionHost } from '../../core/runtime/session-host'
import { STATUS_REFRESH_MS } from '../../core/runtime/session-status'
import { markSentToAgent } from '../../core/view/press-reducer'
import { allRows } from '../../core/view/rows'
import { sessionView } from '../../core/view/session-view'
import { NO_HOLDS } from '../../core/view/timing'
import { fakeHostWith, runSessionScript } from '../../tests/session-script'
import { agyDelivery } from '../src/deliver'
import { NO_TRACKER, parseHook, turnEvents } from '../src/hook-events'
import type { Tracker } from '../src/hook-events'
import { applyTurnEvent, needsReply } from '../src/session'
import { agyStore, emptyAgyState } from '../src/state'
import type { AgyState } from '../src/state'
import { ANTIGRAVITY, inboxToolName } from '../src/texts'
import { payloadsOf } from './replay'

const SETTLE_WINDOW_MS = 1000
const MODEL_ANSWER = 'NEW: decide | 1 | Use Node or Python? | Node / Python | Node'
const [sessionStart, preInvocation, stop] = payloadsOf('hooks-spike.json')

type Storage = Pick<SessionHost<AgyState>, 'read' | 'update' | 'exclusive'>

function withTempStore<T>(fn: (storage: Storage) => Promise<T>) {
  const dir = mkdtempSync(join(tmpdir(), 'inbox-agy-session-'))
  const root = String(sessionStart?.rootConversationId)
  const exclusive = exclusiveKeys()
  const storage: Storage = {
    read: () => agyStore.readState(dir, root),
    update: change => agyStore.updateState(dir, root, change),
    exclusive: f => exclusive.run(root, f),
  }

  return fn(storage).finally(() => rmSync(dir, { recursive: true, force: true }))
}

test('one scripted session runs through the agy session state store', () =>
  withTempStore(storage =>
    runSessionScript(fakeHostWith<AgyState>(storage), (actual, expected, label) =>
      expect(actual, label).toEqual(expected),
    ),
  ))

test('a press message hc send typed arrives as the exact prompt and reads arrived on its row', () =>
  withTempStore(async storage => {
    const sends: string[][] = []
    const exec = async (args: string[]) => {
      sends.push(args)
      return { code: 0, stdout: '', stderr: '' }
    }
    let clock = 1_000_000
    const now = () => (clock += 10)
    const delivery = agyDelivery<AgyState>({
      exec,
      hc: 'hc',
      terminal: 't31',
      read: storage.read,
      update: storage.update,
    })
    const host = {
      ...fakeHostWith<AgyState>(storage)(async () => MODEL_ANSWER).host,
      names: ANTIGRAVITY,
      now,
      deliver: delivery.deliver,
      isDeliveryHeldUntilRun: true,
    }
    let tracker: Tracker = NO_TRACKER
    const hook = async (payload: Record<string, unknown> | undefined, reply = '') => {
      const parsed = parseHook(JSON.stringify(payload))
      if (parsed.kind === 'unreadable') throw new Error(parsed.why)
      const before = await host.read()
      const r = turnEvents(tracker, parsed, before.presence.isTurnRunning)
      tracker = r.tracker
      const sentBy: unknown[] = []
      for (const e of r.events)
        await host.update(s => {
          const applied = applyTurnEvent(s, e, { now: now(), isOpen: false, reply })
          if (e.kind === 'prompt') sentBy.push(applied.sentBy)
          return applied.state
        })
      return sentBy
    }
    const rowsNow = async () => {
      const view = sessionView(await host.read(), now(), SETTLE_WINDOW_MS, { ...NO_HOLDS, shownSince: 0 })
      return {
        rows: allRows(view).map(r => `${r.title}: ${r.state.is}`),
        deliveries: Object.values(view.lastActions).map(last => last.delivery?.state ?? null),
      }
    }

    await hook(sessionStart)
    expect(await hook({ ...preInvocation, lastUserInput: 'Add a greeting CLI' })).toEqual([null])
    const typedAt = (await host.read()).presence.lastTypedMessageAt
    await hook(stop, 'Plan written. Which runtime?')
    await runUpdates(host)
    const question = (await host.read()).ledger.items.find(i => i.kind === 'question')
    if (!question) throw new Error('the inbox model answer added no question')
    await press(host, { action: 'answer', id: question.id, option: 'Node' }, false, { ...NO_HOLDS, shownSince: 0 })
    const woken = wakeAfterSettle({ ...host, now: () => now() + SETTLE_WINDOW_MS })
    const message = 'Re "Use Node or Python?": Node'
    while (sends.length === 0) await new Promise(resolve => setTimeout(resolve, 1))
    expect(sends).toEqual([['hc', 'send', 't31', message]])
    expect((await rowsNow()).deliveries).toEqual(['queued'])

    const [sentBy] = await hook({ ...preInvocation, lastUserInput: message })
    await delivery.onSaved(await host.read())
    await woken
    expect(sentBy).toMatchObject({ press: { action: 'answer', id: question.id } })
    expect(await rowsNow()).toEqual({ rows: ['Use Node or Python?: settled'], deliveries: ['arrived'] })
    expect((await host.read()).presence.lastTypedMessageAt).toBe(typedAt)
  }))

test('needsReply is true only for turn-end', () => {
  expect(needsReply({ kind: 'turn-end', session: 'r', terminationReason: 'NO_TOOL_CALL', error: '' })).toBe(true)
  expect(needsReply({ kind: 'turn-start', session: 'r' })).toBe(false)
  expect(needsReply({ kind: 'started', session: 'r', cwd: null, transcriptPath: null })).toBe(false)
})

test('resumed marks unseen sessions behind with guidance, and keeps seen current sessions current without repeating guidance', () => {
  const unseen = applyTurnEvent(
    { ...emptyAgyState('root'), endedAt: 500 },
    { kind: 'resumed', session: 'root', cwd: '/repo', transcriptPath: '/tmp/t.jsonl', initialNumSteps: 5 },
    { now: 1000, isOpen: false, reply: '' },
  )
  expect(unseen.state.presence.ledgerState).toBe('behind')
  expect(unseen.state.root).toBe('/repo')
  expect(unseen.state.transcriptPath).toBe('/tmp/t.jsonl')
  expect(unseen.state.endedAt).toBeNull()
  expect(unseen.notes[0]).toContain(ANTIGRAVITY.recordTool)
  expect(unseen.update).toBe('exchange')

  const seen: AgyState = {
    ...emptyAgyState('root'),
    endedAt: 500,
    presence: { ...emptyAgyState('root').presence, turnsStarted: 2, turnsApplied: 2, ledgerState: 'current' },
  }
  const resumedSeen = applyTurnEvent(
    seen,
    { kind: 'resumed', session: 'root', cwd: '/repo', transcriptPath: '/tmp/t.jsonl', initialNumSteps: 5 },
    { now: 2000, isOpen: false, reply: '' },
  )
  expect(resumedSeen.state.presence.ledgerState).toBe('current')
  expect(resumedSeen.state.endedAt).toBeNull()
  expect(resumedSeen.notes).toEqual([])
  expect(resumedSeen.update).toBe('none')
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
  runTool(inboxToolName('record'), { ask: 'skip' })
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

test('dialog-answered closes copied inbox questions on A1 answers and dismisses skipped questions', () => {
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
      result: 'A1: Blue\nA2: User Skipped',
      error: null,
    },
    { now: 200, isOpen: false, reply: '' },
  )
  expect(answered.state.openDialog).toBeNull()
  expect(answered.state.ledger.items.map(i => i.id)).toEqual(['i2'])
  expect(answered.state.ledger.closed.find(c => c.id === 'i1')).toMatchObject({ how: 'answered', outcome: 'Blue' })
  expect(answered.state.turn.activity[0]).toContain('answer: A1: Blue')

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

test('continuation records an unknown-trigger exchange without marking a typed message, and Stop errors create api-error stops', () => {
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
})

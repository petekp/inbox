import { afterEach, beforeEach, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { RowPress } from '../../core/domain/presses'
import { pressFileText } from '../../core/remote/herdr-press-write'
import { RESUMING_REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { NO_HOLDS } from '../../core/view/timing'
import { createInbox } from '../src/host'
import { updateState } from '../src/state'
import {
  call,
  deps,
  endAgent,
  endWorld,
  isPending,
  makeCtx,
  MODEL_ANSWER,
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

test('a session with no UI leaves no state and takes all Inbox tools out of its active tools', async () => {
  w.hasUI = false
  createInbox(pi(), deps())
  await call('session_start', { type: 'session_start' })
  expect(w.activeTools).toEqual(['read', 'bash'])
  const result = await prompt('hello')
  await call('tool_result', { toolName: 'bash', input: { command: 'ls' } })
  await endAgent('Done.')
  const recorded = await record({ kind: 'task', ask: 'Try it' })
  await settle()
  expect(result).toBeUndefined()
  expect(w.completions).toEqual([])
  expect(recorded.content[0].text).toBe('The inbox is not shown in this session.')
  expect(() => state()).toThrow()
})

test('a subagent leaves no state and takes all Inbox tools out of its active tools', async () => {
  w.agentKind = 'sub'
  createInbox(pi(), deps())
  await call('session_start', { type: 'session_start' })
  expect(w.activeTools).toEqual(['read', 'bash'])
  await prompt('hello')
  await endAgent('Done.')
  await settle()
  expect(w.completions).toEqual([])
  expect(() => state()).toThrow()
})

test('an omp that gives no agent kind still watches a main session and skips one with no UI', async () => {
  w.agentKind = undefined
  createInbox(pi(), deps())
  await call('session_start', { type: 'session_start' })
  expect(w.activeTools).toEqual(['read', 'bash', 'record', 'close', 'order_prs', 'set_milestones'])
  await prompt('hello')
  expect(() => state()).not.toThrow()
  w.hasUI = false
  await call('session_start', { type: 'session_start' }, makeCtx('quiet'))
  expect(w.activeTools).toEqual(['read', 'bash'])
  await prompt('hello', makeCtx('quiet'))
  expect(() => state('quiet')).toThrow()
})

test('a watched session keeps record and close in its tools', async () => {
  createInbox(pi(), deps())
  await call('session_start', { type: 'session_start' })
  expect(w.activeTools).toEqual(['read', 'bash', 'record', 'close', 'order_prs', 'set_milestones'])
})

test('state from a crashed process that left an update or a turn running is cleared when the session starts', async () => {
  createInbox(pi(), deps())
  await prompt('hello')
  await endAgent('Done.')
  await settle()
  const file = join(w.dir, 'sessions', 's1.json')
  const saved = state()
  const { writeFileSync } = await import('node:fs')
  writeFileSync(
    file,
    JSON.stringify({ ...saved, presence: { ...saved.presence, isUpdating: true, isTurnRunning: true } }),
  )

  w.handlers = new Map()
  createInbox(pi(), deps())
  await call('session_start', { type: 'session_start' })
  await settle()
  expect(state().presence).toMatchObject({ isUpdating: false, isTurnRunning: false })
})

const message = (message: Record<string, unknown>) => ({ type: 'message', message })

const earlierBranch = () => [
  message({ role: 'user', content: 'Before the clear' }),
  { type: 'reset_boundary' },
  message({ role: 'developer', content: 'Injected by omp' }),
  message({ role: 'user', content: [{ type: 'text', text: 'Add a greeting CLI. Node or Python?' }] }),
  message({ role: 'custom', customType: 'inbox', display: false, content: 'inbox: nothing waits on the user' }),
  message({
    role: 'assistant',
    content: [
      { type: 'text', text: 'I will check the repo.' },
      { type: 'toolCall', id: 'c1', name: 'bash', arguments: { command: 'ls' } },
      { type: 'toolCall', id: 'c2', name: 'record', arguments: { kind: 'task', ask: 'Try it' } },
      { type: 'toolCall', id: 'c3', name: 'ask', arguments: { questions: [{ question: 'Which runtime?' }] } },
    ],
  }),
  message({ role: 'toolResult', toolCallId: 'c3', content: [{ type: 'text', text: 'Node' }], isError: false }),
  message({
    role: 'assistant',
    content: [
      {
        type: 'toolCall',
        id: 'c4',
        name: 'ask',
        arguments: {
          html: '<form><label>Command name <input type="text" name="command" value="greet"></label></form>',
        },
      },
    ],
  }),
  message({
    role: 'toolResult',
    toolCallId: 'c4',
    content: [{ type: 'text', text: 'User answers:\n{"command": "hello"}' }],
    details: { answers: [{ name: 'command', question: 'Command name', answer: 'hello' }] },
    isError: false,
  }),
  message({
    role: 'assistant',
    content: [{ type: 'toolCall', id: 'c5', name: 'ask', arguments: { html: '<form><p>Ready?</p></form>' } }],
  }),
  message({
    role: 'toolResult',
    toolCallId: 'c5',
    content: [{ type: 'text', text: 'Error: the form has no named controls.' }],
    details: { answers: [] },
    isError: false,
  }),
  message({ role: 'assistant', content: [{ type: 'text', text: 'The plan is written.' }] }),
]

test('a resumed session with earlier turns is marked behind and catches up over its branch', async () => {
  w.branch = earlierBranch()
  createInbox(pi(), deps())
  await call('session_start', { type: 'session_start' })
  await settle()

  expect(w.completions).toHaveLength(1)
  const conversation = w.completions[0]!.prompt.match(/<conversation>\n([\s\S]*?)\n<\/conversation>/)?.[1]
  expect(conversation).toBe(
    [
      'Person: Add a greeting CLI. Node or Python?',
      'Agent: I will check the repo.',
      'Agent ran: ls',
      'Agent asked the user in a dialog: "Which runtime?"; answer: Node',
      'Agent asked the user in a dialog: "Command name"; answer: "Command name"="hello"',
      'Agent: The plan is written.',
    ].join('\n'),
  )
  expect(state().presence.ledgerState).toBe('current')
  expect(state().ledger.items.map((i: { ask: string }) => i.ask)).toEqual(['Use Node or Python?'])

  await call('session_switch', { type: 'session_switch', reason: 'resume' })
  await settle()
  expect(w.completions).toHaveLength(1)
})

test('a new session with no earlier turns, and a session that has no UI, start without a catch-up', async () => {
  createInbox(pi(), deps())
  await call('session_start', { type: 'session_start' })
  await settle()
  expect(w.completions).toEqual([])

  w.branch = earlierBranch()
  w.hasUI = false
  await call('session_start', { type: 'session_start' }, makeCtx('s2'))
  await settle()
  expect(w.completions).toEqual([])
})

const forkOf = (parent: string) => ({
  type: 'session_switch',
  reason: 'fork',
  previousSessionFile: `/sessions/2026-10-20T05-01-10-123Z_${parent}.jsonl`,
})

test('a forked session takes its parent’s ledger and does not catch up, and catches up when the parent has none', async () => {
  createInbox(pi(), deps())
  await record({ kind: 'task', ask: 'Try the CLI by hand' }, makeCtx('parent'))
  await call('session_start', { type: 'session_start' }, makeCtx('parent'))
  await settle()
  const parentItems = state('parent').ledger.items

  w.branch = earlierBranch()
  await call('session_switch', forkOf('parent'), makeCtx('child'))
  await settle()
  expect(w.completions).toEqual([])
  expect(state('child').ledger.items).toEqual(parentItems)
  expect(state('child').presence.ledgerState).toBe('current')

  await call('session_switch', forkOf('missing'), makeCtx('orphan'))
  await settle()
  expect(w.completions).toHaveLength(1)
  expect(state('orphan').ledger.items.map((i: { ask: string }) => i.ask)).toEqual(['Use Node or Python?'])
})

test('a branch into a new session takes the parent’s ledger, and a branch in the same session copies nothing', async () => {
  createInbox(pi(), deps())
  await record({ kind: 'task', ask: 'Try the CLI by hand' }, makeCtx('parent'))
  await call('session_start', { type: 'session_start' }, makeCtx('parent'))
  await settle()

  w.branch = earlierBranch()
  const { previousSessionFile } = forkOf('parent')
  await call('session_branch', { type: 'session_branch', reason: 'btw', previousSessionFile }, makeCtx('child'))
  await settle()
  expect(w.completions).toEqual([])
  expect(state('child').ledger.items).toEqual(state('parent').ledger.items)

  await call('session_branch', { type: 'session_branch', reason: 'branch', previousSessionFile }, makeCtx('parent'))
  await settle()
  expect(w.completions).toEqual([])
  expect(state('parent').ledger.items.map((i: { ask: string }) => i.ask)).toEqual(['Try the CLI by hand'])
})

test('a resume keeps its own ledger even when the event names another session file', async () => {
  createInbox(pi(), deps())
  await record({ kind: 'task', ask: 'Try the CLI by hand' }, makeCtx('parent'))
  await call('session_switch', { ...forkOf('parent'), reason: 'resume' }, makeCtx('other'))
  await settle()
  expect(state('other').ledger.items).toEqual([])
})

test('a session switch defers a pending catch-up until the original branch is readable again', async () => {
  createInbox(pi(), deps())
  const ctx = makeCtx() as { sessionManager: { getSessionId: () => string } }
  let id = 's1'
  ctx.sessionManager.getSessionId = () => id
  await call('session_start', { type: 'session_start' }, ctx)
  await settle()
  await prompt('Which runtime?', ctx)
  await updateState(w.dir, id, s => ({ ...s, presence: { ...s.presence, ledgerState: 'behind' } }))
  const ended = endAgent('Plan written.', {}, ctx)
  id = 's2'
  await ended
  await settle()
  expect(w.completions).toEqual([])
  expect(state().presence).toMatchObject({
    isConversationUnreadable: false,
    isUpdating: false,
    turnsApplied: 0,
    failedAttempts: 0,
  })
  expect(state().pending).toHaveLength(1)
  id = 's1'
  w.branch = earlierBranch()
  await call('session_switch', { type: 'session_switch', reason: 'resume' }, ctx)
  await settle()
  expect(w.completions).toHaveLength(1)
  expect(w.completions[0]?.prompt).toContain('Add a greeting CLI.')
  expect(state().presence.ledgerState).toBe('current')
  expect(state().pending).toEqual([])
})

test('a failed catch-up is tried again at the next agent end, before the exchange', async () => {
  w.branch = earlierBranch()
  createInbox(pi(), deps())
  w.reply = new Error('offline')
  await call('session_start', { type: 'session_start' })
  await settle()
  expect(state().presence.ledgerState).toBe('failed')

  w.reply = MODEL_ANSWER
  await prompt('Node')
  await endAgent('Using Node.')
  await settle()
  expect(w.completions).toHaveLength(2)
  expect(w.completions[1]!.prompt).toContain('<conversation>')
  expect(state().presence.ledgerState).toBe('current')
  expect(state().pending).toEqual([])
})

test('the folder and branch show from the session’s start, a checkout during a turn shows at its end, and a move to another folder shows at once', async () => {
  createInbox(pi(), deps())
  w.execResults.set('git', { code: 0, stdout: 'main\n' })
  await call('session_start', { type: 'session_start' })
  await settle()
  expect(state().place).toEqual({ folder: '/work', branch: 'main', repo: null })

  await prompt('switch to a feature branch')
  await call('agent_start', { type: 'agent_start' })
  w.execResults.set('git', { code: 0, stdout: 'feature\n' })
  await endAgent('Switched.')
  await settle()
  expect(state().place).toEqual({ folder: '/work', branch: 'feature', repo: null })

  w.execResults.set('git', { code: 0, stdout: 'wt/fix\n' })
  const moved = { ...(makeCtx() as object), cwd: '/work-fix' }
  await call('message_end', { message: { role: 'custom', customType: 'session-move', content: 'Moved.' } }, moved)
  await settle()
  expect(state().place).toEqual({ folder: '/work-fix', branch: 'wt/fix', repo: null })
})

const summaryIn = (stateFolder: string, id = 's1') =>
  JSON.parse(readFileSync(join(stateFolder, 'summaries', `omp-${id}.json`), 'utf8'))

test('the session omp shows has a session summary with its counts, which moves to the next session shown and goes at shutdown', async () => {
  const stateFolder = join(w.dir, 'state')
  const folder = join(stateFolder, 'summaries')
  createInbox(pi(), { ...deps(), stateFolder })
  await call('session_start', { type: 'session_start' })
  await record({ kind: 'question', ask: 'Ship it?', options: ['yes', 'no'] })
  await settle()
  expect(summaryIn(stateFolder)).toMatchObject({
    client: 'omp',
    sessionId: 's1',
    pid: process.pid,
    project: '/work',
    capabilities: { canFocus: false, remoteActions: RESUMING_REMOTE_ACTIONS },
    counts: { needsYou: 1 },
  })

  await call('session_switch', { type: 'session_switch', reason: 'resume' }, makeCtx('s2'))
  await settle()
  expect(readdirSync(folder)).toEqual(['omp-s2.json'])

  await call('session_shutdown', { type: 'session_shutdown' }, makeCtx('s2'))
  expect(readdirSync(folder)).toEqual([])
})

test('a press a scoped inbox wrote for the session omp shows is applied when omp reads the session again, and its summary says how each press went', async () => {
  const stateFolder = join(w.dir, 'state')
  const folder = join(stateFolder, 'presses', 's1')
  createInbox(pi(), { ...deps(), stateFolder })
  await call('session_start', { type: 'session_start' })
  await record({ kind: 'task', ask: 'Ship it' })
  await settle()
  const id = state().ledger.items[0].id as string
  const now = w.clock
  const pressAt = (pressId: string, press: RowPress, pressedAt: number) =>
    writeFileSync(join(folder, `${pressId}.json`), pressFileText(pressId, pressedAt, press, NO_HOLDS))
  mkdirSync(folder, { recursive: true })
  pressAt(`${now}-a-1`, { action: 'done', id }, now)
  pressAt(`${now}-b-1`, { action: 'done', id: 'gone' }, now)
  pressAt(`${now}-c-1`, { action: 'previews', id }, now)
  pressAt(`${now - 200_000}-d-1`, { action: 'dismiss', id }, now - 200_000)
  await call('session_branch', { type: 'session_branch' })
  const outcomes = () =>
    Object.fromEntries(
      Object.entries(summaryIn(stateFolder).pressOutcomes ?? {}).map(([pressId, o]) => [
        pressId,
        (o as { outcome: string }).outcome,
      ]),
    )

  const isEveryPressDone = () => Object.keys(outcomes()).length === 4 && readdirSync(folder).length === 0
  while (isPending(isEveryPressDone)) await Bun.sleep(10)
  await settle()

  expect(outcomes()).toEqual({
    [`${now}-a-1`]: 'applied',
    [`${now}-b-1`]: 'stale',
    [`${now}-c-1`]: 'refused',
    [`${now - 200_000}-d-1`]: 'expired',
  })
  expect(readdirSync(folder)).toEqual([])
  expect(state().ledger.items).toEqual([])
})

test('a press a scoped inbox wrote while omp showed another session is applied within a second of the summary naming omp again', async () => {
  const stateFolder = join(w.dir, 'state')
  const folder = join(stateFolder, 'presses', 's1')
  const summaries = join(stateFolder, 'summaries')
  createInbox(pi(), { ...deps(), stateFolder })
  await call('session_start', { type: 'session_start' })
  await record({ kind: 'task', ask: 'Ship it' })
  await settle()
  const id = state().ledger.items[0].id as string
  await call('session_switch', { type: 'session_switch', reason: 'resume' }, makeCtx('s2'))
  await settle()
  const pressId = `${w.clock}-a-1`
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, `${pressId}.json`), pressFileText(pressId, w.clock, { action: 'done', id }, NO_HOLDS))

  chmodSync(summaries, 0o500)
  try {
    await call('session_switch', { type: 'session_switch', reason: 'resume' }, makeCtx('s1'))
    await settle()
    await Bun.sleep(700)
    expect(readdirSync(folder)).toEqual([`${pressId}.json`])
  } finally {
    chmodSync(summaries, 0o700)
  }
  const claimedAt = Date.now()
  await record({ kind: 'task', ask: 'Tag it' })
  const isApplied = () =>
    readdirSync(folder).length === 0 && !state().ledger.items.some((i: { id: string }) => i.id === id)
  while (isPending(isApplied)) await Bun.sleep(10)

  expect(Date.now() - claimedAt).toBeLessThan(1000)
  await settle()
  expect(summaryIn(stateFolder).pressOutcomes[pressId].outcome).toBe('applied')
})

const crashMidTurn = async (text: string) => {
  createInbox(pi(), deps())
  await prompt(text)
  await call('agent_start', { type: 'agent_start' })
  w.branch = [message({ role: 'user', content: text })]
  w.handlers = new Map()
  createInbox(pi(), deps())
  await call('session_start', { type: 'session_start' })
  await settle()
}

test('a prompt after a crash cut off a turn starts a turn of its own, and one catch-up reads the cut-off turn', async () => {
  await crashMidTurn('Add a greeting CLI')
  await prompt('Name it greet')
  expect(state().turn.person).toBe('Name it greet')
  expect(state().presence.ledgerState).toBe('behind')

  w.branch = [...w.branch, message({ role: 'user', content: 'Name it greet' })]
  await call('agent_start', { type: 'agent_start' })
  await endAgent('Named it greet.')
  await settle()
  expect(w.completions).toHaveLength(1)
  expect(w.completions[0]!.prompt).toContain('Add a greeting CLI')
  expect(w.completions[0]!.prompt).not.toContain('<person>')
  expect(state().presence).toMatchObject({ ledgerState: 'current', turnsApplied: 2 })
})

test('a restored run with no prompt ends the cut-off turn with its prompt', async () => {
  await crashMidTurn('Add a greeting CLI')
  await call('agent_start', { type: 'agent_start' })
  await endAgent('Added the greeting CLI.')
  await settle()
  expect(w.completions).toHaveLength(1)
  expect(w.completions[0]!.prompt).toContain('Add a greeting CLI')
  expect(w.completions[0]!.prompt).toContain('Added the greeting CLI.')
})

test('a Resume still sending when omp quit reads as unconfirmed once a new omp starts the session, and not on a switch back, while a remote command’s send stays attempting for its own recovery', async () => {
  createInbox(pi(), deps())
  await call('session_start', { type: 'session_start' })
  await settle()
  const file = join(w.dir, 'sessions', 's1.json')
  const saved = state()
  const at = Date.now()
  const stop = {
    kind: 'api-error',
    apiError: { cause: 'overloaded', text: null },
    detail: 'overloaded',
    resets: null,
    at,
  }
  const delivery = { state: 'unconfirmed', message: 'Continue', id: 'd1' }
  const resume = {
    kind: 'handoff',
    action: 'resume',
    text: 'Resume',
    at: at + 1,
    turnsStarted: saved.presence.turnsStarted,
    delivery,
  }
  const attempt = {
    text: 'Continue',
    press: null,
    at: at + 1,
    row: 'session',
    queuedId: null,
    pressedAt: at + 1,
    deliveryId: 'd1',
    phase: 'attempting',
  }
  writeFileSync(
    file,
    JSON.stringify({
      ...saved,
      stop,
      lastActions: { ...saved.lastActions, session: resume },
      sent: [attempt, { ...attempt, text: 'Explain', deliveryId: 'd2', commandIds: ['c1'] }],
    }),
  )

  await call('session_start', { type: 'session_start' })
  await settle()
  expect(state().sent.map((x: { phase: string }) => x.phase)).toEqual(['attempting', 'attempting'])

  w.handlers = new Map()
  createInbox(pi(), deps())
  await call('session_start', { type: 'session_start' })
  await settle()
  expect(state().sent.map((x: { phase: string }) => x.phase)).toEqual(['uncertain', 'attempting'])
})

import { CLAUDE_CODE } from '../core/domain/model-text'
import { endTurn, messageTyped, notePrompt } from '../core/runtime/session-turns'
import { recorded } from '../core/runtime/session-presses'
import { sessionView } from '../core/view/session-view'
import type { Session } from '../types'
import { orderedKeys, runUpdates } from '../core/runtime/session-host'
import { press, wakeAfterSettle } from '../core/runtime/host-press'
import type { Ask, SessionHost, UpdateHost } from '../core/runtime/session-host'
import type { Host } from '../core/domain/model-text'
import { allRows } from '../core/view/rows'
import { NO_HOLDS } from '../core/view/timing'
import type { Effect } from '../core/view/press-reducer'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'

type ScriptedHost<S extends Session = Session> = {
  host: SessionHost<S> & Pick<UpdateHost<S>, 'inOrder' | 'delegate'> & { names: Host }
  delivered: string[]
  performed: Extract<Effect, { kind: 'open' | 'copy' | 'scroll' }>[]
}

export type MakeHost<S extends Session = Session> = (ask: Ask) => ScriptedHost<S>

export function fakeHostWith<S extends Session>(
  storage: Pick<SessionHost<S>, 'read' | 'update' | 'exclusive'>,
): MakeHost<S> {
  return ask => {
    let clock = 1_000_000
    let ids = 0
    const order = orderedKeys()
    const delivered: string[] = []
    const performed: Extract<Effect, { kind: 'open' | 'copy' | 'scroll' }>[] = []
    const host: SessionHost<S> & Pick<UpdateHost<S>, 'inOrder' | 'delegate'> & { names: Host } = {
      ...storage,
      names: CLAUDE_CODE,
      inOrder: fn => order.run('session', fn),
      delegate: async () => null,
      now: () => (clock += 10),
      ask,
      deliver: async (_s, text) => {
        delivered.push(text)
        return { state: 'accepted', queuedId: null }
      },
      perform: async (_s, effect) => {
        performed.push(effect)
        return null
      },
      refreshPrs: async () => {},
      fetchPrsInBackground: () => {},
      gh: {
        find: async () => null,
        forget: () => {},
        run: () => async () => ({ exitCode: 1, stdout: '', stderr: '' }),
        noteMissing: () => {},
      },
      glab: { find: async () => null, forget: () => {} },
      settleWindowMs: 1000,
      newId: () => `id${++ids}`,
      comparePage: '/plugin/hooks/compare-page.html',
      compareInBackground: true,
    }
    return { host, delivered, performed }
  }
}

type Equal = (actual: unknown, expected: unknown, label: string) => void

const SETTLE_WINDOW_MS = 1000

const MODEL_ANSWER = ['NEW: decide | 1 | Use Node or Python? | Node / Python | Node'].join('\n')

export async function runSessionScript<S extends Session>(makeHost: MakeHost<S>, equal: Equal): Promise<void> {
  const { host, delivered, performed } = makeHost(async () => MODEL_ANSWER)
  const holds = { ...NO_HOLDS, shownSince: await host.now() }
  const snapshot = async (later = 0) => {
    const s = await host.read()
    const view = sessionView(s, (await host.now()) + later, SETTLE_WINDOW_MS, holds)

    return {
      rows: allRows(view).map(r => `${r.title}: ${r.state.is}`),
      lastDeliveries: Object.fromEntries(
        Object.entries(view.lastActions).map(([id, last]) => [id, last.delivery?.state ?? null]),
      ),
      turns: view.turns,
      pending: s.pending.length,
      sent: s.sent.map(x => `${x.phase}: ${x.text}`),
      delivered,
      performed,
    }
  }
  const idOf = async (kind: 'question' | 'task') => (await host.read()).ledger.items.find(i => i.kind === kind)!.id
  const ANSWER = 'Re "Use Node or Python?": Node'
  const base = { lastDeliveries: {}, pending: 0, sent: [] as string[], delivered: [] as string[], performed: [] }

  await host.update(s => notePrompt(CLAUDE_CODE, s, 'Add a greeting CLI', false, null).state)
  equal(await snapshot(), { ...base, rows: [], turns: { turnsStarted: 1, turnsApplied: 0 } }, 'after the prompt')

  let toolAnswer = ''
  await host.update(async s => {
    const r = recorded(
      CLAUDE_CODE,
      s,
      'record',
      { kind: 'task', ask: 'Try the CLI by hand' },
      await host.now(),
      TOOL_FIELDS,
      null,
    )
    toolAnswer = r.result
    return r.state
  })
  equal(
    toolAnswer,
    'Recorded. The user sees it in the /inbox pane. Its close id is i1. A close id is only for the inbox tools. Never write one in a reply. It has no steps: when a command, file or link would help the user do it, record it again with id i1 and steps.',
    'the record call answer',
  )
  equal(
    await snapshot(),
    { ...base, rows: ['Try the CLI by hand: open'], turns: { turnsStarted: 1, turnsApplied: 0 } },
    'after the record call',
  )

  await host.update(s => endTurn(CLAUDE_CODE, s, 'Plan written. Which runtime?', false))
  equal(
    await snapshot(),
    { ...base, rows: ['Try the CLI by hand: open'], pending: 1, turns: { turnsStarted: 1, turnsApplied: 0 } },
    'after the turn ends',
  )

  await runUpdates(host)
  equal(
    await snapshot(),
    {
      ...base,
      rows: ['Use Node or Python?: open', 'Try the CLI by hand: open'],
      turns: { turnsStarted: 1, turnsApplied: 1 },
    },
    'after the inbox model answers',
  )

  const questionId = await idOf('question')
  const answered = await press(host, { action: 'answer', id: questionId, option: 'Node' }, false, holds)
  equal(
    answered,
    { copy: null, error: null, note: null, isUnconfirmed: false, isRowFailed: false, wakesAfterSettle: true },
    'the answer press',
  )
  equal(
    await snapshot(),
    {
      ...base,
      rows: ['Use Node or Python?: settled', 'Try the CLI by hand: open'],
      lastDeliveries: { [questionId]: 'held' },
      turns: { turnsStarted: 1, turnsApplied: 1 },
    },
    'while Undo can take the answer back',
  )

  await wakeAfterSettle({ ...host, now: async () => (await host.now()) + SETTLE_WINDOW_MS })
  equal(
    await snapshot(),
    {
      ...base,
      rows: ['Use Node or Python?: settled', 'Try the CLI by hand: open'],
      lastDeliveries: { [questionId]: 'queued' },
      sent: [`accepted: ${ANSWER}`],
      delivered: [ANSWER],
      turns: { turnsStarted: 1, turnsApplied: 1 },
    },
    'after the settle window sends it',
  )

  await host.update(s => notePrompt(CLAUDE_CODE, s, delivered[0]!, false, null).state)
  equal(
    await snapshot(),
    {
      ...base,
      rows: ['Use Node or Python?: settled', 'Try the CLI by hand: open'],
      lastDeliveries: { [questionId]: 'arrived' },
      delivered: [ANSWER],
      turns: { turnsStarted: 2, turnsApplied: 1 },
    },
    'after the message arrives',
  )

  const taskId = await idOf('task')
  const done = await press(host, { action: 'done', id: taskId }, false, holds)
  equal(done.wakesAfterSettle, true, 'Done asks for a wake')
  const undone = await press(host, { action: 'undo', id: taskId }, false, holds)
  equal(undone.note, null, 'Undo on the task')
  equal((await snapshot()).rows, ['Use Node or Python?: settled', 'Try the CLI by hand: open'], 'after Undo')
  const undoneAnswer = await press(host, { action: 'undo', id: questionId }, false, holds)
  equal(undoneAnswer.error, 'Too late to cancel. The message was already sent.', 'Undo on a row the agent already has')
  equal((await snapshot()).delivered, [ANSWER], 'Undo sends nothing')

  await press(host, { action: 'done', id: taskId }, false, holds)
  await host.update(async s =>
    messageTyped(notePrompt(CLAUDE_CODE, s, 'What is left?', false, null).state, await host.now(), 'What is left?'),
  )
  equal((await snapshot()).rows, ['Try the CLI by hand: settled'], 'after a typed message, while Undo lasts')
  equal((await snapshot(SETTLE_WINDOW_MS)).rows, [], 'after a typed message, once Undo ends')
}

export function reportedTokens(argv: readonly string[]): Record<string, string | null> {
  return Object.fromEntries(
    argv.flatMap((arg, n): [string, string | null][] => {
      const next = argv[n + 1] ?? ''
      if (arg === '--clear-token') return [[next, null]]
      if (arg !== '--token') return []
      const at = next.indexOf('=')

      return [[next.slice(0, at), next.slice(at + 1)]]
    }),
  )
}

export function reportedLabels(argv: readonly string[]): Record<string, string> {
  return Object.fromEntries(
    argv.slice(3).map(label => {
      const at = label.indexOf('=')

      return [label.slice(0, at), label.slice(at + 1)]
    }),
  )
}

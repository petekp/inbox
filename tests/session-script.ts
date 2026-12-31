import { CLAUDE_CODE } from '../core/domain/model-text'
import { endTurn, messageTyped, notePrompt, turnStarted } from '../core/runtime/session-turns'
import { recorded } from '../core/runtime/session-presses'
import type { SendOutcome } from '../core/runtime/session-presses'
import type { RowPress } from '../core/domain/presses'
import type { SessionSummary } from '../core/domain/session-tree'
import { sessionView } from '../core/view/session-view'
import type { Session } from '../types'
import { orderedKeys, runUpdates } from '../core/runtime/session-host'
import { press, wakeAfterSettle } from '../core/runtime/host-press'
import type { Ask, SessionHost, UpdateHost } from '../core/runtime/session-host'
import type { Host } from '../core/domain/model-text'
import { allRows } from '../core/view/rows'
import { NO_HOLDS } from '../core/view/timing'
import type { HostEffect } from '../core/view/press-reducer'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'

type ScriptedHost<S extends Session = Session> = {
  host: SessionHost<S> & Pick<UpdateHost<S>, 'inOrder' | 'delegate'> & { names: Host }
  delivered: string[]
  performed: HostEffect[]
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
    const performed: HostEffect[] = []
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

  await host.update(s => endTurn(CLAUDE_CODE, s, 'Plan written. Which runtime?', false, 1))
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
    messageTyped(
      notePrompt(CLAUDE_CODE, s, 'What is left?', false, null).state,
      await host.now(),
      'What is left?',
      null,
    ),
  )
  equal(
    (await snapshot()).rows,
    ['Use Node or Python?: settled', 'Try the CLI by hand: settled'],
    'after a typed message, while Undo lasts',
  )
  equal((await snapshot(SETTLE_WINDOW_MS)).rows, [], 'after a typed message, once Undo ends')
}

type Place = 'asks' | 'findings' | 'handedOff' | 'closed'
type Row = 'question' | 'task' | 'finding'

const TITLES = { question: 'Use Node or Python?', task: 'Try the CLI by hand', finding: 'Retry loop never backs off' }
const RECORDS = {
  question: { kind: 'question', ask: TITLES.question, options: ['Node', 'Python'] },
  task: { kind: 'task', ask: TITLES.task, steps: ['Run the greeting command'] },
  finding: { kind: 'finding', finding_kind: 'issue', title: TITLES.finding, detail: 'The retry spins with no delay.' },
}
const ACCEPTED: SendOutcome = { state: 'accepted', queuedId: null }
const REFUSED: SendOutcome = { state: 'rejected', reason: 'no pane' }
const LOST: SendOutcome = { state: 'unconfirmed', reason: 'timed out' }

const OPEN: Record<Row, Place> = { question: 'asks', task: 'asks', finding: 'findings' }
const LONG_AFTER_MS = 600_000

function placesIn(summary: SessionSummary) {
  const lists = { asks: summary.asks, findings: summary.findings, handedOff: summary.handedOff ?? [] }
  const placesOf = (row: Row) =>
    (['asks', 'findings', 'handedOff'] as const)
      .flatMap(list => lists[list].filter(entry => entry.title === TITLES[row]).map(() => list))
      .join(' and ') || 'closed'

  return { question: placesOf('question'), task: placesOf('task'), finding: placesOf('finding') }
}

type PressCase = { row: Row; name: string; isClosing: boolean; afterReply: Place; press: (id: string) => RowPress }

const typed = (row: Row): PressCase => ({
  row,
  name: 'a typed reply',
  isClosing: false,
  afterReply: OPEN[row],
  press: id => ({ action: 'type', id, text: 'Only in the fetch path' }),
})
const PRESSES: PressCase[] = [
  {
    row: 'question',
    name: 'an answer',
    isClosing: true,
    afterReply: 'closed',
    press: id => ({ action: 'answer', id, option: 'Node' }),
  },
  { row: 'task', name: 'Done', isClosing: true, afterReply: 'closed', press: id => ({ action: 'done', id }) },
  { row: 'finding', name: 'Fix', isClosing: false, afterReply: 'handedOff', press: id => ({ action: 'address', id }) },
  typed('question'),
  typed('task'),
  typed('finding'),
]

type SummaryHost<S extends Session> = {
  makeHost: MakeHost<S>
  summaryAt: (s: S, now: number) => Promise<SessionSummary>
}

export async function runSummaryScript<S extends Session>(
  setUp: () => Promise<SummaryHost<S>>,
  equal: Equal,
): Promise<void> {
  const started = async (c: PressCase, isDeliveryHeldUntilRun: boolean) => {
    const { makeHost, summaryAt } = await setUp()
    const { host: made } = makeHost(async () => 'NONE')
    let outcome = ACCEPTED
    let message = ''
    const expectAt = async (place: Place, when: string) => {
      const [s, now] = [await made.read(), await made.now()]
      for (const [later, wait] of [
        ['', 0],
        [', ten minutes later', LONG_AFTER_MS],
      ] as const) {
        const summary = await summaryAt(s, now + wait)
        const at = `${c.name} on a ${c.row}, ${when}${later}`
        equal(placesIn(summary), { ...OPEN, [c.row]: place }, at)
        const isListed = s.ledger.closed.some(row => row.ask === TITLES[c.row] && summary.settled?.includes(row.id))
        const isUntoldDone = c.name === 'Done' && place === 'handedOff'
        if (!isUntoldDone) equal(isListed, place === 'closed' && c.row !== 'finding', `${at}, in the settled list`)
      }
    }
    const host = {
      ...made,
      isDeliveryHeldUntilRun,
      deliver: async (_s: S, text: string) => {
        message = text
        await expectAt('handedOff', 'while its message is being sent')
        return outcome
      },
    }
    const call = (tool: 'record' | 'close', args: Record<string, unknown>) =>
      host.update(async s => recorded(CLAUDE_CODE, s, tool, args, await host.now(), TOOL_FIELDS, null).state)
    for (const args of Object.values(RECORDS)) await call('record', args)
    const { items, findings } = (await host.read()).ledger
    const id = [...items.filter(i => i.kind === c.row), ...(c.row === 'finding' ? findings : [])][0]?.id
    if (id === undefined) throw new Error(`no ${c.row} was recorded`)
    await expectAt(OPEN[c.row], 'before the press')
    await press(host, c.press(id), false, NO_HOLDS)
    await expectAt('handedOff', 'while its message can be canceled')

    return {
      expectAt,
      cancel: () => press(host, { action: 'undo', id }, false, NO_HOLDS),
      dismiss: () => press(host, { action: 'dismiss', id }, false, NO_HOLDS),
      close: () => call('close', { id, reason: 'fixed in the last commit' }),
      send: async (result: SendOutcome) => {
        outcome = result
        await wakeAfterSettle({ ...host, now: async () => (await host.now()) + host.settleWindowMs })
      },
      arrive: () => host.update(s => notePrompt(CLAUDE_CODE, s, message, false, null).state),
      startTurn: () => host.update(s => notePrompt(CLAUDE_CODE, s, 'What is left?', false, null).state),
      runTurn: () => host.update(async s => turnStarted(s, await host.now())),
      endTurn: async () => {
        await host.update(s => endTurn(CLAUDE_CODE, s, 'I am on it.', false, 1))
        await runUpdates(host)
      },
    }
  }

  for (const isDeliveryHeldUntilRun of [false, true])
    for (const c of PRESSES) {
      const start = () => started(c, isDeliveryHeldUntilRun)

      const canceled = await start()
      await canceled.cancel()
      await canceled.expectAt(OPEN[c.row], 'after Cancel')

      const refused = await start()
      await refused.send(REFUSED)
      await refused.expectAt(OPEN[c.row], 'after its message could not be sent')

      const lost = await start()
      await lost.send(LOST)
      const isAnswer = c.row === 'question' && c.isClosing
      await lost.expectAt(isAnswer ? 'asks' : 'handedOff', 'after its message was not confirmed')
      await lost.startTurn()
      await lost.endTurn()
      const lostPlace = c.isClosing ? 'closed' : OPEN[c.row]
      await lost.expectAt(lostPlace, 'after a later turn with its message not confirmed')

      const neverArrived = await start()
      await neverArrived.send(ACCEPTED)
      await neverArrived.startTurn()
      await neverArrived.endTurn()
      await neverArrived.expectAt(c.afterReply, 'after a later turn with its message never arrived')
      if (c.isClosing) {
        await neverArrived.runTurn()
        await neverArrived.expectAt('handedOff', 'while its message may wait behind a running turn')
      }

      const sent = await start()
      await sent.send(ACCEPTED)
      await sent.expectAt('handedOff', 'while its message is queued')
      await sent.arrive()
      await sent.expectAt(c.isClosing ? 'closed' : 'handedOff', 'while the agent works on it')
      await sent.endTurn()
      await sent.expectAt(c.afterReply, 'after the reply')

      if (c.isClosing) continue
      const dismissed = await start()
      await dismissed.send(LOST)
      await dismissed.dismiss()
      await dismissed.expectAt('closed', 'after Dismiss with its message not confirmed')

      const closed = await start()
      await closed.close()
      await closed.expectAt('handedOff', 'after the agent closed it before its message left')
      await closed.send(ACCEPTED)
      await closed.arrive()
      await closed.expectAt('closed', 'after the agent closed it and has its message')
    }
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

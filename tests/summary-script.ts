import { CLAUDE_CODE } from '../core/domain/model-text'
import type { RowPress } from '../core/domain/presses'
import type { SessionSummary } from '../core/domain/session-tree'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { press, wakeAfterSettle } from '../core/runtime/host-press'
import { runUpdates } from '../core/runtime/session-host'
import { recorded } from '../core/runtime/session-presses'
import type { SendOutcome } from '../core/runtime/session-presses'
import { endTurn, notePrompt, turnStarted } from '../core/runtime/session-turns'
import { NO_HOLDS } from '../core/view/timing'
import type { Session } from '../types'
import type { MakeHost } from './session-script'

type Equal = (actual: unknown, expected: unknown, label: string) => void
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

export type SummaryHost<S extends Session> = {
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
      ] as const)
        equal(
          placesIn(await summaryAt(s, now + wait)),
          { ...OPEN, [c.row]: place },
          `${c.name} on a ${c.row}, ${when}${later}`,
        )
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
        await host.update(s => endTurn(CLAUDE_CODE, s, 'I am on it.', false))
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
      await lost.expectAt('handedOff', 'after its message was not confirmed')
      await lost.startTurn()
      await lost.endTurn()
      await lost.expectAt(c.isClosing ? 'closed' : OPEN[c.row], 'after a later turn with its message not confirmed')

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

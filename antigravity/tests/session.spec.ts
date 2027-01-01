import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { press, wakeAfterSettle } from '../../core/runtime/host-press'
import { exclusiveKeys, runUpdates } from '../../core/runtime/session-host'
import type { SessionHost } from '../../core/runtime/session-host'
import { allRows } from '../../core/view/rows'
import { sessionView } from '../../core/view/session-view'
import { screenTabOf } from '../../core/view/tabs'
import { NO_HOLDS } from '../../core/view/timing'
import { fakeHostWith, runSessionScript, runSummaryScript } from '../../tests/session-script'
import { agyDelivery } from '../src/deliver'
import { NO_TRACKER, parseHook, turnEvents } from '../src/hook-events'
import type { Tracker } from '../src/hook-events'
import { summaryOnWrite } from '../src/host'
import { applyTurnEvent } from '../src/session'
import { agyStore, emptyAgyState } from '../src/state'
import type { AgyState } from '../src/state'
import { ANTIGRAVITY } from '../src/texts'
import { payloadsOf } from './replay'

const SETTLE_WINDOW_MS = 1000
const SUMMARY_SCRIPT_LIMIT_MS = 100_000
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

test(
  "an agy session's summary lists each unfinished row once, through every state its press can have",
  async () => {
    const folder = mkdtempSync(join(tmpdir(), 'inbox-agy-summary-'))
    const env = { XDG_STATE_HOME: join(folder, 'state') }
    let sessions = 0
    try {
      await runSummaryScript<AgyState>(
        async () => {
          const id = `script-${++sessions}`
          const exclusive = exclusiveKeys()

          return {
            makeHost: fakeHostWith<AgyState>({
              read: () => agyStore.readState(folder, id),
              update: change => agyStore.updateState(folder, id, change),
              exclusive: f => exclusive.run(id, f),
            }),
            summaryAt: async (s, now) => {
              await summaryOnWrite(env, folder, () => now, process.pid)?.(s)
              return JSON.parse(
                readFileSync(join(env.XDG_STATE_HOME, 'inbox/summaries', `antigravity-${id}.json`), 'utf8'),
              )
            },
          }
        },
        (actual, expected, label) => expect(actual, label).toEqual(expected),
      )
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  },
  SUMMARY_SCRIPT_LIMIT_MS,
)

test('a press message hc send typed arrives as the exact prompt and reads arrived on its row', () =>
  withTempStore(async storage => {
    const sends: string[][] = []
    let notifySent: (() => void) | null = null
    const firstSend = new Promise<void>(resolve => {
      notifySent = resolve
    })
    const exec = async (args: string[]) => {
      sends.push(args)
      notifySent?.()
      return { code: 0, stdout: '', stderr: '' }
    }
    let clock = 1_000_000
    const now = () => (clock += 10)
    const delivery = agyDelivery<AgyState>({
      exec,
      hc: () => 'hc',
      terminal: 't31',
      read: storage.read,
      update: storage.update,
      refuse: async () => undefined,
      log: () => undefined,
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
      const r = turnEvents(tracker, parsed, {
        isTurnRunning: before.presence.isTurnRunning,
        isStartedByAgy: false,
      })
      tracker = r.tracker
      const sentBy: unknown[] = []
      for (const e of r.events)
        await host.update(s => {
          const applied = applyTurnEvent(s, e, { now: now(), isOpen: false, reply })
          if (e.kind === 'prompt') sentBy.push(applied.sentBy)
          return applied.state
        })
      await delivery.onSaved(await host.read())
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
    const waking = wakeAfterSettle({ ...host, now: () => now() + SETTLE_WINDOW_MS })
    await firstSend
    const message = 'Re "Use Node or Python?": Node'
    expect(sends).toEqual([['hc', 'send', 't31', message]])
    expect((await rowsNow()).deliveries).toEqual(['queued'])

    const [sentBy] = await hook({ ...preInvocation, lastUserInput: `/plan ${message}` })
    await waking
    expect(sentBy).toMatchObject({ press: { action: 'answer', id: question.id } })
    expect(await rowsNow()).toEqual({ rows: ['Use Node or Python?: settled'], deliveries: ['arrived'] })
    expect((await host.read()).presence.lastTypedMessageAt).toBe(typedAt)
  }))

test('a prompt starts a turn of the person’s unless another agent sent it, and a turn agy starts itself counts none', () => {
  const context = { now: 1, isOpen: false, reply: '' }
  const prompted = (s: AgyState, text: string) =>
    applyTurnEvent(
      s,
      { kind: 'prompt', session: 'c1', text, cwd: null, transcriptPath: null, initialNumSteps: null },
      context,
    ).state
  const typed = prompted(emptyAgyState('c1'), 'Add a greeting CLI')
  const continued = applyTurnEvent(
    prompted(typed, '<hc from="t9">CI is green</hc>'),
    { kind: 'continuation', session: 'c1', cwd: null, transcriptPath: null, initialNumSteps: null },
    context,
  ).state
  expect([continued.ledger.turn, continued.ledger.personTurns]).toEqual([2, [1]])
})

test("a turn's end passes the shown tab into the exchange's screen text", () => {
  const running = applyTurnEvent(
    emptyAgyState('r'),
    { kind: 'turn-start', session: 'r' },
    { now: 1000, isOpen: true, reply: '', tab: screenTabOf('findings') },
  ).state
  const ended = applyTurnEvent(
    running,
    { kind: 'turn-end', session: 'r', terminationReason: 'NO_TOOL_CALL', error: '', fullyIdle: true },
    { now: 2000, isOpen: true, reply: 'Found a bug.', tab: screenTabOf('findings') },
  )
  expect(ended.state.pending[0]?.ex.screen).toContain('Finds')
})

test('a Stop while a command still runs notes the turn that left it, and leaving or starting the conversation clears the note', () => {
  const at = { now: 1000, isOpen: false, reply: 'Tests started.' }
  const running = applyTurnEvent(emptyAgyState('r'), { kind: 'turn-start', session: 'r' }, at).state
  const ended = applyTurnEvent(
    running,
    { kind: 'turn-end', session: 'r', terminationReason: 'NO_TOOL_CALL', error: '', fullyIdle: false },
    at,
  ).state
  expect(ended.presence.workLeftIn).toBe(ended.presence.turnsStarted)
  const stopEvent = { kind: 'turn-end', session: 'r', terminationReason: 'NO_TOOL_CALL', error: '' } as const
  const withServer = applyTurnEvent(running, { ...stopEvent, fullyIdle: false }, { ...at, running: ['npm run dev'] })
  expect(withServer.state.presence.workLeftIn ?? null).toBeNull()

  const left = applyTurnEvent(ended, { kind: 'left', session: 'r', next: 'other' }, at).state
  expect(left.presence.workLeftIn).toBeNull()

  const meta = { session: 'r', cwd: '/p', transcriptPath: null }
  const command = applyTurnEvent(ended, { kind: 'command-start', ...meta, initialNumSteps: 3 }, at).state
  const leftInCommand = applyTurnEvent(command, { kind: 'left', session: 'r', next: '' }, at).state
  expect(leftInCommand.presence.workLeftIn).toBeNull()

  const started = applyTurnEvent(ended, { kind: 'started', ...meta }, at).state
  expect(started.presence.workLeftIn).toBeNull()
  const resumed = applyTurnEvent(ended, { kind: 'resumed', ...meta, initialNumSteps: 3 }, at).state
  expect(resumed.presence.workLeftIn).toBeNull()
})

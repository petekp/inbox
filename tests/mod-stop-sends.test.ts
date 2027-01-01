import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { pressSending } from '../hooks/mod/mod-consent'
import { hostOf } from '../hooks/mod/mod-host'
import type { Mod } from '../hooks/mod/mod-ports'
import { runPress } from '../hooks/mod/mod-press-run'
import { mod, sessionState } from '../hooks/mod/mod-state'
import { recorded } from '../core/runtime/session-presses'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import type { RowPress } from '../core/domain/presses'
import { withFetchedPrs } from '../core/runtime/fetched-prs'
import { isPrPress, pressRowId, type PrPress } from '../core/view/pr-press'
import { drawnPreconditions, drawnVersions } from '../core/view/press-preconditions'
import { emptySession } from '../core/view/session-files'
import { NO_HOLDS, SETTLED_MS } from '../core/view/timing'
import type { PrView, Session } from '../types'
import { cleanPr } from './pr-asks-world'

const ACT_WORDS = 'Pressed a button or sent a reply in the inbox pane'

type Sent = { text: string; act: string | null; at: number }

function stoppedSession(records: Record<string, unknown>[], { pr, readMs = 0 }: { pr?: PrView; readMs?: number } = {}) {
  let now = 1_000_000
  let pressIds = 0
  let isHolding = true
  let state: Session = emptySession()
  for (const args of records) state = recorded(CLAUDE_CODE, state, 'record', args, now, TOOL_FIELDS, null).state
  const readPr = () => {
    if (pr) state = withFetchedPrs(state, { [pr.ref]: { ...pr, fetchedAt: now } }, null, false, now)
  }
  if (pr) state = { ...state, ledger: { ...state.ledger, prs: [pr.ref], madePrs: [pr.ref] } }
  readPr()
  const sleepers: { at: number; wake: () => void }[] = []
  const sent: Sent[] = []
  const running: Promise<unknown>[] = []
  const m = {
    atoms: { session: { read: async () => state }, demo: { read: async () => null } },
    clock: {
      now: async () => now,
      after: (ms: number, wake: () => void) => {
        const pending = { at: now + ms, wake }
        sleepers.push(pending)
        return {
          cancel: () => {
            const index = sleepers.indexOf(pending)
            if (index >= 0) sleepers.splice(index, 1)
          },
        }
      },
      sleep: (ms: number) => new Promise<void>(wake => sleepers.push({ at: now + ms, wake })),
    },
    commit: async (_owner: unknown, change: (s: Session) => Session | Promise<Session>) => {
      state = await change(state)
      return { session: state, unsaved: null }
    },
    conversation: {
      submit: async (text: string, consent?: string) => {
        sent.push({ text, act: consent ?? null, at: now })
        if (isHolding && !consent) return { drop: 'the session was stopped and nobody has sent input since' }
        isHolding = false
        return { text }
      },
    },
    saves: {},
    sendUi: async () => [],
    publishStatus: async () => {},
    fetchPrs: async () => {
      if (readMs > 0) await m.clock.sleep(readMs)
      readPr()
    },
    hostOf: (owner: Parameters<typeof hostOf>[1]) => hostOf(m as unknown as Parameters<typeof hostOf>[0], owner),
  }
  const pressMod = m as unknown as Parameters<typeof runPress>[0] & Pick<Mod, 'atoms' | 'clock'>
  const wasOn = mod.isOn
  mod.isOn = true
  sessionState.isSendHeld = true

  const flush = async () => {
    for (let i = 0; i < 1000; i++) await Promise.resolve()
  }
  const advance = async (ms: number) => {
    const until = now + ms
    for (;;) {
      await flush()
      const next = sleepers.filter(s => s.at <= until).sort((a, b) => a.at - b.at)[0]
      if (!next) break
      now = next.at
      sleepers.splice(sleepers.indexOf(next), 1)
      next.wake()
    }
    now = until
    await flush()
  }
  const press = async (p: RowPress | PrPress) => {
    const pressId = ++pressIds
    const when = drawnPreconditions({ drawnVersions: drawnVersions(state, [], pr ? [pr] : []) }, p)
    const isUndo = p.action === 'undo'
    running.push(
      pressSending(
        pressMod,
        { kind: isUndo ? 'view' : isPrPress(p) ? 'handoff' : 'mark', rowId: pressRowId(p), isUndo },
        async started => {
          started(pressId)
          running.push(runPress(pressMod, pressId, p, NO_HOLDS, undefined, when))
          return true
        },
      ),
    )
    await flush()
  }
  const finish = async () => {
    try {
      await advance(20_000)
      await Promise.all(running)
    } finally {
      sessionState.isSendHeld = false
      mod.isOn = wasOn
    }
  }
  const ids = () => state.ledger.items.map(i => i.id)
  const pressedAt = (row: string) => state.lastActions[row]?.at ?? 0

  return { sent, advance, press, finish, ids, pressedAt, now: () => now, read: () => state }
}

const questions = [
  { kind: 'question', ask: 'Use Node?', options: ['Yes', 'No'] },
  { kind: 'question', ask: 'Use Postgres?', options: ['Yes', 'No'] },
]
const tasks = [
  { kind: 'task', ask: 'Sign in to npm', steps: ['npm login'] },
  { kind: 'task', ask: 'Rotate the deploy key', steps: ['Open the deploy keys page'] },
]

test('after a stop, answers released together take the act of the press on the later answer', async () => {
  const run = stoppedSession(questions)
  const [node, postgres] = run.ids()
  if (!node || !postgres) throw new Error('the questions were not recorded')

  await run.press({ action: 'answer', id: node, option: 'Yes' })
  await run.advance(3_000)
  await run.press({ action: 'answer', id: postgres, option: 'Yes' })
  await run.finish()

  expect(run.sent.map(s => [s.text, s.act])).toEqual([['Re "Use Node?": Yes\nRe "Use Postgres?": Yes', ACT_WORDS]])
  expect(run.sent[0]?.at).toBe(run.pressedAt(postgres) + SETTLED_MS)
})

test('after a stop, undoing the later of two answers sends the earlier one at once, backed by the Undo press', async () => {
  const run = stoppedSession(questions)
  const [node, postgres] = run.ids()
  if (!node || !postgres) throw new Error('the questions were not recorded')

  await run.press({ action: 'answer', id: node, option: 'Yes' })
  await run.advance(3_000)
  await run.press({ action: 'answer', id: postgres, option: 'Yes' })
  await run.advance(SETTLED_MS - 500)
  const undoneAt = run.now()
  await run.press({ action: 'undo', id: postgres })
  await run.finish()

  expect(run.sent.map(s => [s.text, s.act, s.at])).toEqual([['Re "Use Node?": Yes', ACT_WORDS, undoneAt]])
  expect(run.read().lastActions[node]?.delivery?.state).toBe('queued')
})

test('after a stop, undoing the later of two Done marks tells the agent about the earlier one at once, backed by the Undo press', async () => {
  const run = stoppedSession(tasks)
  const [login, rotate] = run.ids()
  if (!login || !rotate) throw new Error('the tasks were not recorded')

  await run.press({ action: 'done', id: login })
  await run.advance(3_000)
  await run.press({ action: 'done', id: rotate })
  await run.advance(SETTLED_MS - 500)
  const undoneAt = run.now()
  await run.press({ action: 'undo', id: rotate })
  await run.finish()

  expect(run.sent).toHaveLength(1)
  expect(run.sent[0]?.at).toBe(undoneAt)
  expect(run.sent[0]?.text).toContain('Sign in to npm')
  expect(run.sent[0]?.text).not.toContain('Rotate the deploy key')
  expect(run.sent[0]?.act).toBe(ACT_WORDS)
})

test('after a stop, a Merge goes with the act of its press, though its PR is read before and after its hold', async () => {
  const pr = cleanPr(1)
  const run = stoppedSession([], { pr, readMs: 1_500 })

  await run.press({ action: 'pr-merge', ref: pr.ref })
  await run.finish()

  expect(run.sent.map(s => s.act)).toEqual([ACT_WORDS])
})

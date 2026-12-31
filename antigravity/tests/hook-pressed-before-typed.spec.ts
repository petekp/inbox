import { afterEach, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Run } from '../../core/domain/gh'
import { TOOL_FIELDS } from '../../core/domain/tool-schemas'
import { pressOn, recorded } from '../../core/runtime/session-presses'
import { prMarkId } from '../../core/view/pr-rows'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { handleHook } from '../src/hook'
import { agyStore } from '../src/state'
import { ANTIGRAVITY } from '../src/texts'

const NOW = 1_800_000_000_000
const ID = 'root-1'
const folders: string[] = []

afterEach(async () => {
  for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function answered(run: Run = async () => ({ code: 1, stdout: '', stderr: '' })) {
  const dir = await mkdtemp(join(tmpdir(), 'agy-typed-'))
  folders.push(dir)
  let clock = NOW
  const hook = (payload: Record<string, unknown>) =>
    handleHook(
      JSON.stringify({ conversationId: ID, rootConversationId: ID, lastUserInput: '', cwd: null, ...payload }),
      {
        dir,
        now: () => clock,
        run,
        activation: async () => ({
          isHost: true,
          mode: 'herdr',
          terminal: 't1',
          process: '4242-start',
          agyPath: '/opt/agy/bin/agy',
        }),
        startUpdate: () => undefined,
        log: () => undefined,
      },
    )
  await hook({ hookEventName: 'SessionStart' })
  const asked = { kind: 'question', ask: 'Deploy to production?', options: ['Yes', 'No'] }
  const store = agyStore.sessionStore(dir, ID, () => NOW)
  await store.update(s => recorded(ANTIGRAVITY, s, 'record', asked, NOW, TOOL_FIELDS, null).state)
  const id = (await store.read()).ledger.items[0]?.id
  if (id === undefined) throw new Error('no question')
  await store.update(s => {
    const drawn = { settleWindowMs: SETTLED_MS, holds: NO_HOLDS }
    const pressed = pressOn(s, { action: 'answer', id, option: 'Yes' }, NOW, drawn, {
      comparePage: '',
      compareInBackground: false,
    })
    if ('stale' in pressed) throw new Error('the press was refused')

    return { ...s, ledger: pressed.ledger, lastActions: { ...s.lastActions, ...pressed.lasts } }
  })
  const delivery = async () => (await store.read()).lastActions[id]?.delivery?.state
  expect(await delivery()).toBe('held')
  const typed = async () => {
    clock += 100
    const out = await hook({
      hookEventName: 'PreInvocation',
      invocationNum: 0,
      initialNumSteps: 1,
      lastUserInput: 'stop, do not deploy',
    })

    return JSON.stringify(out)
  }

  return { store, hook, delivery, typed }
}

test('an answer still waiting for Cancel goes beside the message typed after it, and reads as arrived', async () => {
  const { delivery, typed } = await answered()

  const out = await typed()

  expect(out).toContain('Deploy to production?')
  expect(out).toContain('The prompt is newer.')
  expect(await delivery()).toBe('arrived')
})

test('an answer sent and not yet read is named beside the message typed after it, unless a turn ended between the two', async () => {
  const { store, delivery, typed } = await answered()
  await store.update(s => {
    const rows = Object.entries(s.lastActions).map(([id, last]) => {
      const delivery = { state: 'queued' as const, message: 'Re "Deploy to production?": Yes', id: 'd1', sentAt: NOW }

      return [id, { ...last, delivery }] as const
    })
    const closed = s.ledger.closed.map(c => ({ ...c, answerMessage: { id: 'd1' } }))
    const sent = { text: 'Re "Deploy to production?": Yes', press: null, at: NOW, row: null, queuedId: null }

    return {
      ...s,
      ledger: { ...s.ledger, closed },
      lastActions: Object.fromEntries(rows),
      sent: [{ ...sent, pressedAt: NOW, deliveryId: 'd1' }],
    }
  })

  expect(await typed()).toContain('you may still get')
  expect(await delivery()).toBe('queued')
  await store.update(s => ({ ...s, presence: { ...s.presence, isTurnRunning: false, lastReplyAt: NOW + 1 } }))
  expect(await typed()).not.toContain('you may still get')
})

test('an answer pressed before the last turn ended stays out of the message agy reads next', async () => {
  const { store, delivery, typed } = await answered()
  await store.update(s => ({ ...s, presence: { ...s.presence, lastReplyAt: NOW + 1 } }))

  expect(await typed()).not.toContain('The prompt is newer.')
  expect(await delivery()).toBe('held')
})

test('a slow read of a PR holds back no other hook', async () => {
  const ref = 'acme/app#12'
  let answerGh = () => {}
  const isAnswered = new Promise<void>(resolve => (answerGh = resolve))
  let startGh = () => {}
  const isStarted = new Promise<void>(resolve => (startGh = resolve))
  const { store, hook, typed } = await answered(async args => {
    if (!args.join(' ').includes('gh')) return { code: 1, stdout: '', stderr: '' }
    startGh()
    await isAnswered
    return { code: 1, stdout: '', stderr: 'gh timed out' }
  })
  await store.update(s => ({
    ...s,
    ledger: { ...s.ledger, prs: [ref] },
    lastActions: {
      ...s.lastActions,
      [prMarkId(ref)]: {
        kind: 'handoff',
        action: 'pr-conflicts',
        text: 'Resolve conflicts',
        at: NOW,
        turnsStarted: 0,
        delivery: { state: 'held', message: 'Resolve the conflicts', until: NOW, by: null, waitsForMessage: true },
      },
    },
  }))

  const prompt = typed()
  await isStarted
  await hook({ hookEventName: 'PreInvocation', invocationNum: 1, initialNumSteps: 2 })
  answerGh()

  expect(await prompt).not.toContain('Resolve the conflicts')
  expect((await store.read()).lastActions[prMarkId(ref)]?.delivery).toMatchObject({ state: 'failed' })
})

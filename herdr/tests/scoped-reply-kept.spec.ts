import { expect, test } from 'bun:test'

import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { emptySession } from '../../core/view/session-files'
import type { Delivery, Item } from '../../types'
import { GIVE_UP_MS } from '../src/out'
import { placesOn } from '../src/place'
import { ScopeController } from '../src/scope-controller'
import { NO_WAIT } from './host-tasks'

type Published = { pressId: string; delivery: Delivery }

test('a Group reply keeps its words until its session shows it arrived, and comes back to its field when taken back', async () => {
  const now = 1_700_000_000_000
  let clock = now
  const ask: Item = {
    ...{ id: 'q1', kind: 'question', label: '1', ask: 'Ship today?', options: [], rec: null },
    ...{ helps: [], turn: 1, at: now - 500, from: 'record' },
  }
  const envelope = (sessionId: string, terminal: string, published?: Published) => {
    const session = emptySession()
    const items = sessionId === 's-wrk' ? [ask] : []
    const writtenAt = clock
    const reply = { kind: 'talk' as const, action: 'type', text: 'Reply', reply: 'Ship on Friday', at: clock }
    const pressed = published
      ? {
          lastHerdrPress: { id: published.pressId, outcome: 'applied' as const },
          lastActions: { q1: { ...reply, delivery: published.delivery } },
        }
      : {}
    return JSON.stringify(
      herdrEnvelope(
        { host: 'claude-code', agent: 'Claude', sessionId, terminal, writtenAt, remoteActions: [...REMOTE_ACTIONS] },
        { ...session, ledger: { ...session.ledger, items }, ...pressed },
      ),
    )
  }
  const files = new Map([
    ['/app/inbox/sessions/s-meta.json', envelope('s-meta', 't-meta')],
    ['/app/inbox/sessions/s-wrk.json', envelope('s-wrk', 't-wrk')],
  ])
  const presses = new Map<string, string>()
  const calls = {
    appHome: () => '/app',
    home: () => '/home',
    readTextFile: async (path: string) => files.get(path) ?? null,
    writeTextFile: async () => null,
    exec: async () => ({ code: 0, stdout: '', stderr: '' }),
    hc: async () => ({ code: 0, stdout: '', stderr: '' }),
  }
  const io = {
    now: () => clock,
    random: () => 0.25,
    write: async (path: string, text: string) => (presses.set(path, text), null),
    isGone: async (path: string) => !presses.has(path),
    claim: async (path: string) => presses.delete(path),
    wake: async () => undefined,
  }
  type TestCx = {
    notify(): void
    sleep(ms: number): Promise<unknown>
    spawn(fn: (c: TestCx) => Promise<void>): void
    timer: { every: (ms: number, fn: (c: TestCx) => void) => { cancel(): void }; after: () => { cancel(): void } }
  }
  const ticks: ((c: TestCx) => void)[] = []
  const cx: TestCx = {
    notify() {},
    sleep: async () => undefined,
    spawn(fn) {
      void fn(cx)
    },
    timer: { every: (_ms, fn) => (ticks.push(fn), { cancel() {} }), after: () => ({ cancel() {} }) },
  }
  const controller = new ScopeController(placesOn(calls, io, () => io))
  controller.init({ scope: 'fleet:herdr:local:s-meta' }, false, () => true, cx)
  const labels = (session: string, more: Record<string, string>) => ({
    [SESSION_LABEL]: session,
    [HOME_LABEL]: '/app',
    ...more,
  })
  const program = { name: 'Claude Code', shell: false }
  controller.syncTerminals(
    [
      { address: 't-meta', labels: labels('s-meta', { 'fleet.role': 'coordinator' }), program },
      { address: 't-wrk', labels: labels('s-wrk', { 'fleet.parent': 't-meta' }), program },
    ],
    true,
    cx,
    now,
  )
  await controller.provider.refresh(NO_WAIT, false, now)
  const blockId = 'scoped:herdr:local:s-wrk/q1'
  const settle = () => new Promise(resolve => setTimeout(resolve, 10))
  const read = async () => {
    for (const tick of ticks) tick(cx)
    await settle()
  }
  const publish = async (pressId: string, delivery: Delivery) => {
    clock += 1_000
    files.set('/app/inbox/sessions/s-wrk.json', envelope('s-wrk', 't-wrk', { pressId, delivery }))
    await read()
  }
  controller.selectRow(blockId, cx)
  controller.draw(null, clock)
  controller.openField(blockId, 'Reply…', cx)
  controller.editDraft(blockId, 'Ship on Friday', cx)
  controller.sendDraft(blockId, cx)
  await settle()
  expect(presses.size).toBe(1)
  expect(controller.typing).toBeNull()
  expect(controller.drafts.get(blockId)).toBe('Ship on Friday')

  clock = now + GIVE_UP_MS
  await read()
  expect(presses.size).toBe(0)
  expect(controller.drafts.get(blockId)).toBe('Ship on Friday')
  expect(controller.typing).toBe(blockId)
  const row = controller.draw(null, clock).blocks.find(b => b.id === blockId)
  expect(row?.kind === 'row' ? row.feedback?.tone : null).toBe('error')

  controller.sendDraft(blockId, cx)
  await settle()
  const pressId = [...presses.keys()][0]
    ?.split('/')
    .at(-1)
    ?.replace(/\.json$/, '')
  if (pressId === undefined) throw new Error('no press file written')
  presses.clear()
  await publish(pressId, { state: 'queued', message: 'Ship on Friday' })
  expect(controller.drafts.get(blockId)).toBe('Ship on Friday')
  expect(controller.pressErrors.has(blockId)).toBe(false)

  await publish(pressId, { state: 'arrived' })
  expect(controller.drafts.has(blockId)).toBe(false)
  expect(controller.typing).toBeNull()
})

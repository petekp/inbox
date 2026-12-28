import { expect, test } from 'bun:test'

import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { noteText } from '../../core/view/press-reducer'
import { emptySession } from '../../core/view/session-files'
import type { Delivery, Item, LastAction } from '../../types'
import { GIVE_UP_MS } from '../src/out'
import type { PaneContext } from '../src/paint-context'
import { placesOn } from '../src/place'
import { PressQueue } from '../src/press-queue'
import { ScopeController } from '../src/scope-controller'
import { SentReplies } from '../src/sent-replies'
import { NO_WAIT } from './host-tasks'
import { groupScope, listOn } from './list-on'
import { ownContext } from './own-context'

type Published = { pressId: string; outcome: 'applied' | 'stale'; delivery?: Delivery }

const NOW = 1_700_000_000_000
const BLOCK_ID = 'scoped:herdr:local:s-wrk/q1'
const WORDS = 'Ship on Friday'

async function groupReply() {
  let clock = NOW
  const ask: Item = {
    ...{ id: 'q1', kind: 'question', label: '1', ask: 'Ship today?', options: [], rec: null },
    ...{ helps: [], turn: 1, at: NOW - 500, from: 'record' },
  }
  const envelope = (sessionId: string, terminal: string, published?: Published) => {
    const session = emptySession()
    const items = sessionId === 's-wrk' ? [ask] : []
    const reply = { kind: 'talk' as const, action: 'type', text: 'Reply', reply: WORDS, at: clock }
    const lastActions: Record<string, LastAction> = published?.delivery
      ? { q1: { ...reply, delivery: published.delivery } }
      : {}
    const pressed = published
      ? { lastHerdrPress: { id: published.pressId, outcome: published.outcome }, lastActions }
      : {}
    return JSON.stringify(
      herdrEnvelope(
        {
          host: 'claude-code',
          agent: 'Claude',
          sessionId,
          terminal,
          writtenAt: clock,
          remoteActions: [...REMOTE_ACTIONS],
        },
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
  const ticks: ((cx: PaneContext) => void)[] = []
  const cx: PaneContext = ownContext({
    notify() {},
    sleep: async () => undefined,
    spawn(fn) {
      void fn(cx)
    },
    timer: { every: (_ms, fn) => (ticks.push(fn), { cancel() {} }), after: () => ({ cancel() {} }) },
  })
  const controller = new ScopeController(placesOn(calls, io, () => io))
  controller.init(false, () => true, cx)
  const labels = (session: string, more: Record<string, string>) => ({
    [SESSION_LABEL]: session,
    [HOME_LABEL]: '/app',
    ...more,
  })
  const program = { name: 'Claude Code', shell: false }
  const running = { state: 'live', report: { app: 'claude-code' } }
  controller.syncTerminals(
    [
      { address: 't-meta', labels: labels('s-meta', { 'fleet.role': 'coordinator' }), program, ...running },
      { address: 't-wrk', labels: labels('s-wrk', { 'fleet.parent': 't-meta', 'fleet.role': 'coordinator' }), program },
    ],
    true,
    cx,
    NOW,
  )
  await controller.provider.refresh(NO_WAIT, false, NOW)
  const { list, draw } = listOn(controller, groupScope('herdr:local:s-meta'))
  const settle = () => new Promise(resolve => setTimeout(resolve, 10))
  const read = async () => {
    for (const tick of ticks) tick(cx)
    await settle()
  }
  const pressIds = () =>
    [...presses.keys()].map(
      path =>
        path
          .split('/')
          .at(-1)
          ?.replace(/\.json$/, '') ?? '',
    )
  const send = async () => {
    list.selectRow(BLOCK_ID, cx)
    list.openField(BLOCK_ID, 'Reply…', cx)
    list.editDraft(BLOCK_ID, WORDS, cx)
    list.sendDraft(BLOCK_ID, cx)
    await settle()
  }
  const publish = async (published: Published) => {
    clock += 1_000
    files.set('/app/inbox/sessions/s-wrk.json', envelope('s-wrk', 't-wrk', published))
    await read()
  }
  const giveUp = async () => {
    clock = NOW + GIVE_UP_MS
    await read()
  }
  const take = (pressId: string) => {
    for (const path of presses.keys()) if (path.endsWith(`${pressId}.json`)) presses.delete(path)
  }
  draw(clock)
  return { controller, list, draw, cx, io, presses, pressIds, send, publish, giveUp, take, settle }
}

test('a Group reply keeps its words until its session shows it arrived, and comes back to its field when taken back', async () => {
  const { list, draw, cx, presses, pressIds, send, publish, giveUp, take, settle } = await groupReply()
  await send()
  expect(presses.size).toBe(1)
  expect(list.typing).toBeNull()
  expect(list.drafts.get(BLOCK_ID)).toBe(WORDS)

  await giveUp()
  expect(presses.size).toBe(0)
  expect(list.drafts.get(BLOCK_ID)).toBe(WORDS)
  expect(list.typing).toBe(BLOCK_ID)
  const row = draw(NOW + GIVE_UP_MS).blocks.find(b => b.id === BLOCK_ID)
  expect(row?.kind === 'row' ? row.feedback?.tone : null).toBe('error')

  list.sendDraft(BLOCK_ID, cx)
  await settle()
  const [pressId] = pressIds()
  if (pressId === undefined) throw new Error('no press file written')
  take(pressId)
  await publish({ pressId, outcome: 'applied', delivery: { state: 'queued', message: WORDS } })
  expect(list.drafts.get(BLOCK_ID)).toBe(WORDS)
  expect(list.pressErrors.has(BLOCK_ID)).toBe(false)

  await publish({ pressId, outcome: 'applied', delivery: { state: 'arrived' } })
  expect(list.drafts.has(BLOCK_ID)).toBe(false)
  expect(list.typing).toBeNull()
})

test('a Group reply its host finds stale comes back to its field with its words and the stale note', async () => {
  const { list, pressIds, send, publish, take } = await groupReply()
  await send()
  const [pressId] = pressIds()
  if (pressId === undefined) throw new Error('no press file written')
  take(pressId)
  await publish({ pressId, outcome: 'stale' })
  expect(list.typing).toBe(BLOCK_ID)
  expect(list.drafts.get(BLOCK_ID)).toBe(WORDS)
  expect(list.pressErrors.get(BLOCK_ID)).toBe(noteText())
})

test('a Group reply taken back after the person moved, used the list or left the page keeps its words with its field closed', async () => {
  const moved = await groupReply()
  await moved.send()
  moved.list.selectRow(BLOCK_ID, moved.cx)
  await moved.giveUp()

  const scrolled = await groupReply()
  await scrolled.send()
  scrolled.list.sentReplies.useList()
  await scrolled.giveUp()

  const left = await groupReply()
  await left.send()
  left.list.leave()
  expect(left.presses.size).toBe(1)
  await left.giveUp()

  for (const { list } of [moved, scrolled, left]) {
    expect(list.typing).toBeNull()
    expect(list.drafts.get(BLOCK_ID)).toBe(WORDS)
  }
})

test('a settle while a Group reply is still being sent keeps it, so a refusal the send finds reopens its field', async () => {
  const { controller, io } = await groupReply()
  const view = controller.provider.entryOf('herdr:local:s-wrk')?.view
  if (!view) throw new Error('the worker session was not read')
  const queue = new PressQueue(io)
  const replies = new SentReplies()
  const reply = { blockId: BLOCK_ID, sessionKey: 'herdr:local:s-wrk', rowId: 'q1', uiPressId: 1, text: WORDS }
  replies.add({ ...reply, hint: null, moves: 0 }, view)
  const now = {
    ...{ drafts: new Map([[BLOCK_ID, WORDS]]), pressErrors: new Map<string, string>() },
    ...{ typing: null, moves: 0, nextPressId: 2 },
  }
  replies.settle(now, () => ({ queue, view }))

  replies.sendEnded(1, 'Disk full')
  expect(replies.settle(now, () => ({ queue, view })).back).toEqual([{ blockId: BLOCK_ID, hint: null }])
  expect(now.pressErrors.get(BLOCK_ID)).toBe('Disk full')
})

test('a Group field opened while its reply is queued is empty, and the words come back once it closes if the reply failed', async () => {
  const { list, cx, pressIds, send, publish, take } = await groupReply()
  await send()
  const [pressId] = pressIds()
  if (pressId === undefined) throw new Error('no press file written')
  take(pressId)
  await publish({ pressId, outcome: 'applied', delivery: { state: 'queued', message: WORDS } })

  list.openField(BLOCK_ID, 'Reply…', cx)
  expect(list.drafts.has(BLOCK_ID)).toBe(false)
  await publish({ pressId, outcome: 'applied', delivery: { state: 'failed', reason: 'closed' } })
  expect([list.typing, list.drafts.has(BLOCK_ID)]).toEqual([BLOCK_ID, false])

  list.closeField(false, cx)
  expect(list.drafts.get(BLOCK_ID)).toBe(WORDS)
})

test('a Group reply that arrives while its row’s field is open does not come back as a draft once the field closes', async () => {
  const { list, cx, pressIds, send, publish, take } = await groupReply()
  await send()
  const [pressId] = pressIds()
  if (pressId === undefined) throw new Error('no press file written')
  take(pressId)
  await publish({ pressId, outcome: 'applied', delivery: { state: 'queued', message: WORDS } })
  list.openField(BLOCK_ID, 'Reply…', cx)
  await publish({ pressId, outcome: 'applied', delivery: { state: 'unconfirmed', message: WORDS } })
  await publish({ pressId, outcome: 'applied', delivery: { state: 'arrived' } })
  list.closeField(false, cx)
  expect(list.drafts.has(BLOCK_ID)).toBe(false)
})

test('a Group reply reopened before its press file arrives leaves room for a new message', async () => {
  const { list, cx, pressIds, send, publish, take } = await groupReply()
  await send()
  const [pressId] = pressIds()
  if (pressId === undefined) throw new Error('no press file written')
  list.openField(BLOCK_ID, 'Reply…', cx)
  expect(list.drafts.has(BLOCK_ID)).toBe(false)
  list.editDraft(BLOCK_ID, 'Keep this', cx)
  take(pressId)
  await publish({ pressId, outcome: 'applied', delivery: { state: 'failed', reason: 'closed' } })
  list.closeField(false, cx)
  expect(list.drafts.get(BLOCK_ID)).toBe('Keep this')
})

for (const state of ['queued', 'unconfirmed'] as const) {
  test(`a late receipt leaves identical words retyped after delivery became ${state} on a coordinator page`, async () => {
    const { list, cx, pressIds, send, publish, take } = await groupReply()
    await send()
    const [pressId] = pressIds()
    if (pressId === undefined) throw new Error('no press file written')
    take(pressId)
    await publish({ pressId, outcome: 'applied', delivery: { state, message: WORDS } })
    list.openField(BLOCK_ID, 'Reply…', cx)
    if (state === 'unconfirmed') list.editDraft(BLOCK_ID, 'Different words', cx)
    list.editDraft(BLOCK_ID, WORDS, cx)
    await publish({ pressId, outcome: 'applied', delivery: { state: 'unconfirmed', message: WORDS } })
    list.closeField(false, cx)
    await publish({ pressId, outcome: 'applied', delivery: { state: 'arrived' } })
    expect(list.drafts.get(BLOCK_ID)).toBe(WORDS)
    expect(list.sentReplies.hasPending(BLOCK_ID)).toBe(false)
  })
}

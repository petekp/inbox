import { afterEach, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'

import type { Activation } from '../src/activation'
import { handleHook } from '../src/hook'
import { agyStore } from '../src/state'
import { CONV_A, CONV_B, CONV_META, DESKTOP, makeDesktopServer, NOW, ROOT_META } from './desktop-world'

const folders: string[] = []
afterEach(async () => {
  for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true })
})

type World = Awaited<ReturnType<typeof makeDesktopServer>>
type Pending = { deliveryId: string; text: string }[]

const viewOf = async (s: World) =>
  (
    (await s.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))?.result as {
      structuredContent: { pendingMessages: Pending; needsYou: { questions: { id: string }[] } }
    }
  ).structuredContent

async function withQuestion() {
  const s = await makeDesktopServer(folders)
  await s.tool(
    'record',
    { kind: 'question', ask: 'Ship it?', context: 'Ready.', options: ['Yes', 'No'] },
    { [ROOT_META]: CONV_A, [CONV_META]: CONV_A },
  )
  const id = (await viewOf(s)).needsYou.questions[0]?.id ?? ''
  s.advance(5_000)
  await s.fireDue()

  return { s, id }
}

const answer = (s: World, id: string) =>
  s.tool('inbox_press', { press: { action: 'answer', id, option: 'Yes' }, thread: CONV_A }, { [CONV_META]: CONV_A })

const reloaded = (
  s: World,
  opts: { notify?: (message: Record<string, unknown>) => void; activation?: Activation } = {},
) =>
  makeDesktopServer(folders, {
    dir: s.dir,
    clock0: s.clock(),
    startedAt: NOW,
    handover: s.server.handover(),
    ...opts,
  })

const promptTurn = (s: World, conversation: string, lastUserInput: string) =>
  handleHook(
    JSON.stringify({
      hookEventName: 'PreInvocation',
      conversationId: conversation,
      rootConversationId: conversation,
      invocationNum: 0,
      initialNumSteps: 1,
      lastUserInput,
      cwd: s.dir,
    }),
    {
      dir: s.dir,
      now: s.clock,
      run: async () => ({ code: 1, stdout: '', stderr: '' }),
      activation: async () => DESKTOP,
      startUpdate: () => undefined,
      log: () => undefined,
    },
  )

test('a newer build waits until a pressed answer reached the agent, then sends nothing again', async () => {
  const { s, id } = await withQuestion()
  const startupDeadline = performance.now() + 1_000
  while (!s.server.isIdle() && performance.now() < startupDeadline) await Bun.sleep(5)
  expect(s.server.isIdle()).toBe(true)

  await answer(s, id)
  expect(s.server.isIdle()).toBe(false)

  s.advance(3_000)
  expect((await viewOf(s)).pendingMessages).toEqual([])
  expect(s.server.isIdle()).toBe(false)

  s.advance(3_000)
  await viewOf(s)
  s.advance(6_000)
  await s.fireDue()
  const [sent] = (await viewOf(s)).pendingMessages
  if (!sent) throw new Error('The answer was not offered to the pane')
  expect(s.server.isIdle()).toBe(false)

  await s.tool(
    'inbox_delivery',
    { deliveryId: sent.deliveryId, outcome: { state: 'accepted', queuedId: null } },
    { [CONV_META]: CONV_A },
  )
  expect(s.server.isIdle()).toBe(false)

  await promptTurn(s, CONV_A, sent.text)
  await s.hear(CONV_A)
  await viewOf(s)
  expect(s.server.isIdle()).toBe(true)

  const heard: unknown[] = []
  const next = await reloaded(s, { notify: m => heard.push(m.method) })
  s.server.stop()
  expect(heard).toEqual(['notifications/tools/list_changed'])
  expect((await viewOf(next)).pendingMessages).toEqual([])
  const saved = await agyStore.readState(s.dir, CONV_A)
  expect(saved.presence.isTurnRunning).toBe(true)
  expect(saved.ledger.closed.find(c => c.id === id)?.how).toBe('answered')
  await next.server.end()
})

test('a newer build sends an answer pressed in this process, which a restart refuses', async () => {
  const { s, id } = await withQuestion()
  await answer(s, id)
  const next = await reloaded(s)
  s.server.stop()

  for (let i = 0; i < 4; i++) {
    next.advance(3_000)
    const [sent] = (await viewOf(next)).pendingMessages
    if (sent) {
      expect(sent.text).toContain('Yes')
      await next.server.end()
      return
    }
  }
  throw new Error('The answer was never offered to the pane')
})

test('a newer build ends the running turns of conversations only the earlier build served', async () => {
  const s = await makeDesktopServer(folders)
  await promptTurn(s, CONV_B, 'Go on.')
  await s.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_B })
  const next = await reloaded(s)
  s.server.stop()
  await viewOf(next)
  expect((await agyStore.readState(s.dir, CONV_B)).presence.isTurnRunning).toBe(true)

  await next.server.end()
  expect((await agyStore.readState(s.dir, CONV_B)).presence.isTurnRunning).toBe(false)
})

test('a newer build answers at once when it cannot read again what the process runs', async () => {
  const s = await makeDesktopServer(folders)
  const next = await reloaded(s, { activation: { isHost: false, why: 'ps failed', isUndecided: true } })
  s.server.stop()

  const answered = await next.tool(
    'record',
    { kind: 'question', ask: 'Ship it?', context: 'Ready.', options: ['Yes', 'No'] },
    { [ROOT_META]: CONV_A, [CONV_META]: CONV_A },
  )
  expect(answered?.result).toBeDefined()
  expect(answered?.result).not.toHaveProperty('isError')
  expect((await viewOf(next)).needsYou.questions).toHaveLength(1)
  await next.server.end()
})

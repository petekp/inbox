import { afterEach, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'

import { handleHook } from '../src/hook'
import { agyStore } from '../src/state'
import { CONV_A, CONV_META, DESKTOP, makeDesktopServer, NOW, ROOT_META } from './desktop-world'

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

const reloaded = (s: World, notify?: (message: Record<string, unknown>) => void) =>
  makeDesktopServer(folders, { dir: s.dir, clock0: s.clock(), startedAt: NOW, isReload: true, notify })

test('a newer build waits until a pressed answer reached the agent, then sends nothing again', async () => {
  const { s, id } = await withQuestion()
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

  await handleHook(
    JSON.stringify({
      hookEventName: 'PreInvocation',
      conversationId: CONV_A,
      rootConversationId: CONV_A,
      invocationNum: 0,
      initialNumSteps: 1,
      lastUserInput: sent.text,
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
  await s.hear(CONV_A)
  await viewOf(s)
  expect(s.server.isIdle()).toBe(true)

  const heard: unknown[] = []
  const next = await reloaded(s, m => heard.push(m.method))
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

import { afterEach, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { TAB_ADDRESS, TAB_MIME } from '../../core/view/mcp-tab'
import { handleHook } from '../src/hook'
import type { HookDeps } from '../src/hook'
import { makeServer } from '../src/server'
import { agyStore } from '../src/state'

const NOW = 1_800_000_000_000
const CONV_A = 'conv-a'
const CONV_B = 'conv-b'
const DESKTOP = { isHost: true as const, mode: 'desktop' as const, process: '93562-start', agyPath: null }
const CONV_META = 'antigravity.google/conversation_id'
const ROOT_META = 'antigravity.google/root_conversation_id'

const folders: string[] = []
afterEach(async () => {
  for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function makeDesktopServer(tabHtml = '<html><head></head><body>ok</body></html>') {
  const dir = await mkdtemp(join(tmpdir(), 'agy-desktop-srv-'))
  folders.push(dir)
  let clock = NOW
  const timers: { at: number; fn: () => void }[] = []
  let onHeard: ((id: string) => void) | null = null
  const server = makeServer({
    dir,
    now: () => clock,
    run: async () => ({ code: 1, stdout: '', stderr: '' }),
    home: dir,
    comparePage: join(dir, 'compare-page.html'),
    after: (ms, fn) => {
      const entry = { at: clock + ms, fn }
      timers.push(entry)
      return () => {
        const i = timers.indexOf(entry)
        if (i !== -1) timers.splice(i, 1)
      }
    },
    version: '0.10.1',
    agyPid: 93562,
    activation: async () => DESKTOP,
    hcs: ['hc'],
    every: () => () => undefined,
    followDesktopSaves: heard => {
      onHeard = heard
      return () => {
        onHeard = null
      }
    },
    tabHtml,
    build: 'abc123def456',
    log: () => undefined,
  })
  await server.ready

  const call = (method: string, params?: Record<string, unknown>, id = 1) =>
    server({ jsonrpc: '2.0', id, method, params })
  const tool = (name: string, args: Record<string, unknown>, meta: Record<string, unknown>) =>
    call('tools/call', { name, arguments: args, _meta: meta })

  return {
    dir,
    server,
    call,
    tool,
    advance: (ms: number) => {
      clock += ms
    },
    fireDue: async () => {
      const due = timers.filter(t => t.at <= clock)
      for (const t of due) {
        const i = timers.indexOf(t)
        if (i !== -1) timers.splice(i, 1)
        t.fn()
      }
      await new Promise(r => setTimeout(r, 20))
    },
    hear: async (id: string) => {
      onHeard?.(id)
      await new Promise(r => setTimeout(r, 30))
    },
    clock: () => clock,
  }
}

test('desktop server advertises resources, aux_pane entrypoint with hideFloatingComposer, and serves stamped HTML', async () => {
  const s = await makeDesktopServer()
  const init = (await s.call('initialize', { protocolVersion: '2025-11-25' }))!.result as {
    capabilities: Record<string, unknown>
    serverInfo: { icons?: { src: string; mimeType: string; sizes: string[] }[] }
  }
  expect(init.capabilities).toEqual({ tools: { listChanged: true }, resources: { listChanged: true } })
  expect(init.serverInfo.icons?.[0]?.mimeType).toBe('image/svg+xml')

  const tools = (
    (await s.call('tools/list'))!.result as {
      tools: { name: string; _meta?: Record<string, unknown>; icons?: { src: string; mimeType: string }[] }[]
    }
  ).tools
  const view = tools.find(t => t.name === 'inbox_view')
  expect(view?.icons?.[0]?.mimeType).toBe('image/svg+xml')
  expect(view?._meta).toEqual({
    ui: { resourceUri: TAB_ADDRESS, visibility: ['app'] },
    'com.google.antigravity/ui': {
      entrypoints: [{ type: 'aux_pane', title: 'Inbox', hideFloatingComposer: true }],
    },
  })
  expect(tools.some(t => t.name === 'inbox_press')).toBe(true)
  expect(tools.some(t => t.name === 'inbox_delivery')).toBe(true)
  expect(tools.some(t => t.name === 'record')).toBe(true)

  const resources = (
    (await s.call('resources/list'))!.result as { resources: { uri: string; name: string; mimeType: string }[] }
  ).resources
  expect(resources).toEqual([{ uri: TAB_ADDRESS, name: 'Inbox', mimeType: TAB_MIME }])

  const read = (
    (await s.call('resources/read', { uri: TAB_ADDRESS }))!.result as {
      contents: { uri: string; mimeType: string; text: string; _meta?: unknown }[]
    }
  ).contents[0]!
  expect(read.uri).toBe(TAB_ADDRESS)
  expect(read.mimeType).toBe(TAB_MIME)
  expect(read._meta).toEqual({ ui: { prefersBorder: false } })
  expect(read.text).toMatch(/window\.__inboxPage = "ui:\/\/inbox\/tab-[a-f0-9]{12}"/)

  await s.server.end()
})

test('blank chat returns empty view, and record + inbox_view + inbox_press + inbox_delivery round-trip cleanly', async () => {
  const s = await makeDesktopServer()

  const blank = (
    (await s.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: '' }))!.result as {
      structuredContent: { thread: string; heard: string; pendingMessages: unknown[] }
    }
  ).structuredContent
  expect(blank.thread).toBe('')
  expect(blank.heard).toBe('none')
  expect(blank.pendingMessages).toEqual([])

  await s.tool(
    'record',
    { kind: 'question', ask: 'Use dark theme?', context: 'Matches host.', options: ['Yes', 'No'] },
    { [ROOT_META]: CONV_A, [CONV_META]: CONV_A },
  )

  const viewed = (
    (await s.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))!.result as {
      structuredContent: { thread: string; needsYou: { questions: { id: string; title: string }[] } }
    }
  ).structuredContent
  expect(viewed.thread).toBe(CONV_A)
  const q = viewed.needsYou.questions[0]!
  expect(q.title).toBe('Use dark theme?')

  // Explain sends immediately via pendingMessages without deadlocking.
  const discussed = (
    (await s.tool(
      'inbox_press',
      { press: { action: 'explain', id: q.id }, thread: CONV_A, tab: 'needsYou' },
      { [CONV_META]: CONV_A },
    ))!.result as {
      structuredContent: { error: string | null; pendingMessages: { deliveryId: string; text: string }[] }
    }
  ).structuredContent
  expect(discussed.error).toBeNull()
  expect(discussed.pendingMessages.length).toBeGreaterThanOrEqual(1)
  const first = discussed.pendingMessages[0]!

  const delivered = (
    (await s.tool(
      'inbox_delivery',
      { deliveryId: first.deliveryId, outcome: { state: 'accepted', queuedId: null }, tab: 'needsYou' },
      { [CONV_META]: CONV_A },
    ))!.result as {
      structuredContent: { error: string | null }
    }
  ).structuredContent
  expect(delivered.error).toBeNull()

  // Answer is held for Undo, so no immediate send yet.
  const pressed = (
    (await s.tool(
      'inbox_press',
      { press: { action: 'answer', id: q.id, option: 'Yes' }, thread: CONV_A, tab: 'needsYou' },
      { [CONV_META]: CONV_A },
    ))!.result as {
      structuredContent: { error: string | null; pendingMessages: unknown[] }
    }
  ).structuredContent
  expect(pressed.error).toBeNull()
  expect(pressed.pendingMessages).toEqual([])

  // Advancing past the settle window and polling releases the held answer via pendingMessages.
  s.advance(15_000)
  const released = (
    (await s.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))!.result as {
      structuredContent: { pendingMessages: { deliveryId: string; text: string }[] }
    }
  ).structuredContent
  expect(released.pendingMessages.length).toBe(1)
  // Rejecting delivery marks the row Not sent and reopens the question.
  const rejected = (
    (await s.tool(
      'inbox_delivery',
      {
        deliveryId: released.pendingMessages[0]!.deliveryId,
        outcome: { state: 'rejected', reason: 'chat closed' },
        tab: 'needsYou',
      },
      { [CONV_META]: CONV_A },
    ))!.result as {
      structuredContent: {
        error: string | null
        view: { needsYou: { questions: { id: string; state: { is: string } }[] } }
      }
    }
  ).structuredContent
  expect(rejected.error).toBe('Not sent: chat closed')
  expect(rejected.view.needsYou.questions.find(item => item.id === q.id)?.state.is).toBe('open')

  // Demo mode works even on a blank conversation.
  const demo = (
    (await s.tool('inbox_view', { demo: true, tab: 'needsYou' }, { [CONV_META]: '' }))!.result as {
      structuredContent: { heard: string; needsYou: { count: number } }
    }
  ).structuredContent
  expect(demo.heard).toBe('heard')
  expect(demo.needsYou.count).toBeGreaterThan(0)

  // Malformed press and invalid delivery report are rejected before touching state.
  const badPress = (await s.tool(
    'inbox_press',
    { press: { action: 'bogus', id: q.id }, thread: CONV_A },
    { [CONV_META]: CONV_A },
  ))!.result as { isError?: boolean }
  expect(badPress.isError).toBe(true)

  const staleCollapse = (
    (await s.tool(
      'inbox_press',
      { press: { action: 'collapse', id: q.id, isCollapsed: true }, thread: CONV_B },
      { [CONV_META]: CONV_A },
    ))!.result as { structuredContent: { note: string | null } }
  ).structuredContent
  expect(staleCollapse.note).toBe('stale')

  const blankCollapse = (
    (await s.tool(
      'inbox_press',
      { press: { action: 'collapse', id: q.id, isCollapsed: true }, thread: '' },
      { [CONV_META]: '' },
    ))!.result as { structuredContent: { error: string | null } }
  ).structuredContent
  expect(blankCollapse.error).toBe('Send a message first to start this conversation.')

  const conflictingMeta = (await s.tool(
    'inbox_view',
    { tab: 'needsYou' },
    { [CONV_META]: '', 'antigravity.google/root_conversation_id': CONV_A },
  ))!.result as { isError?: boolean }
  expect(conflictingMeta.isError).toBe(true)

  const badDelivery = (await s.tool(
    'inbox_delivery',
    { deliveryId: 'x', outcome: { state: 'maybe' } },
    { [CONV_META]: CONV_A },
  ))!.result as { isError?: boolean }
  expect(badDelivery.isError).toBe(true)

  const recordText = (
    (await s.tool(
      'record',
      { kind: 'finding', note: 'desktop surface check' },
      { [ROOT_META]: CONV_A, [CONV_META]: CONV_A },
    ))!.result as { content: { text: string }[] }
  ).content[0]!.text
  expect(recordText).not.toContain('Herdr')

  await s.server.end()
})

test('concurrent desktop conversations under one language_server PID keep independent trackers and never end each other', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agy-desktop-hooks-'))
  folders.push(dir)
  const deps: HookDeps = {
    dir,
    now: () => NOW,
    run: async () => ({ code: 1, stdout: '', stderr: '' }),
    activation: async () => DESKTOP,
    startUpdate: () => undefined,
    log: () => undefined,
  }
  const fire = (id: string, payload: Record<string, unknown>) =>
    handleHook(
      JSON.stringify({ conversationId: id, rootConversationId: id, lastUserInput: '', cwd: dir, ...payload }),
      deps,
    )

  await fire(CONV_A, { hookEventName: 'SessionStart' })
  await fire(CONV_A, { hookEventName: 'PreInvocation', invocationNum: 0, initialNumSteps: 1, lastUserInput: 'hi A' })
  await fire(CONV_B, { hookEventName: 'SessionStart' })
  await fire(CONV_B, { hookEventName: 'PreInvocation', invocationNum: 0, initialNumSteps: 1, lastUserInput: 'hi B' })

  const stateA = await agyStore.readState(dir, CONV_A)
  const stateB = await agyStore.readState(dir, CONV_B)
  expect(stateA.endedAt).toBeNull()
  expect(stateB.endedAt).toBeNull()
  expect(stateA.presence.isTurnRunning).toBe(true)
  expect(stateB.presence.isTurnRunning).toBe(true)

  const openReply = await fire(CONV_A, {
    hookEventName: 'PreInvocation',
    invocationNum: 0,
    initialNumSteps: 2,
    lastUserInput: '/inbox:open',
  })
  expect(openReply).toMatchObject({
    terminationBehavior: 'terminate',
    injectSteps: [{ errorMessage: { userMessage: 'Open Inbox from the side pane + menu in Antigravity.' } }],
  })
})

test('an answer whose pane closes is refused within seconds and never sent on a later reopen', async () => {
  const s = await makeDesktopServer()
  await s.tool(
    'record',
    { kind: 'question', ask: 'Ship it?', context: 'Ready.', options: ['Yes', 'No'] },
    { [ROOT_META]: CONV_A, [CONV_META]: CONV_A },
  )
  const initial = (await s.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))?.result as {
    structuredContent: { needsYou: { questions: { id: string }[] } }
  }
  const qid = initial.structuredContent.needsYou.questions[0]?.id ?? ''
  await s.tool(
    'inbox_press',
    { press: { action: 'answer', id: qid, option: 'Yes' }, thread: CONV_A },
    { [CONV_META]: CONV_A },
  )

  for (let i = 0; i < 16; i++) {
    s.advance(1_000)
    await s.fireDue()
  }
  const afterClose = await agyStore.readState(s.dir, CONV_A)
  expect(afterClose.lastActions[qid]?.delivery?.state).toBe('failed')
  expect(afterClose.sent).toEqual([])
  expect(afterClose.ledger.items.some(item => item.id === qid)).toBe(true)

  s.advance(3_600_000)
  const reopened = (await s.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))?.result as {
    structuredContent: { pendingMessages: unknown[] }
  }
  expect(reopened.structuredContent.pendingMessages).toEqual([])
  await s.server.end()
})

test('a desktop save never waits for delivery when wake releases a Done notice while the pane is closed', async () => {
  const s = await makeDesktopServer()
  const hookDeps: HookDeps = {
    dir: s.dir,
    now: s.clock,
    run: async () => ({ code: 1, stdout: '', stderr: '' }),
    activation: async () => DESKTOP,
    startUpdate: () => undefined,
    log: () => undefined,
  }
  const fire = async (payload: Record<string, unknown>) => {
    await handleHook(
      JSON.stringify({ conversationId: CONV_A, rootConversationId: CONV_A, lastUserInput: '', cwd: s.dir, ...payload }),
      hookDeps,
    )
    await s.hear(CONV_A)
  }

  await fire({ hookEventName: 'SessionStart' })
  await fire({ hookEventName: 'PreInvocation', invocationNum: 0, initialNumSteps: 1, lastUserInput: 'hi' })
  await s.tool(
    'record',
    { kind: 'task', ask: 'Run migration', steps: ['run it'] },
    { [ROOT_META]: CONV_A, [CONV_META]: CONV_A },
  )
  const view = (await s.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))?.result as {
    structuredContent: { needsYou: { tasks: { id: string }[] } }
  }
  const tid = view.structuredContent.needsYou.tasks[0]?.id ?? ''
  await s.tool('inbox_press', { press: { action: 'done', id: tid }, thread: CONV_A }, { [CONV_META]: CONV_A })

  for (let i = 0; i < 12; i++) {
    s.advance(1_000)
    await s.fireDue()
  }
  await fire({ hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', error: '', fullyIdle: true })

  for (let i = 0; i < 5; i++) {
    s.advance(1_000)
    await s.fireDue()
  }
  await fire({ hookEventName: 'PreInvocation', invocationNum: 0, initialNumSteps: 3, lastUserInput: 'next' })
  await fire({ hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', error: '', fullyIdle: true })

  const saved = await agyStore.readState(s.dir, CONV_A)
  expect(saved.lastActions[tid]?.delivery?.state).toBe('failed')
  expect(saved.sent).toEqual([])

  const reopened = (await s.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))?.result as {
    structuredContent: { pendingMessages: unknown[] }
  }
  expect(reopened.structuredContent.pendingMessages).toEqual([])
  await s.server.end()
})

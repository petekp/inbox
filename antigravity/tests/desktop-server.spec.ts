import { afterEach, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { TAB_ADDRESS, TAB_MIME } from '../../core/view/mcp-tab'
import { handleHook } from '../src/hook'
import type { HookDeps } from '../src/hook'
import { agyStore } from '../src/state'
import { CONV_A, CONV_B, CONV_META, DESKTOP, makeDesktopServer, NOW, ROOT_META } from './desktop-world'

const folders: string[] = []
afterEach(async () => {
  for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true })
})

test('desktop server advertises resources, aux_pane entrypoint with hideFloatingComposer, and serves stamped HTML', async () => {
  const s = await makeDesktopServer(folders)
  const init = (await s.call('initialize', { protocolVersion: '2025-11-25' }))?.result as {
    capabilities: Record<string, unknown>
    serverInfo: { icons?: { src: string; mimeType: string; sizes: string[] }[] }
  }
  expect(init.capabilities).toEqual({ tools: { listChanged: true }, resources: { listChanged: true } })
  expect(init.serverInfo.icons?.[0]?.mimeType).toBe('image/svg+xml')

  const tools = (
    (await s.call('tools/list'))?.result as {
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
    (await s.call('resources/list'))?.result as { resources: { uri: string; name: string; mimeType: string }[] }
  ).resources
  expect(resources).toEqual([{ uri: TAB_ADDRESS, name: 'Inbox', mimeType: TAB_MIME }])

  const read = (
    (await s.call('resources/read', { uri: TAB_ADDRESS }))?.result as {
      contents: { uri: string; mimeType: string; text: string; _meta?: unknown }[]
    }
  ).contents[0]
  expect(read).toBeDefined()
  expect(read?.uri).toBe(TAB_ADDRESS)
  expect(read?.mimeType).toBe(TAB_MIME)
  expect(read?._meta).toEqual({ ui: { prefersBorder: false } })
  expect(read?.text).toMatch(/window\.__inboxPage = "ui:\/\/inbox\/tab-[a-f0-9]{12}"/)

  await s.server.end()
})

test('blank chat returns empty view, and record + inbox_view + inbox_press + inbox_delivery round-trip cleanly', async () => {
  const s = await makeDesktopServer(folders)

  const blank = (
    (await s.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: '' }))?.result as {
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
    (await s.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))?.result as {
      structuredContent: { thread: string; needsYou: { questions: { id: string; title: string }[] } }
    }
  ).structuredContent
  expect(viewed.thread).toBe(CONV_A)
  const q = viewed.needsYou.questions[0]
  expect(q).toBeDefined()
  const qid = q?.id ?? ''
  expect(q?.title).toBe('Use dark theme?')

  const discussed = (
    (
      await s.tool(
        'inbox_press',
        { press: { action: 'explain', id: qid }, thread: CONV_A, tab: 'needsYou' },
        { [CONV_META]: CONV_A },
      )
    )?.result as {
      structuredContent: { error: string | null; pendingMessages: { deliveryId: string; text: string }[] }
    }
  ).structuredContent
  expect(discussed.error).toBeNull()
  expect(discussed.pendingMessages.length).toBeGreaterThanOrEqual(1)
  const firstId = discussed.pendingMessages[0]?.deliveryId ?? ''
  expect(firstId).not.toBe('')

  const delivered = (
    (
      await s.tool(
        'inbox_delivery',
        { deliveryId: firstId, outcome: { state: 'accepted', queuedId: null }, tab: 'needsYou' },
        { [CONV_META]: CONV_A },
      )
    )?.result as {
      structuredContent: { error: string | null }
    }
  ).structuredContent
  expect(delivered.error).toBeNull()

  const pressed = (
    (
      await s.tool(
        'inbox_press',
        { press: { action: 'answer', id: qid, option: 'Yes' }, thread: CONV_A, tab: 'needsYou' },
        { [CONV_META]: CONV_A },
      )
    )?.result as {
      structuredContent: { error: string | null; pendingMessages: unknown[] }
    }
  ).structuredContent
  expect(pressed.error).toBeNull()
  expect(pressed.pendingMessages).toEqual([])

  s.advance(15_000)
  const released = (
    (await s.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))?.result as {
      structuredContent: { pendingMessages: { deliveryId: string; text: string }[] }
    }
  ).structuredContent
  expect(released.pendingMessages.length).toBe(1)
  const releasedId = released.pendingMessages[0]?.deliveryId ?? ''
  const rejected = (
    (
      await s.tool(
        'inbox_delivery',
        {
          deliveryId: releasedId,
          outcome: { state: 'rejected', reason: 'chat closed' },
          tab: 'needsYou',
        },
        { [CONV_META]: CONV_A },
      )
    )?.result as {
      structuredContent: {
        error: string | null
        view: { needsYou: { questions: { id: string; state: { is: string } }[] } }
      }
    }
  ).structuredContent
  expect(rejected.error).toBe('Not sent: chat closed')
  expect(rejected.view.needsYou.questions.find(item => item.id === qid)?.state.is).toBe('open')

  const demo = (
    (await s.tool('inbox_view', { demo: true, tab: 'needsYou' }, { [CONV_META]: '' }))?.result as {
      structuredContent: { heard: string; needsYou: { count: number } }
    }
  ).structuredContent
  expect(demo.heard).toBe('heard')
  expect(demo.needsYou.count).toBeGreaterThan(0)

  const badPress = (
    await s.tool('inbox_press', { press: { action: 'bogus', id: qid }, thread: CONV_A }, { [CONV_META]: CONV_A })
  )?.result as { isError?: boolean }
  expect(badPress.isError).toBe(true)

  const staleCollapse = (
    (
      await s.tool(
        'inbox_press',
        { press: { action: 'collapse', id: qid, isCollapsed: true }, thread: CONV_B },
        { [CONV_META]: CONV_A },
      )
    )?.result as { structuredContent: { note: string | null } }
  ).structuredContent
  expect(staleCollapse.note).toBe('stale')

  const blankCollapse = (
    (
      await s.tool(
        'inbox_press',
        { press: { action: 'collapse', id: qid, isCollapsed: true }, thread: '' },
        { [CONV_META]: '' },
      )
    )?.result as { structuredContent: { error: string | null } }
  ).structuredContent
  expect(blankCollapse.error).toBe('Send a message first to start this conversation.')

  const conflictingMeta = (
    await s.tool(
      'inbox_view',
      { tab: 'needsYou' },
      { [CONV_META]: '', 'antigravity.google/root_conversation_id': CONV_A },
    )
  )?.result as { isError?: boolean }
  expect(conflictingMeta.isError).toBe(true)

  const badDelivery = (
    await s.tool('inbox_delivery', { deliveryId: 'x', outcome: { state: 'maybe' } }, { [CONV_META]: CONV_A })
  )?.result as { isError?: boolean }
  expect(badDelivery.isError).toBe(true)

  const recordText = (
    (
      await s.tool(
        'record',
        { kind: 'finding', note: 'desktop surface check' },
        { [ROOT_META]: CONV_A, [CONV_META]: CONV_A },
      )
    )?.result as { content: { text: string }[] }
  ).content[0]?.text
  expect(recordText).toBeDefined()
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
})

test('/inbox in the app runs a turn that holds back presses, and records none of it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agy-desktop-inbox-'))
  folders.push(dir)
  const updates: string[] = []
  const deps: HookDeps = {
    dir,
    now: () => NOW,
    run: async () => ({ code: 1, stdout: '', stderr: '' }),
    activation: async () => DESKTOP,
    startUpdate: id => void updates.push(id),
    log: () => undefined,
  }
  const transcriptPath = join(dir, 'transcript.jsonl')
  const answered = {
    step_index: 3,
    source: 'MODEL',
    type: 'PLANNER_RESPONSE',
    status: 'DONE',
    content: 'Inbox is open.',
  }
  await writeFile(transcriptPath, `${JSON.stringify(answered)}\n`)
  const hook = (payload: object) =>
    handleHook(
      JSON.stringify({ conversationId: CONV_A, rootConversationId: CONV_A, cwd: dir, transcriptPath, ...payload }),
      deps,
    )
  const lastUserInput = '/inbox '

  const answer = await hook({ hookEventName: 'PreInvocation', invocationNum: 0, initialNumSteps: 1, lastUserInput })
  expect(answer).not.toHaveProperty('terminationBehavior')
  expect((await agyStore.readState(dir, CONV_A)).presence.isTurnRunning).toBe(true)

  const toolCall = { name: 'call_mcp_tool', args: { ToolName: 'open_inbox' } }
  await hook({ hookEventName: 'PostToolUse', toolCall, result: 'Opened.', error: '', stepIdx: 2, lastUserInput })
  await hook({ hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', error: '', fullyIdle: true, lastUserInput })
  const s = await agyStore.readState(dir, CONV_A)
  expect(s.presence.isTurnRunning).toBe(false)
  expect(s.presence.lastTypedMessageAt ?? null).toBeNull()
  expect(s.turn.activity).toEqual([])
  expect(s.pending).toEqual([])
  expect(s.ledger.turn).toBe(0)
  expect(updates).toEqual([])
})

test('desktop server refuses all four pane-only tools when the call carries root_conversation_id', async () => {
  const s = await makeDesktopServer(folders)
  await s.tool(
    'record',
    { kind: 'question', ask: 'Ship it?', context: 'Ready.', options: ['Yes', 'No'] },
    { [ROOT_META]: CONV_A, [CONV_META]: CONV_A },
  )
  const view = (await s.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))?.result as {
    structuredContent: { needsYou: { questions: { id: string }[] } }
  }
  const qid = view.structuredContent.needsYou.questions[0]?.id ?? ''
  const modelMeta = { [ROOT_META]: CONV_A, [CONV_META]: CONV_A }

  const rTab = (await s.tool('inbox_tab_page', {}, modelMeta))?.result as { isError?: boolean }
  const rView = (await s.tool('inbox_view', { tab: 'needsYou' }, modelMeta))?.result as { isError?: boolean }
  const rPress = (
    await s.tool('inbox_press', { press: { action: 'answer', id: qid, option: 'Yes' }, thread: CONV_A }, modelMeta)
  )?.result as { isError?: boolean }
  const rDelivery = (await s.tool('inbox_delivery', { deliveryId: 'd1', outcome: { state: 'accepted' } }, modelMeta))
    ?.result as { isError?: boolean }

  expect(rTab.isError).toBe(true)
  expect(rView.isError).toBe(true)
  expect(rPress.isError).toBe(true)
  expect(rDelivery.isError).toBe(true)

  const after = await agyStore.readState(s.dir, CONV_A)
  expect(after.ledger.items.some(i => i.id === qid)).toBe(true)
  expect(after.lastActions[qid]).toBeUndefined()
  await s.server.end()
})

test('desktop server returns a clear structured error for an over-limit reply instead of an MCP error', async () => {
  const s = await makeDesktopServer(folders)
  await s.tool(
    'record',
    { kind: 'question', ask: 'Notes?', context: 'Any details.', options: ['None'] },
    { [ROOT_META]: CONV_A, [CONV_META]: CONV_A },
  )
  const view = (await s.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))?.result as {
    structuredContent: { needsYou: { questions: { id: string }[] } }
  }
  const qid = view.structuredContent.needsYou.questions[0]?.id ?? ''
  const over = (
    await s.tool(
      'inbox_press',
      { press: { action: 'type', id: qid, text: 'x'.repeat(8_001) }, thread: CONV_A },
      { [CONV_META]: CONV_A },
    )
  )?.result as { isError?: boolean; structuredContent: { error: string | null; pendingMessages?: unknown[] } }
  expect(over.isError).toBeUndefined()
  expect(over.structuredContent.error).toContain('too long')
  expect(over.structuredContent.pendingMessages).toEqual([])
  await s.server.end()
})

test('a stale tab and an unknown delivery report leave the queued message for the current tab', async () => {
  const s = await makeDesktopServer(folders)
  const meta = { [CONV_META]: CONV_A }
  try {
    await s.tool(
      'record',
      { kind: 'question', ask: 'Deploy?', context: 'Ready.', options: ['Yes', 'No'] },
      { ...meta, [ROOT_META]: CONV_A },
    )
    await s.tool('inbox_view', { tab: 'needsYou' }, meta)
    const state = await agyStore.updateState(s.dir, CONV_A, x => ({
      ...x,
      presence: { ...x.presence, isTurnRunning: true },
    }))
    const id = state.ledger.items[0]?.id
    if (!id) throw new Error('Expected an open question')
    await s.tool('inbox_press', { press: { action: 'explain', id }, thread: CONV_A }, meta)
    await agyStore.updateState(s.dir, CONV_A, x => ({ ...x, presence: { ...x.presence, isTurnRunning: false } }))
    const pending = async (name: string, args: Record<string, unknown>) => {
      const reply = (await s.tool(name, args, meta))?.result as { structuredContent: { pendingMessages: unknown[] } }
      return reply.structuredContent.pendingMessages
    }
    expect(
      await pending('inbox_press', { press: { action: 'collapse', id, isCollapsed: true }, thread: CONV_B }),
    ).toEqual([])
    expect(await pending('inbox_press', { press: { action: 'explain', id }, thread: CONV_B })).toEqual([])
    expect(await pending('inbox_delivery', { deliveryId: 'unknown', outcome: { state: 'accepted' } })).toEqual([])
    expect(await pending('inbox_view', { tab: 'needsYou' })).toHaveLength(1)
    expect(await pending('inbox_view', { tab: 'needsYou' })).toEqual([])
  } finally {
    await s.server.end()
  }
})

test('the first pane view after restart holds a closed question with a draft without submitting it', async () => {
  const s = await makeDesktopServer(folders)
  const pane = { [CONV_META]: CONV_A }
  const model = { ...pane, [ROOT_META]: CONV_A }
  await s.tool('record', { kind: 'question', ask: 'Ship it?', options: ['Yes', 'No'] }, model)
  const draft = { text: 'Keep\nthis edit', since: NOW }
  const write = { thread: CONV_A, edit: { row: 'i1', before: null, after: draft } }
  await s.tool('inbox_save_draft', write, pane)
  const clear = { thread: CONV_A, edit: { row: 'i1', before: draft, after: null } }
  await s.tool('inbox_save_draft', clear, model)
  await s.tool('inbox_save_draft', clear, { [CONV_META]: CONV_B })
  await s.tool('inbox_save_draft', { ...clear, demo: true }, pane)
  s.advance(200)
  await s.tool('close', { id: 'i1', reason: 'Already shipped' }, model)
  await s.server.end()

  const reopened = await makeDesktopServer(folders, { dir: s.dir, clock0: NOW + 90_000, process: '93111-new' })
  const result = (await reopened.tool('inbox_view', { tab: 'needsYou', draftsFor: '' }, pane))?.result as {
    structuredContent: {
      replyDrafts?: unknown
      pendingMessages: unknown[]
      source: { session: { heldRows: string[] } }
    }
  }
  expect(result.structuredContent.replyDrafts).toEqual({ i1: draft })
  expect(result.structuredContent.source.session.heldRows).toContain('i1')
  expect(result.structuredContent.pendingMessages).toEqual([])
  expect(JSON.stringify(result.structuredContent.source.session)).not.toContain('this edit')
  expect(JSON.stringify(await reopened.tool('inbox_view', { draftsFor: '' }, model))).not.toContain('this edit')
  expect(JSON.stringify(await reopened.tool('inbox_view', { draftsFor: '' }, { [CONV_META]: CONV_B }))).not.toContain(
    'this edit',
  )
  await reopened.server.end()
})

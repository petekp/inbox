import { afterEach, expect, test } from 'bun:test'
import { readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { withLock } from '../../node-host/lock'
import { statePath } from '../../node-host/session-files'
import { handleHook } from '../src/hook'
import type { HookDeps } from '../src/hook'
import { agyStore } from '../src/state'
import { CONV_A, CONV_META, DESKTOP, makeDesktopServer, ROOT_META } from './desktop-world'

const folders: string[] = []
afterEach(async () => {
  for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true })
})

const sessionFiles = async (dir: string) =>
  (await readdir(join(dir, 'sessions'))).filter(name => name.endsWith('.json'))

test('a session the prune deletes stays deleted, also when the app quits', async () => {
  const s1 = await makeDesktopServer(folders)
  await s1.tool(
    'record',
    { kind: 'question', ask: 'Ship it?', context: 'Ready.', options: ['Yes', 'No'] },
    { [ROOT_META]: CONV_A, [CONV_META]: CONV_A },
  )
  await s1.hear(CONV_A)
  await s1.server.end()

  const s2 = await makeDesktopServer(folders, { dir: s1.dir, process: '99999-prune' })
  await rm(join(s1.dir, 'sessions', `${CONV_A}.json`))
  await s2.hear(CONV_A)
  expect(await sessionFiles(s1.dir)).toEqual([])

  await s2.tool('record', { kind: 'question', ask: 'Ship it?' }, { [ROOT_META]: CONV_A, [CONV_META]: CONV_A })
  await s2.tool('inbox_view', {}, { [CONV_META]: CONV_A })
  await s2.hear(CONV_A)
  await rm(join(s1.dir, 'sessions', `${CONV_A}.json`))
  await s2.server.end()
  expect(await sessionFiles(s1.dir)).toEqual([])
})

test('the desktop watcher cannot recreate a session removed while it waits for the state lock', async () => {
  const s = await makeDesktopServer(folders)
  const path = statePath(s.dir, CONV_A)
  await agyStore.updateState(s.dir, CONV_A, x => ({ ...x, root: '/repo' }))
  await withLock(path + '.lock', async () => {
    await s.hear(CONV_A)
    await rm(path)
  })
  await s.server.end()
  expect(await sessionFiles(s.dir)).toEqual([])
})

test('an answer whose pane closes is refused within seconds and never sent on a later reopen', async () => {
  const s = await makeDesktopServer(folders)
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
  const s = await makeDesktopServer(folders)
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

test('desktop recovers a turn left running by quit, crash, or lost Stop without ending a live turn', async () => {
  const s = await makeDesktopServer(folders)
  const transcriptPath = join(s.dir, 'transcript_full.jsonl')
  const writeSteps = async (rows: Record<string, unknown>[], atMs: number) => {
    await writeFile(transcriptPath, `${rows.map(r => JSON.stringify(r)).join('\n')}\n`)
    const sec = atMs / 1000
    await utimes(transcriptPath, sec, sec)
  }
  const hookFor = (processId: string): HookDeps => ({
    dir: s.dir,
    now: s.clock,
    run: async () => ({ code: 1, stdout: '', stderr: '' }),
    activation: async () => ({ isHost: true, mode: 'desktop', process: processId, agyPath: null }),
    startUpdate: () => undefined,
    log: () => undefined,
  })
  const fire = (processId: string, payload: Record<string, unknown>) =>
    handleHook(
      JSON.stringify({
        conversationId: CONV_A,
        rootConversationId: CONV_A,
        transcriptPath,
        lastUserInput: '',
        cwd: s.dir,
        ...payload,
      }),
      hookFor(processId),
    )

  await fire(DESKTOP.process, { hookEventName: 'SessionStart' })
  await writeSteps(
    [{ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', content: 'work' }],
    s.clock(),
  )
  await fire(DESKTOP.process, {
    hookEventName: 'PreInvocation',
    invocationNum: 0,
    initialNumSteps: 1,
    lastUserInput: 'work',
  })
  await s.tool(
    'record',
    { kind: 'question', ask: 'Deploy?', context: 'Ready.', options: ['Yes', 'No'] },
    { [ROOT_META]: CONV_A, [CONV_META]: CONV_A },
  )
  const v0 = (await s.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))?.result as {
    structuredContent: { needsYou: { questions: { id: string }[] } }
  }
  const qid = v0.structuredContent.needsYou.questions[0]?.id ?? ''
  await s.tool('inbox_press', { press: { action: 'explain', id: qid }, thread: CONV_A }, { [CONV_META]: CONV_A })

  for (let i = 0; i < 4; i++) {
    s.advance(5_000)
    const stillThinking = (await s.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))?.result as {
      structuredContent: { pendingMessages: unknown[] }
    }
    expect(stillThinking.structuredContent.pendingMessages).toEqual([])
  }
  expect((await agyStore.readState(s.dir, CONV_A)).presence.isTurnRunning).toBe(true)

  await writeSteps(
    [
      { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', content: 'work' },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        tool_calls: [{ name: 'run_command', args: { CommandLine: 'npm test' } }],
      },
    ],
    s.clock() - 20_000,
  )
  const runningTool = (await s.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))?.result as {
    structuredContent: { pendingMessages: unknown[] }
  }
  expect(runningTool.structuredContent.pendingMessages).toEqual([])
  expect((await agyStore.readState(s.dir, CONV_A)).presence.isTurnRunning).toBe(true)

  await writeSteps(
    [
      { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', content: 'work' },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'GENERIC',
        status: 'ERROR',
        error: 'permission check failed: rule denies rm',
        content: '',
      },
    ],
    s.clock() - 20_000,
  )
  const afterDeny = (await s.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))?.result as {
    structuredContent: { pendingMessages: unknown[] }
  }
  expect(afterDeny.structuredContent.pendingMessages).toEqual([])
  expect((await agyStore.readState(s.dir, CONV_A)).presence.isTurnRunning).toBe(true)

  await writeSteps(
    [
      { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', content: 'work' },
      { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', content: 'All set.' },
    ],
    s.clock() - 1_000,
  )
  const withinGrace = (await s.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))?.result as {
    structuredContent: { pendingMessages: unknown[] }
  }
  expect(withinGrace.structuredContent.pendingMessages).toEqual([])

  s.advance(5_000)
  const recovered = (await s.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))?.result as {
    structuredContent: { pendingMessages: { deliveryId: string }[] }
  }
  expect(recovered.structuredContent.pendingMessages.length).toBe(1)
  expect((await agyStore.readState(s.dir, CONV_A)).presence.isTurnRunning).toBe(false)

  await fire('99999-crashed', {
    hookEventName: 'PreInvocation',
    invocationNum: 0,
    initialNumSteps: 3,
    lastUserInput: 'crash',
  })
  expect((await agyStore.readState(s.dir, CONV_A)).presence.isTurnRunning).toBe(true)
  await s.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A })
  expect((await agyStore.readState(s.dir, CONV_A)).presence.isTurnRunning).toBe(false)

  await fire(DESKTOP.process, {
    hookEventName: 'PreInvocation',
    invocationNum: 0,
    initialNumSteps: 4,
    lastUserInput: 'quit',
  })
  expect((await agyStore.readState(s.dir, CONV_A)).presence.isTurnRunning).toBe(true)
  await s.server.end()
  expect((await agyStore.readState(s.dir, CONV_A)).presence.isTurnRunning).toBe(false)
})

test('the retiring desktop server leaves a replacement process’s live turn alone', async () => {
  const old = await makeDesktopServer(folders)
  await old.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A })
  await agyStore.updateState(old.dir, CONV_A, s => ({
    ...s,
    turnProcess: `${process.pid}-new`,
    presence: { ...s.presence, isTurnRunning: true, turnsStarted: 2, turnStartedAt: old.clock() },
  }))
  await old.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A })
  await old.server.end()
  const next = await agyStore.readState(old.dir, CONV_A)
  expect(next.presence.isTurnRunning).toBe(true)
  expect(next.turnProcess).toBe(`${process.pid}-new`)
})

test('a second desktop server can recover a missed Stop only from the current turn’s settled transcript', async () => {
  const s = await makeDesktopServer(folders)
  const transcriptPath = join(s.dir, 'other.jsonl')
  const reply = { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', content: 'All set.' }
  await writeFile(transcriptPath, JSON.stringify(reply) + '\n')
  const time = new Date(s.clock() - 10_000)
  await utimes(transcriptPath, time, time)
  await agyStore.updateState(s.dir, CONV_A, x => ({
    ...x,
    transcriptPath,
    turnStartStep: 1,
    turnProcess: `${process.pid}-other`,
    presence: { ...x.presence, isTurnRunning: true, turnsStarted: 2, turnStartedAt: s.clock() },
  }))
  const poll = async () => {
    await s.tool('inbox_view', {}, { [CONV_META]: CONV_A })
    return (await agyStore.readState(s.dir, CONV_A)).presence.isTurnRunning
  }
  expect(await poll()).toBe(true)
  const now = new Date(s.clock())
  await utimes(transcriptPath, now, now)
  s.advance(6000)
  expect(await poll()).toBe(false)
  await s.server.end()
})

test('a restarted desktop server marks a crashed process attempt unconfirmed instead of leaving it queued', async () => {
  const s1 = await makeDesktopServer(folders)
  const fire = (payload: Record<string, unknown>) =>
    handleHook(
      JSON.stringify({
        conversationId: CONV_A,
        rootConversationId: CONV_A,
        lastUserInput: '',
        cwd: s1.dir,
        ...payload,
      }),
      {
        dir: s1.dir,
        now: s1.clock,
        run: async () => ({ code: 1, stdout: '', stderr: '' }),
        activation: async () => DESKTOP,
        startUpdate: () => undefined,
        log: () => undefined,
      },
    )

  await fire({ hookEventName: 'SessionStart' })
  await fire({ hookEventName: 'PreInvocation', invocationNum: 0, initialNumSteps: 1, lastUserInput: 'hi' })
  await s1.tool(
    'record',
    { kind: 'question', ask: 'Ship it?', context: 'Ready.', options: ['Yes', 'No'] },
    { [ROOT_META]: CONV_A, [CONV_META]: CONV_A },
  )
  const v0 = (await s1.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))?.result as {
    structuredContent: { needsYou: { questions: { id: string }[] } }
  }
  const qid = v0.structuredContent.needsYou.questions[0]?.id ?? ''
  await s1.tool('inbox_press', { press: { action: 'explain', id: qid }, thread: CONV_A }, { [CONV_META]: CONV_A })

  const s2 = await makeDesktopServer(folders, { dir: s1.dir, clock0: s1.clock() + 60_000, process: '99999-restarted' })
  const v2 = (await s2.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))?.result as {
    structuredContent: {
      pendingMessages: unknown[]
      needsYou: { questions: { id: string; feedback?: { is: string } }[] }
    }
  }
  expect(v2.structuredContent.pendingMessages).toEqual([])
  expect(v2.structuredContent.needsYou.questions.find(q => q.id === qid)?.feedback?.is).toBe('unconfirmed')
  expect((await agyStore.readState(s1.dir, CONV_A)).lastActions[qid]?.delivery?.state).toBe('unconfirmed')
  await s2.server.end()
})

test('a restarted desktop server refuses a held answer from an earlier process after crash or clean quit', async () => {
  for (const isCleanQuit of [false, true]) {
    const s1 = await makeDesktopServer(folders)
    const fire = (payload: Record<string, unknown>) =>
      handleHook(
        JSON.stringify({
          conversationId: CONV_A,
          rootConversationId: CONV_A,
          lastUserInput: '',
          cwd: s1.dir,
          ...payload,
        }),
        {
          dir: s1.dir,
          now: s1.clock,
          run: async () => ({ code: 1, stdout: '', stderr: '' }),
          activation: async () => DESKTOP,
          startUpdate: () => undefined,
          log: () => undefined,
        },
      )

    await fire({ hookEventName: 'SessionStart' })
    await fire({ hookEventName: 'PreInvocation', invocationNum: 0, initialNumSteps: 1, lastUserInput: 'hi' })
    await s1.tool(
      'record',
      { kind: 'question', ask: 'Ship it?', context: 'Ready.', options: ['Yes', 'No'] },
      { [ROOT_META]: CONV_A, [CONV_META]: CONV_A },
    )
    const v0 = (await s1.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))?.result as {
      structuredContent: { needsYou: { questions: { id: string }[] } }
    }
    const qid = v0.structuredContent.needsYou.questions[0]?.id ?? ''
    await fire({ hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', error: '', fullyIdle: true })
    await s1.tool(
      'inbox_press',
      { press: { action: 'answer', id: qid, option: 'Yes' }, thread: CONV_A },
      { [CONV_META]: CONV_A },
    )
    if (isCleanQuit) await s1.server.end()

    const s2 = await makeDesktopServer(folders, {
      dir: s1.dir,
      clock0: s1.clock() + 86_400_000,
      process: '99999-next-day',
    })
    const v2 = (await s2.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))?.result as {
      structuredContent: {
        pendingMessages: unknown[]
        needsYou: { questions: { id: string; state: { is: string }; feedback?: { is: string; reason?: string } }[] }
      }
    }
    expect(v2.structuredContent.pendingMessages).toEqual([])
    const row = v2.structuredContent.needsYou.questions.find(q => q.id === qid)
    expect(row?.state.is).toBe('open')
    expect(row?.feedback?.is).toBe('notSent')
    expect(row?.feedback?.reason).toBe('The Inbox pane closed before this was sent.')
    const saved = await agyStore.readState(s1.dir, CONV_A)
    expect(saved.lastActions[qid]?.delivery?.state).toBe('failed')
    expect(saved.ledger.items.some(i => i.id === qid)).toBe(true)
    await s2.server.end()
  }
})

test('a hook save after a quick restart refuses an earlier process held answer before waking', async () => {
  const s1 = await makeDesktopServer(folders)
  const fire = (s: typeof s1, processId: string, payload: Record<string, unknown>) =>
    handleHook(
      JSON.stringify({ conversationId: CONV_A, rootConversationId: CONV_A, lastUserInput: '', cwd: s.dir, ...payload }),
      {
        dir: s.dir,
        now: s.clock,
        run: async () => ({ code: 1, stdout: '', stderr: '' }),
        activation: async () => ({ isHost: true, mode: 'desktop', process: processId, agyPath: null }),
        startUpdate: () => undefined,
        log: () => undefined,
      },
    )

  await fire(s1, DESKTOP.process, { hookEventName: 'SessionStart' })
  await fire(s1, DESKTOP.process, {
    hookEventName: 'PreInvocation',
    invocationNum: 0,
    initialNumSteps: 1,
    lastUserInput: 'hi',
  })
  await s1.tool(
    'record',
    { kind: 'question', ask: 'Ship it?', context: 'Ready.', options: ['Yes', 'No'] },
    { [ROOT_META]: CONV_A, [CONV_META]: CONV_A },
  )
  const v0 = (await s1.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))?.result as {
    structuredContent: { needsYou: { questions: { id: string }[] } }
  }
  const qid = v0.structuredContent.needsYou.questions[0]?.id ?? ''
  await fire(s1, DESKTOP.process, {
    hookEventName: 'Stop',
    terminationReason: 'NO_TOOL_CALL',
    error: '',
    fullyIdle: true,
  })
  await s1.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A })
  await s1.tool(
    'inbox_press',
    { press: { action: 'answer', id: qid, option: 'Yes' }, thread: CONV_A },
    { [CONV_META]: CONV_A },
  )
  await s1.server.end()

  const refused = Promise.withResolvers<void>()
  const s2 = await makeDesktopServer(folders, {
    dir: s1.dir,
    clock0: s1.clock() + 14_000,
    process: '99999-quick',
    onWrite: async s => {
      if (s.sessionId === CONV_A && s.lastActions[qid]?.delivery?.state === 'failed') refused.resolve()
    },
  })
  await fire(s2, '99999-quick', { hookEventName: 'SessionStart' })
  const read = () => agyStore.readState(s1.dir, CONV_A)
  expect((await read()).lastActions[qid]?.delivery?.state).toBe('held')
  await s2.hear(CONV_A, refused.promise)
  const saved = await read()
  expect(saved.lastActions[qid]?.delivery?.state).toBe('failed')
  expect(saved.ledger.items.some(i => i.id === qid)).toBe(true)

  const v2 = (await s2.tool('inbox_view', { tab: 'needsYou' }, { [CONV_META]: CONV_A }))?.result as {
    structuredContent: { pendingMessages: unknown[] }
  }
  expect(v2.structuredContent.pendingMessages).toEqual([])
  await s2.server.end()
})

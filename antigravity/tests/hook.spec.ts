import { expect, test, afterEach } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { handleHook } from '../src/hook'
import type { HookDeps } from '../src/hook'
import { agyStore } from '../src/state'
import type { AgyState } from '../src/state'

const NOW = 1_800_000_000_000
const ROOT = 'root-1'
const CHILD = 'child-1'
const folders: string[] = []

afterEach(async () => {
  for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true })
})

const planner = (step: number, content: string) =>
  JSON.stringify({ step_index: step, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', content })

async function harness() {
  const dir = await mkdtemp(join(tmpdir(), 'agy-hook-'))
  folders.push(dir)
  const order: string[] = []
  const published: AgyState[] = []
  const updates: string[] = []
  const deps: HookDeps = {
    dir,
    now: () => NOW,
    run: async () => ({ code: 1, stdout: '', stderr: '' }),
    activation: async () => ({
      isHost: true,
      mode: 'herdr',
      terminal: 't1',
      process: '4242-start',
      agyPath: '/opt/agy/bin/agy',
    }),
    startUpdate: id => void updates.push(id),
    onWrite: async s => {
      order.push('publish')
      published.push(s)
    },
    herdrTerminal: {
      start: async id => void order.push(`claim ${id}`),
      end: async () => undefined,
      isHeldElsewhere: async () => false,
    },
    log: () => undefined,
  }
  const hook = (payload: Record<string, unknown>) =>
    handleHook(
      JSON.stringify({ conversationId: ROOT, rootConversationId: ROOT, lastUserInput: '', cwd: null, ...payload }),
      deps,
    )

  return { dir, deps, hook, order, published, updates, read: (id = ROOT) => agyStore.readState(dir, id) }
}

test('a session start claims the terminal before publishing, publishes it unlabelled, and lets the panel open on its own again', async () => {
  const h = await harness()
  await agyStore.updateState(
    h.dir,
    ROOT,
    s => ({ ...s, herdrReport: { key: 'other', seq: 3 }, herdrPanelOpened: true }),
    () => NOW,
  )
  await h.hook({ hookEventName: 'SessionStart' })

  expect(h.order).toEqual([`claim ${ROOT}`, 'publish'])
  expect(h.published.at(-1)?.herdrReport).toBeUndefined()
  expect(h.published.at(-1)?.herdrPanelOpened).toBeUndefined()
  expect((await h.read()).agyPath).toBe('/opt/agy/bin/agy')
})

test("a quiet push counts the repository of the folder it ran in as the session's own", async () => {
  const h = await harness()
  h.deps.run = async (args, { cwd }) => {
    const isSite = args.join(' ') === 'git -C ../site remote -v' && cwd === '/work/app'
    return isSite
      ? { code: 0, stdout: 'origin\tgit@github.com:acme/site.git (push)\n', stderr: '' }
      : { code: 1, stdout: '', stderr: '' }
  }
  const args = { CommandLine: 'cd ../site && git push -q', Cwd: '/work/app' }
  await h.hook({
    hookEventName: 'PostToolUse',
    cwd: '/work',
    toolCall: { id: 'c1', name: 'run_command', args },
    result: '',
    error: '',
  })

  expect((await h.read()).ledger.workPaths).toEqual(['acme/site'])
})

test("a pressed message's prompt and its turn's start land in one save", async () => {
  const h = await harness()
  await h.hook({ hookEventName: 'SessionStart' })
  await agyStore.updateState(
    h.dir,
    ROOT,
    s => ({
      ...s,
      sent: [{ text: 'Ship it', press: null, at: NOW, row: 'q1', queuedId: null, pressedAt: NOW, deliveryId: 'd1' }],
    }),
    () => NOW,
  )
  const before = (await h.read()).writtenAt ?? 0
  await h.hook({ hookEventName: 'PreInvocation', invocationNum: 0, initialNumSteps: 1, lastUserInput: 'Ship it' })
  const after = await h.read()

  expect(after.sent).toEqual([])
  expect(after.presence.isTurnRunning).toBe(true)
  expect(after.writtenAt).toBe(before + 1)
})

test("a turn agy starts when its subagent finishes keeps the session's own replies apart", async () => {
  const h = await harness()
  const rootPath = join(h.dir, 'root.jsonl')
  const childPath = join(h.dir, 'child.jsonl')
  const typed = JSON.stringify({
    step_index: 0,
    source: 'USER_EXPLICIT',
    type: 'USER_INPUT',
    status: 'DONE',
    content: 'List it',
  })
  const stop = { hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', error: '' }
  const prompt = { hookEventName: 'PreInvocation', invocationNum: 0, lastUserInput: 'List it' }
  await writeFile(rootPath, `${typed}\n`)
  await writeFile(childPath, `${planner(0, 'Reported workspace contents to the parent agent.')}\n`)
  await h.hook({ hookEventName: 'SessionStart', transcriptPath: rootPath })
  await h.hook({ ...prompt, initialNumSteps: 1 })
  await writeFile(rootPath, `${typed}\n${planner(1, 'Waiting for the subagent.')}\n`)
  await h.hook({ ...stop, fullyIdle: false })
  expect((await h.read()).presence.isTurnRunning).toBe(false)
  await h.hook({ ...stop, conversationId: CHILD, transcriptPath: childPath, fullyIdle: true })
  await h.hook({ ...prompt, initialNumSteps: 2 })
  expect((await h.read()).presence.isTurnRunning).toBe(true)
  await writeFile(
    rootPath,
    `${typed}\n${planner(1, 'Waiting for the subagent.')}\n${planner(3, 'The workspace holds two files.')}\n`,
  )
  await h.hook({ ...stop, fullyIdle: true })

  expect((await h.read()).pending.map(p => p.ex.reply)).toEqual([
    'Waiting for the subagent.',
    'The workspace holds two files.',
  ])
})

test('/inbox publishes the session, opens the panel, and ends the turn before the model call', async () => {
  const h = await harness()
  const opened: string[] = []
  h.deps.openPanel = async () => {
    opened.push(h.order.join(', '))
    return { isShown: true, mayBeShown: true, text: 'Opened the inbox in Herdr, to the right of this terminal.' }
  }
  await h.hook({ hookEventName: 'SessionStart', lastUserInput: '/inbox' })
  const out = await h.hook({ hookEventName: 'PreInvocation', invocationNum: 0, lastUserInput: '/inbox' })
  expect(out).toEqual({
    terminationBehavior: 'terminate',
    injectSteps: [
      {
        systemMessage: {
          systemMessage: 'The person typed /inbox. Opened the inbox in Herdr, to the right of this terminal.',
        },
      },
    ],
  })
  expect(opened).toEqual([`claim ${ROOT}, publish, publish`])
  const s = await h.read()
  expect(s.herdrPanelOpened).toBe(true)
  expect(s.presence.isTurnRunning).toBe(false)
  expect(s.ledger.turn).toBe(0)
})

test("agy's own turn after /inbox and background work runs as a turn nobody typed", async () => {
  const h = await harness()
  let opens = 0
  h.deps.openPanel = async () => {
    opens += 1
    return { isShown: true, mayBeShown: true, text: 'Opened the inbox.' }
  }
  const path = join(h.dir, 'root.jsonl')
  const line = (step: number, type: string, content: string) =>
    JSON.stringify({ step_index: step, source: 'SYSTEM', type, status: 'DONE', content })
  const lines = [line(0, 'USER_INPUT', 'Build it')]
  const save = (...added: string[]) => writeFile(path, `${lines.concat(added).join('\n')}\n`)
  const start = (lastUserInput: string, initialNumSteps: number) =>
    h.hook({ hookEventName: 'PreInvocation', invocationNum: 0, transcriptPath: path, lastUserInput, initialNumSteps })
  await save()
  await start('Build it', 1)
  lines.push(planner(1, 'Building in the background.'))
  await save()
  await h.hook({ hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', error: '', fullyIdle: false })
  lines.push(line(2, 'USER_INPUT', '/inbox'))
  await save()
  expect(await start('/inbox', 3)).toMatchObject({ terminationBehavior: 'terminate' })
  lines.push(line(3, 'SYSTEM_MESSAGE', 'Opened the inbox.'))
  await save()
  await h.hook({ hookEventName: 'Stop', terminationReason: 'TERMINAL_CUSTOM_HOOK', error: '', fullyIdle: false })
  const typedAt = (await h.read()).presence.lastTypedMessageAt

  expect(await start('/inbox', 4)).not.toHaveProperty('terminationBehavior')
  expect(opens).toBe(1)
  const s = await h.read()
  expect(s.presence.isTurnRunning).toBe(true)
  expect(s.presence.lastTypedMessageAt).toBe(typedAt)
})

test('/inbox that cannot open the panel says why and leaves the open at the first question to come', async () => {
  const h = await harness()
  h.deps.openPanel = async () => ({
    isShown: false,
    mayBeShown: false,
    text: "Couldn't open the inbox: no herdr-app started.",
  })
  await h.hook({ hookEventName: 'SessionStart', lastUserInput: '/inbox' })
  const out = await h.hook({ hookEventName: 'PreInvocation', invocationNum: 0, lastUserInput: '/inbox' })
  expect(out).toEqual({
    terminationBehavior: 'terminate',
    injectSteps: [{ errorMessage: { userMessage: "Couldn't open the inbox: no herdr-app started." } }],
  })
  expect(h.published.at(-1)?.herdrPanelOpened).toBe(true)
  expect((await h.read()).herdrPanelOpened).not.toBe(true)
})

test('/inbox in an agy that does not run the host ends the turn and says why', async () => {
  const h = await harness()
  h.deps.activation = async () => ({ isHost: false, why: 'agy runs outside a Herdr terminal' })
  const payload = { hookEventName: 'PreInvocation', invocationNum: 0, lastUserInput: '/inbox' }
  expect(await h.hook(payload)).toEqual({
    terminationBehavior: 'terminate',
    injectSteps: [{ errorMessage: { userMessage: "Couldn't open the inbox: agy runs outside a Herdr terminal." } }],
  })
  expect(await h.hook({ ...payload, lastUserInput: 'hello' })).toEqual({})
})

test("outside the host, agy's own turn after /inbox and background work runs, and the next typed /inbox ends again", async () => {
  const h = await harness()
  h.deps.activation = async () => ({ isHost: false, why: 'agy runs outside a Herdr terminal' })
  const command = { hookEventName: 'PreInvocation', invocationNum: 0, lastUserInput: '/inbox' }
  const stop = {
    hookEventName: 'Stop',
    terminationReason: 'TERMINAL_CUSTOM_HOOK',
    error: '',
    lastUserInput: '/inbox',
  }
  expect(await h.hook(command)).toHaveProperty('terminationBehavior', 'terminate')
  await h.hook({ ...stop, fullyIdle: false })
  expect(await h.hook(command)).toEqual({})
  await h.hook({ ...stop, terminationReason: 'NO_TOOL_CALL', fullyIdle: true })
  expect(await h.hook(command)).toHaveProperty('terminationBehavior', 'terminate')
})

test("a delegate session's prompt reads where its questions and tasks go", async () => {
  const h = await harness()
  h.deps.delegate = async () => ({ parent: 't1' })
  await h.hook({ hookEventName: 'SessionStart' })
  const out = await h.hook({
    hookEventName: 'PreInvocation',
    invocationNum: 0,
    initialNumSteps: 1,
    lastUserInput: 'Fix it',
  })

  expect(JSON.stringify(out)).toContain(
    'This is a delegate session: record only findings, and send questions and tasks to the session in Herdr terminal t1, with `hc send t1`.',
  )
})

test('after each compaction checkpoint in the transcript, the next prompt carries the open items and their ids again, once', async () => {
  const h = await harness()
  const path = join(h.dir, 'root.jsonl')
  const item = {
    id: 'i1',
    kind: 'question' as const,
    label: null,
    ask: 'Do you prefer red or blue?',
    context: '',
    options: ['Red', 'Blue'],
    rec: null,
    helps: [],
    from: 'record' as const,
    turn: 1,
    at: NOW,
  }
  await agyStore.updateState(
    h.dir,
    ROOT,
    s => ({ ...s, ledger: { ...s.ledger, turn: 1, items: [item] } }),
    () => NOW,
  )
  const step = (index: number, type: string, content: string) =>
    JSON.stringify({ step_index: index, source: 'SYSTEM', type, status: 'DONE', content })
  const prompt = async (text: string, initialNumSteps: number) => {
    const out = await h.hook({
      hookEventName: 'PreInvocation',
      invocationNum: 0,
      initialNumSteps,
      lastUserInput: text,
      transcriptPath: path,
    })
    const injected = (out as { injectSteps?: { systemMessage: { systemMessage: string } }[] }).injectSteps ?? []
    return injected.map(s => s.systemMessage.systemMessage).join('\n')
  }
  await writeFile(path, '')
  await h.hook({ hookEventName: 'SessionStart', transcriptPath: path, lastUserInput: 'Start' })
  expect(await prompt('Start', 1)).toContain('(close id: i1)')
  const told = (await h.read()).told.inbox
  if (told === null) throw new Error('the first prompt sent no inbox text')
  await writeFile(path, `${step(0, 'SYSTEM_MESSAGE', `<SYSTEM_MESSAGE>\n${told}\n</SYSTEM_MESSAGE>`)}\n`)

  expect(await prompt('Keep going', 2)).not.toContain('close id')

  const checkpoint = step(5, 'CHECKPOINT', '# Resuming from a compaction')
  await writeFile(path, `${step(0, 'SYSTEM_MESSAGE', told)}\n${checkpoint}\n`)
  const afterCompaction = await prompt('And the tests', 7)
  await writeFile(path, `${checkpoint}\n${step(6, 'SYSTEM_MESSAGE', afterCompaction.replaceAll('\n', ' '))}\n`)

  expect(afterCompaction).toContain(
    'Waiting on the user:\n- "Do you prefer red or blue?"; options: Red / Blue (close id: i1)',
  )
  expect(await prompt('And the docs', 9)).not.toContain('close id')

  const typed = step(11, 'USER_INPUT', 'And the readme')
  await writeFile(path, `${typed}\n${step(12, 'CHECKPOINT', '# Resuming from a compaction')}\n`)
  expect(await prompt('And the readme', 13)).toContain('(close id: i1)')
})

test('after a compaction, the next prompt lists the closes the agent read before as recent, and a later close as new', async () => {
  const h = await harness()
  const path = join(h.dir, 'root.jsonl')
  const closed = (id: string, ask: string, outcome: string) =>
    ({ id, kind: 'question', ask, outcome, how: 'answered', at: NOW }) as const
  const step = (index: number, type: string, content: string) =>
    JSON.stringify({ step_index: index, source: 'SYSTEM', type, status: 'DONE', content })
  const prompt = async (text: string, initialNumSteps: number) => {
    const out = await h.hook({
      hookEventName: 'PreInvocation',
      invocationNum: 0,
      initialNumSteps,
      lastUserInput: text,
      transcriptPath: path,
    })
    const injected = (out as { injectSteps?: { systemMessage: { systemMessage: string } }[] }).injectSteps ?? []
    return injected.map(s => s.systemMessage.systemMessage).join('\n')
  }
  const addClosed = (c: ReturnType<typeof closed>) =>
    agyStore.updateState(
      h.dir,
      ROOT,
      s => ({ ...s, ledger: { ...s.ledger, closed: [c, ...s.ledger.closed] } }),
      () => NOW,
    )
  await writeFile(path, '')
  await h.hook({ hookEventName: 'SessionStart', transcriptPath: path, lastUserInput: 'Start' })
  await addClosed(closed('i1', 'Which cache should the API use?', 'Redis'))
  expect(await prompt('Start', 1)).toContain('Closed since you last read the inbox:\n- "Which cache')
  const told = (await h.read()).told.inbox
  if (told === null) throw new Error('the first prompt sent no inbox text')
  await writeFile(
    path,
    `${step(0, 'SYSTEM_MESSAGE', told)}\n${step(5, 'CHECKPOINT', '# Resuming from a compaction')}\n`,
  )
  await addClosed(closed('i2', 'Which database?', 'Postgres'))

  expect(await prompt('And the tests', 7)).toContain(
    'Recently closed:\n- "Which cache should the API use?" → Redis\nClosed since you last read the inbox:\n- "Which database?" → Postgres',
  )
})

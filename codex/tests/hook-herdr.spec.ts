import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { handleHook } from '../src/hook'
import { herdrOnWrite } from '../src/host'
import { readState, sessionStore, updateState } from '../src/state'
import { herdrTerminal } from '../../node-host/herdr-terminal'
import { addAgentItem } from '../../core/domain/ledger-update'
import { hookDeps, input, tempDir } from './helpers'

const quiet = () => undefined

function publishOther(appHome: string, sessionId: string, host: string, terminal: string) {
  mkdirSync(join(appHome, 'inbox/sessions'), { recursive: true })
  mkdirSync(join(appHome, 'inbox/presses', sessionId), { recursive: true })
  writeFileSync(join(appHome, 'inbox/sessions', `${sessionId}.json`), JSON.stringify({ format: 1, host, terminal }))
}

test("a Codex start in a Herdr terminal removes the files of the Codex sessions that ran there, and a session's end removes its own", async () => {
  const dir = tempDir()
  const appHome = tempDir()
  const env = { HC_TERMINAL_ID: 't1', HERDR_APP_HOME: appHome, HOME: '/home/person', CODEX_CLI_PATH: '/apps/codex' }
  const run = async () => ({ code: 1, stdout: '', stderr: 'no hc' })
  const onWrite = herdrOnWrite(env, run, dir, () => 1000, quiet)
  const deps = {
    ...hookDeps(dir),
    env,
    run,
    onWrite,
    herdrTerminal: herdrTerminal(env, 'codex', run, dir, null, quiet),
  }
  const published = (id: string) => existsSync(join(appHome, 'inbox/sessions', `${id}.json`))
  const pressFolder = (id: string) => existsSync(join(appHome, 'inbox/presses', id))
  const lateWrite = (id: string) => sessionStore(dir, id, () => 2000, onWrite).update(async s => s)
  publishOther(appHome, 'ended', 'codex', 't1')
  publishOther(appHome, 'elsewhere', 'codex', 't2')
  publishOther(appHome, 'claude', 'claude-code', 't1')

  await handleHook(input('SessionStart', { cwd: '/repo', source: 'startup' }), deps)
  assert.deepEqual(
    ['s1', 'ended', 'elsewhere', 'claude'].map(id => [id, published(id), pressFolder(id)]),
    [
      ['s1', true, false],
      ['ended', false, false],
      ['elsewhere', true, true],
      ['claude', true, true],
    ],
  )

  await lateWrite('ended')
  assert.equal(published('ended'), false)

  await handleHook(input('SessionStart', { cwd: '/repo', source: 'resume' }), deps)
  assert.equal(published('s1'), true)

  await handleHook(input('SessionEnd', { cwd: '/repo' }), deps)
  assert.equal(published('s1'), false)
  await lateWrite('s1')
  assert.equal(published('s1'), false)
  assert.deepEqual([published('elsewhere'), published('claude')], [true, true])

  await handleHook(input('SessionStart', { cwd: '/repo', source: 'resume' }), deps)
  assert.equal(published('s1'), true)
})

test("a session's end in a terminal another session took leaves that session's file", async () => {
  const dir = tempDir()
  const appHome = tempDir()
  const env = { HC_TERMINAL_ID: 't1', HERDR_APP_HOME: appHome, HOME: '/home/person' }
  const run = async () => ({ code: 1, stdout: '', stderr: 'no hc' })
  const terminal = herdrTerminal(env, 'codex', run, dir, null, quiet)
  assert.ok(terminal)
  await terminal.start('first')
  await terminal.start('second')
  publishOther(appHome, 'second', 'codex', 't1')

  await terminal.end('first')
  assert.equal(existsSync(join(appHome, 'inbox/sessions/second.json')), true)
})

test("a run no person chats in, and another process of the session, leave the terminal's session alone", async () => {
  const dir = tempDir()
  const appHome = tempDir()
  const env = { HC_TERMINAL_ID: 't1', HERDR_APP_HOME: appHome, HOME: '/home/person', CODEX_CLI_PATH: '/apps/codex' }
  const calls: string[][] = []
  const run = async (args: string[]) => (calls.push(args), { code: 0, stdout: '', stderr: '' })
  const onWrite = herdrOnWrite(env, run, dir, () => 1000, quiet)
  const depsAt = (pid: number) => ({
    ...hookDeps(dir),
    env,
    run,
    onWrite,
    herdrTerminal: herdrTerminal(env, 'codex', run, dir, pid, quiet),
  })
  const published = () => existsSync(join(appHome, 'inbox/sessions/s1.json'))
  await handleHook(input('SessionStart', { cwd: '/repo', source: 'startup' }), depsAt(process.pid))
  calls.length = 0

  const execResume = { ...depsAt(process.pid), isInExecResume: async () => true }
  await handleHook(input('SessionStart', { cwd: '/repo', source: 'resume' }), execResume)
  await handleHook(input('SessionEnd', { cwd: '/repo' }), execResume)
  assert.deepEqual([published(), calls, (await readState(dir, 's1')).endedAt], [true, [], null])

  await handleHook(input('SessionEnd', { cwd: '/repo' }), depsAt(process.ppid))
  assert.deepEqual([published(), calls], [true, []])

  await handleHook(input('SessionEnd', { cwd: '/repo' }), depsAt(process.pid))
  assert.equal(published(), false)
  assert.notDeepEqual(calls, [])
})

function terminalWorld() {
  const dir = tempDir()
  const appHome = tempDir()
  const env = { HC_TERMINAL_ID: 't1', HERDR_APP_HOME: appHome, HOME: '/home/person' }
  const run = async () => ({ code: 1, stdout: '', stderr: 'no hc' })
  const onWrite = herdrOnWrite(env, run, dir, () => 1000, quiet)
  const at = (pid: number | null) => {
    const terminal = herdrTerminal(env, 'codex', run, dir, pid, quiet)
    assert.ok(terminal)
    return terminal
  }
  const published = (id: string) => existsSync(join(appHome, 'inbox/sessions', `${id}.json`))
  const write = async (id: string, endedAt: number | null = null) => {
    await sessionStore(dir, id, () => 2000, onWrite).update(async s => ({ ...s, endedAt }))
    return published(id)
  }

  return { appHome, at, published, write }
}

test('a Codex whose hooks do not run publishes once the session that held its terminal has left', async () => {
  const { at, write } = terminalWorld()
  const deadPid = spawnSync('true').pid
  assert.ok(deadPid)

  await at(process.pid).start('running')
  assert.equal(await write('unhooked'), false)

  await at(process.pid).end('running')
  assert.equal(await write('unhooked'), true)
  assert.equal(await write('running'), false)

  await at(deadPid).start('crashed')
  assert.equal(await write('unhooked'), true)
})

test('with no claim saved, a session publishes, and its end removes its file only when it published from this terminal', async () => {
  const { appHome, at, published, write } = terminalWorld()
  publishOther(appHome, 'away', 'codex', 't2')
  assert.equal(await write('before'), true)

  await at(null).end('away')
  await at(null).end('before')
  assert.deepEqual([published('away'), published('before')], [true, false])
})

test('a late write from an ended session never publishes, even after the session that took its terminal ends', async () => {
  const { at, write } = terminalWorld()
  await at(process.pid).start('first')
  await at(process.pid).end('first')
  await at(process.pid).start('second')
  await at(process.pid).end('second')

  assert.equal(await write('first', 1500), false)
  assert.equal(await write('unhooked'), true)
})

test('a session that starts in a terminal does not publish the late press reads of the server that ran there before it, even resumed where no host process was found', async () => {
  const dir = tempDir()
  const appHome = tempDir()
  const env = { HC_TERMINAL_ID: 't1', HERDR_APP_HOME: appHome, HOME: '/home/person' }
  const run = async () => ({ code: 1, stdout: '', stderr: 'no hc' })
  const now = () => 100_000
  const terminal = herdrTerminal(env, 'codex', run, dir, process.pid, quiet, now)
  assert.ok(terminal)
  const onWrite = herdrOnWrite(env, run, dir, now, quiet)
  const isNotTakingPresses = async (id: string) => {
    await sessionStore(dir, id, now, onWrite).update(async s => ({ ...s, endedAt: null }))
    const text = readFileSync(join(appHome, 'inbox/sessions', `${id}.json`), 'utf8')
    return (JSON.parse(text) as { isNotTakingPresses?: boolean }).isNotTakingPresses === true
  }
  const lastReadAt = (at: number) => {
    mkdirSync(join(dir, 'press-reads'), { recursive: true })
    writeFileSync(join(dir, 'press-reads/t1.json'), JSON.stringify({ at }))
  }

  await terminal.start('first')
  lastReadAt(1000)
  await terminal.start('first')
  assert.equal(await isNotTakingPresses('first'), true)

  await terminal.start('second')
  assert.equal(await isNotTakingPresses('second'), false)

  const withoutPid = herdrTerminal(env, 'codex', run, dir, null, quiet, now)
  assert.ok(withoutPid)
  await withoutPid.start('third')
  lastReadAt(1000)
  await withoutPid.start('third')
  assert.equal(await isNotTakingPresses('third'), false)
})

test('$inbox:open alone opens the panel and blocks the prompt, and any other prompt runs', async () => {
  const dir = tempDir()
  const deps = {
    ...hookDeps(dir),
    openPanel: async () => ({ isShown: true, mayBeShown: true, text: 'Opened the inbox in Herdr.' }),
  }
  await handleHook(input('SessionStart', { cwd: '/repo', source: 'startup' }), deps)

  const out = await handleHook(input('UserPromptSubmit', { prompt: ' $inbox:open ', turn_id: 'u1' }), deps)
  assert.deepEqual(out, { decision: 'block', reason: 'Opened the inbox in Herdr.' })
  const s = await readState(dir, 's1')
  assert.equal(s.herdrPanelOpened, true)
  assert.equal(s.presence.isTurnRunning, false)

  const typed = await handleHook(input('UserPromptSubmit', { prompt: '$inbox:open the PR', turn_id: 'u2' }), deps)
  assert.equal(typed, null)
  assert.equal((await readState(dir, 's1')).presence.isTurnRunning, true)
})

test('a Codex CLI in a Herdr terminal opens the panel at its first waiting question, once per session', async () => {
  const dir = tempDir()
  const appHome = tempDir()
  mkdirSync(join(appHome, 'mods/inbox'), { recursive: true })
  writeFileSync(join(appHome, 'mods/inbox/main.js'), '')
  const env = { HC_TERMINAL_ID: 't1', HERDR_APP_HOME: appHome, HOME: '/home/person', CODEX_CLI_PATH: '/apps/codex' }
  const splits: string[] = []
  const run = async (argv: string[]) => {
    if (argv[1] === 'ls')
      return {
        code: 0,
        stdout: JSON.stringify({ spaces: [{ tabs: [{ terminals: [{ terminal: 't1', pane: 'p1' }] }] }] }),
        stderr: '',
      }
    if (argv[2] === 'pane.split') splits.push(argv[3] ?? '')
    return { code: argv[2] === 'pane.split' ? 0 : 1, stdout: '{"pane":"p9"}', stderr: '' }
  }
  const onWrite = herdrOnWrite(env, run, dir, () => 1000, quiet)
  const ask = (text: string) =>
    updateState(dir, 's1', s => ({
      ...s,
      ledger: addAgentItem(s.ledger, { kind: 'question', ask: text, options: [], rec: null, helps: [] }, 1000).ledger,
    })).then(s => onWrite?.(s))
  await handleHook(input('SessionStart', { cwd: '/repo', source: 'startup' }), { ...hookDeps(dir), env, run, onWrite })
  assert.equal(splits.length, 0)

  await ask('Ship it?')
  assert.deepEqual(splits, ['{"direction":"right","pane":"p1","mod":"inbox","props":{"beside":"t1"}}'])
  assert.equal((await readState(dir, 's1')).herdrPanelOpened, true)

  await ask('And the docs?')
  assert.equal(splits.length, 1)
})

test('the first waiting question spends the open even when a look shows the session, a resume opens again, and a failed open waits for the next question', async () => {
  const dir = tempDir()
  const appHome = tempDir()
  mkdirSync(join(appHome, 'mods/inbox'), { recursive: true })
  writeFileSync(join(appHome, 'mods/inbox/main.js'), '')
  const env = { HC_TERMINAL_ID: 't1', HERDR_APP_HOME: appHome, HOME: '/home/person', CODEX_CLI_PATH: '/apps/codex' }
  const splits: string[] = []
  let splitAnswer = { code: 1, stdout: '{"error":"no window"}', stderr: '' }
  const run = async (argv: string[]) => {
    const ls = JSON.stringify({ spaces: [{ tabs: [{ terminals: [{ terminal: 't1', pane: 'p1' }] }] }] })
    if (argv[1] === 'ls') return { code: 0, stdout: ls, stderr: '' }
    if (argv[2] === 'pane.resize') return { code: 1, stdout: '{"error":"no pane \\"p9\\""}', stderr: '' }
    if (argv[2] !== 'pane.split') return { code: 1, stdout: '', stderr: '' }
    splits.push(argv[3] ?? '')
    return splitAnswer
  }
  let clock = 1000
  const onWrite = herdrOnWrite(env, run, dir, () => clock, quiet)
  const deps = { ...hookDeps(dir), env, run, onWrite }
  const ask = (text: string) =>
    updateState(dir, 's1', s => ({
      ...s,
      ledger: addAgentItem(s.ledger, { kind: 'question', ask: text, options: [], rec: null, helps: [] }, ++clock)
        .ledger,
    })).then(s => onWrite?.(s))
  const viewers = join(dir, 'sessions', 's1.viewers.json')
  await handleHook(input('SessionStart', { cwd: '/repo', source: 'startup' }), deps)
  const lease = {
    generation: 1,
    sequence: 1,
    expiresAt: 60_000,
    released: false,
    replies: {},
    shownSince: 1000,
    tab: 'needs-you',
    shownRows: {},
    listActiveAt: null,
  }
  writeFileSync(viewers, JSON.stringify({ writtenAt: 1000, leases: { v1: lease } }))

  await ask('Ship it?')
  assert.equal(splits.length, 0)
  assert.equal((await readState(dir, 's1')).herdrPanelOpened, true)

  writeFileSync(viewers, JSON.stringify({ writtenAt: 1001, leases: {} }))
  await handleHook(input('SessionStart', { cwd: '/repo', source: 'compact' }), deps)
  await ask('And the docs?')
  assert.equal(splits.length, 0)

  await handleHook(input('SessionStart', { cwd: '/repo', source: 'resume' }), deps)
  assert.equal(splits.length, 1)
  assert.notEqual((await readState(dir, 's1')).herdrPanelOpened, true)

  splitAnswer = { code: 0, stdout: '{"pane":"p9"}', stderr: '' }
  await onWrite?.(await readState(dir, 's1'))
  assert.equal(splits.length, 1)
  await ask('And the tests?')
  assert.equal(splits.length, 2)
  assert.equal((await readState(dir, 's1')).herdrPanelOpened, true)
})

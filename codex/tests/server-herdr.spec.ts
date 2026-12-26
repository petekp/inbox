import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mock, test } from 'node:test'

import type { HerdrFile, PressFile } from '../../core/remote/herdr-press-file'
import { isSubjectSeen } from '../../core/domain/status-children'
import { EMPTY_SESSION_STATUS } from '../../core/domain/status-limits'
import { makeServer } from '../src/server'
import { codexHerdrAsk } from '../src/server-herdr'
import { followHerdrPresses, followHerdrSaves } from '../../node-host/herdr-follow'
import { builtAtLine } from '../../core/remote/herdr-install'
import { SETTLE_WINDOW_MS } from '../src/settle'
import { readState, updateState } from '../src/state'
import { lockedCommandStore } from '../../node-host/session-state'
import { rowVersion } from '../../core/domain/preconditions'
import type { RemoteCommand } from '../../core/remote/remote-commands'
import { NO_HOLDS } from '../../core/view/timing'
import { herdrTerminal } from '../../node-host/herdr-terminal'
import { savedPressReadAt, savedPressReads, savePressReadAt } from '../../node-host/press-reads-file'
import { PRESS_POLL_MS } from '../../core/remote/herdr-app'
import { tempDir } from './helpers'

const DONE = { waiting: null }

const HOLDS = { replies: {}, discarded: {}, shownSince: null }

function writePress(appHome: string, sessionId: string, id: string) {
  const folder = join(appHome, 'inbox/presses', sessionId)
  mkdirSync(folder, { recursive: true })
  const path = join(folder, `${id}.json`)
  writeFileSync(
    path,
    JSON.stringify({ format: 1, id, pressedAt: 1, press: { action: 'done', id: 'i1' }, holds: HOLDS }),
  )
  return path
}

function publish(appHome: string, sessionId: string, host: string, terminal: string) {
  mkdirSync(join(appHome, 'inbox/sessions'), { recursive: true })
  writeFileSync(join(appHome, 'inbox/sessions', `${sessionId}.json`), JSON.stringify({ format: 1, host, terminal }))
}

async function until(isDone: () => boolean, timeoutMs = 20_000) {
  const start = Date.now()
  while (!isDone()) {
    if (Date.now() - start > timeoutMs) throw new Error(`not done after ${timeoutMs} ms`)
    await new Promise(r => setTimeout(r, 10))
  }
}

test("the server applies presses for this terminal's Codex sessions, at start and as the look writes them, and leaves others", async () => {
  const appHome = tempDir()
  publish(appHome, 's1', 'codex', 't1')
  publish(appHome, 's2', 'claude-code', 't1')
  publish(appHome, 's3', 'codex', 't2')
  const waiting = writePress(appHome, 's1', 'p1')
  const others = [writePress(appHome, 's2', 'p2'), writePress(appHome, 's3', 'p3')]
  const applied: [string, string][] = []
  const stop = followHerdrPresses(
    { HC_TERMINAL_ID: 't1', HERDR_APP_HOME: appHome, HOME: '/home/person' },
    'codex',
    tempDir(),
    async (sessionId: string, file: HerdrFile) => {
      applied.push([sessionId, file.id])
      return DONE
    },
    () => undefined,
  )
  try {
    await until(() => applied.length === 1 && !existsSync(waiting))
    assert.deepEqual(applied, [['s1', 'p1']])

    const later = writePress(appHome, 's1', 'p4')
    await until(() => applied.length === 2 && !existsSync(later))
    assert.deepEqual(applied, [
      ['s1', 'p1'],
      ['s1', 'p4'],
    ])
    assert.ok(others.every(path => existsSync(path)))
  } finally {
    stop?.()
  }
})

test('a press folder of its own session the server cannot list is logged as not read', async () => {
  const appHome = tempDir()
  publish(appHome, 's1', 'codex', 't1')
  writePress(appHome, 's1', 'p1')
  const folder = join(appHome, 'inbox/presses/s1')
  chmodSync(folder, 0)
  const logged: string[] = []
  const stop = followHerdrPresses(
    { HC_TERMINAL_ID: 't1', HERDR_APP_HOME: appHome, HOME: '/home/person' },
    'codex',
    tempDir(),
    async () => DONE,
    text => logged.push(text),
  )
  try {
    await until(() => logged.some(line => line.startsWith('Herdr presses not read:')))
  } finally {
    stop?.()
    chmodSync(folder, 0o700)
  }
})

test('a server publishes when the read time it replaces was late, and takes a later time a session start saved', async () => {
  const dir = tempDir()
  await savePressReadAt(dir, 't1', 1_000)
  let clock = 100_000
  let published = 0
  mock.timers.enable({ apis: ['setInterval'] })
  const reads = savedPressReads(
    dir,
    't1',
    () => published++,
    () => undefined,
    () => clock,
  )
  try {
    await until(() => published === 1)
    while ((await savedPressReadAt(dir, 't1')) !== 100_000) await new Promise(r => setTimeout(r, 10))

    clock += 4 * PRESS_POLL_MS
    mock.timers.tick(PRESS_POLL_MS)
    await until(() => published === 2)

    await savePressReadAt(dir, 't1', clock)
    clock += PRESS_POLL_MS / 2
    mock.timers.tick(PRESS_POLL_MS)
    await until(() => published === 3)
    assert.equal(await savedPressReadAt(dir, 't1'), clock - PRESS_POLL_MS / 2)
  } finally {
    reads.stop()
    mock.timers.reset()
  }
})

test('the server applies no press for a session whose Codex ended in this terminal, and applies the next one', async () => {
  const appHome = tempDir()
  const dir = tempDir()
  const env = { HC_TERMINAL_ID: 't1', HERDR_APP_HOME: appHome, HOME: '/home/person' }
  const run = async () => ({ code: 1, stdout: '', stderr: 'no hc' })
  const endedPid = spawnSync('true').pid
  assert.ok(endedPid)
  await herdrTerminal(env, 'codex', run, dir, endedPid, () => undefined)?.start('ended')
  publish(appHome, 'ended', 'codex', 't1')
  const waiting = writePress(appHome, 'ended', 'p1')
  const applied: [string, string][] = []
  const stop = followHerdrPresses(
    env,
    'codex',
    dir,
    async (sessionId: string, file: HerdrFile) => {
      applied.push([sessionId, file.id])
      return DONE
    },
    () => undefined,
  )
  try {
    await new Promise(r => setTimeout(r, 300))
    assert.deepEqual(applied, [])
    assert.ok(existsSync(waiting))

    await herdrTerminal(env, 'codex', run, dir, process.pid, () => undefined)?.start('next')
    publish(appHome, 'next', 'codex', 't1')
    writePress(appHome, 'next', 'p2')
    await until(() => applied.length === 1)
    assert.deepEqual(applied, [['next', 'p2']])
    assert.equal(existsSync(waiting), false)
  } finally {
    stop?.()
  }
})

test('a press folder named outside the session-id rule, or a press file too large to read, stops no other press', async () => {
  const appHome = tempDir()
  publish(appHome, 's1', 'codex', 't1')
  mkdirSync(join(appHome, 'inbox/presses/a.b'), { recursive: true })
  const large = join(appHome, 'inbox/presses/s1/large.json')
  mkdirSync(join(appHome, 'inbox/presses/s1'), { recursive: true })
  writeFileSync(large, 'x'.repeat(65 * 1024))
  const waiting = writePress(appHome, 's1', 'p1')
  const applied: string[] = []
  const logged: string[] = []
  const stop = followHerdrPresses(
    { HC_TERMINAL_ID: 't1', HERDR_APP_HOME: appHome, HOME: '/home/person' },
    'codex',
    tempDir(),
    async (_sessionId: string, file: HerdrFile) => {
      applied.push(file.id)
      return DONE
    },
    text => logged.push(text),
  )
  try {
    await until(() => applied.length === 1 && logged.length === 2 && !existsSync(waiting) && !existsSync(large))
    assert.deepEqual(applied, ['p1'])
    assert.equal(logged[0], 'Herdr press large.json refused: not read: over 65536 bytes')
    assert.match(logged[1] ?? '', /^Herdr press p1 taken \d+ ms after it was pressed, found by (start|wake|poll);/)
  } finally {
    stop?.()
  }
})

test('outside an app terminal the server follows no presses', () => {
  assert.equal(
    followHerdrPresses(
      { HERDR_PANE_ID: 'p1' },
      'codex',
      tempDir(),
      async () => DONE,
      () => undefined,
    ),
    null,
  )
})

test("a press the look ran itself records the look's result, and each look press is saved as the last one with its outcome", async () => {
  const dir = tempDir()
  const root = tempDir()
  writeFileSync(join(root, 'notes.md'), '# Notes')
  await updateState(dir, 's1', s => ({
    ...s,
    root,
    ledger: {
      ...s.ledger,
      items: [
        {
          id: 'i2',
          kind: 'task',
          label: null,
          from: 'record',
          ask: 'Read notes',
          options: [],
          rec: null,
          turn: 1,
          at: 1,
          helps: [{ kind: 'open', path: 'notes.md' }],
        },
      ],
    },
  }))
  const calls: string[][] = []
  let apply: ((sessionId: string, file: HerdrFile) => Promise<void>) | null = null
  makeServer({
    comparePage: '/plugin/dist/compare-page.html',
    dir,
    now: () => 100,
    exec: async args => {
      calls.push(args)
      return { code: 0, stdout: '', stderr: '' }
    },
    tabHtml: '<html></html>',
    fallbackCli: async () => 'codex',
    followHerdrPresses: given => {
      apply = async (id, file) => void (await (await given(id, file)).waiting?.())
    },
  })
  const look = (id: string, press: PressFile['press'], result?: PressFile['result']): PressFile => ({
    format: 1,
    id,
    pressedAt: 1,
    press,
    holds: NO_HOLDS,
    ...(result && { result }),
  })

  await apply!('s1', look('p1', { action: 'step', id: 'i2', step: 0, label: 'Open notes.md' }, { error: 'no editor' }))
  const opened = await readState(dir, 's1')
  assert.deepEqual(calls, [])
  assert.match(JSON.stringify(opened.lastActions.i2), /no editor/)
  assert.deepEqual(opened.lastHerdrPress, { id: 'p1', outcome: 'applied' })

  await apply!('s1', look('p2', { action: 'done', id: 'gone' }))
  assert.deepEqual((await readState(dir, 's1')).lastHerdrPress, { id: 'p2', outcome: 'stale' })
})

test('a look file the Herdr look wrote counts the Status subjects it showed as seen, and saves no press', async () => {
  const dir = tempDir()
  const subject = (id: string) => ({
    id,
    name: `Piece ${id}`,
    status: 'working' as const,
    text: 'under way',
    was: null,
    merged: null,
    createdAt: 10,
    changedAt: 10,
    closedAt: null,
    into: null,
  })
  await updateState(dir, 's1', s => ({
    ...s,
    ledger: { ...s.ledger, overview: { ...EMPTY_SESSION_STATUS, subjects: [subject('s1'), subject('s2')] } },
  }))
  let apply: ((sessionId: string, file: HerdrFile) => Promise<void>) | null = null
  makeServer({
    comparePage: '/plugin/dist/compare-page.html',
    dir,
    now: () => 100,
    exec: async () => ({ code: 0, stdout: '', stderr: '' }),
    tabHtml: '<html></html>',
    fallbackCli: async () => 'codex',
    followHerdrPresses: given => {
      apply = async (id, file) => void (await (await given(id, file)).waiting?.())
    },
  })

  await apply!('s1', {
    format: 1,
    id: 'l1',
    look: { startedAt: 20, endedAt: 20_000, shown: { s1: 20 }, drawnWrittenAt: 20_000 },
  })
  const looked = await readState(dir, 's1')
  const overview = looked.ledger.overview!

  assert.deepEqual(
    overview.subjects.filter(s => isSubjectSeen(overview, s)).map(s => s.id),
    ['s1'],
  )
  assert.equal(looked.lastHerdrPress, undefined)
})

test('an Install press on the tab installs the Herdr mod, says so, and a later press finds the question closed', async () => {
  const appHome = tempDir()
  writeFileSync(join(appHome, 'settings.json'), '{}')
  const bundled = tempDir()
  const code = 'draw()'
  const mainJs = `// Built by herdr/build.ts\n${builtAtLine('2026-11-10T00:00:00.000Z', code.length)}\n${code}`
  writeFileSync(join(bundled, 'main.js'), mainJs)
  writeFileSync(join(bundled, 'mod.json'), '{}\n')
  const handle = makeServer({
    comparePage: '/plugin/dist/compare-page.html',
    dir: tempDir(),
    now: () => 100,
    exec: async () => ({ code: 0, stdout: '', stderr: '' }),
    tabHtml: '<html></html>',
    fallbackCli: async () => 'codex',
    herdrAsk: codexHerdrAsk({ HOME: '/home/person', HERDR_APP_HOME: appHome }, bundled),
  })
  const press = async () =>
    (
      (await handle({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'inbox_press',
          arguments: { press: { action: 'herdr-ask', isYes: true } },
          _meta: { thread_id: 's1' },
        },
      })) as { result: { structuredContent: unknown } }
    ).result.structuredContent

  assert.deepEqual(await press(), {
    ask: { is: 'answered', text: '✓ Installed the inbox mod in Herdr.' },
    failure: null,
  })
  assert.equal(readFileSync(join(appHome, 'mods/inbox/main.js'), 'utf8'), mainJs)
  assert.deepEqual(await press(), { ask: null, failure: null })
})

test('a remote typed reply retains its outcome and does not queue twice after the server restarts', async () => {
  const dir = tempDir()
  await updateState(dir, 'remote-session', s => ({
    ...s,
    ledger: {
      ...s.ledger,
      items: [
        {
          id: 'i1',
          kind: 'task',
          ask: 'Review the preview',
          label: null,
          from: 'record',
          options: [],
          rec: null,
          turn: 1,
          at: 1,
          helps: [],
        },
      ],
    },
  }))
  const calls: string[][] = []
  let now = 1_000_000
  const server = () => {
    let apply: ((sessionId: string, file: HerdrFile) => Promise<void>) | null = null
    const handle = makeServer({
      comparePage: '/plugin/dist/compare-page.html',
      dir,
      now: () => now,
      exec: async args => {
        calls.push(args)
        return { code: 0, stdout: 'Queued message fixture', stderr: '' }
      },
      tabHtml: '<html></html>',
      fallbackCli: async () => 'codex',
      followHerdrPresses: given => {
        apply = async (id, file) => void (await (await given(id, file)).waiting?.())
      },
    })
    return {
      run: (file: HerdrFile) => {
        if (apply === null) throw new Error('The server follows no press files.')
        return apply('remote-session', file)
      },
      poll: () =>
        handle({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'inbox_view', arguments: {}, _meta: { thread_id: 'remote-session' } },
        }),
    }
  }
  const initial = await readState(dir, 'remote-session')
  const command: RemoteCommand = {
    format: 2,
    kind: 'command',
    id: `${(1_000_000).toString(36)}-remote-command-fixture`,
    session: 'remote-session',
    issuedAt: 1_000_000,
    expected: rowVersion(initial, 'i1'),
    press: { action: 'type', id: 'i1', text: 'The preview looks good.' },
  }
  const log = () => lockedCommandStore(dir, 'remote-session', () => 1_000_000).read()
  const before = server()
  await before.run(command)
  assert.equal((await log()).commands[command.id]?.state, 'applied')
  assert.equal(calls.filter(args => args.includes('queue')).length, 0)
  now += SETTLE_WINDOW_MS
  await before.poll()
  const first = (await log()).commands[command.id]
  assert.equal(first?.state, 'applied')
  assert.equal(calls.filter(args => args.includes('queue')).length, 1)
  await server().run(command)
  const after = await readState(dir, 'remote-session')
  assert.equal(calls.filter(args => args.includes('queue')).length, 1)
  assert.deepEqual((await log()).commands[command.id], first)
  assert.equal(after.ledger.items[0]?.id, 'i1')
})

test("the server hears each save of this terminal's Codex sessions, and no other session's save or another file's", async () => {
  const [appHome, dir] = [tempDir(), tempDir()]
  publish(appHome, 's1', 'codex', 't1')
  publish(appHome, 's2', 'codex', 't2')
  const heard: string[] = []
  const save = (name: string) => {
    mkdirSync(join(dir, 'sessions'), { recursive: true })
    writeFileSync(join(dir, 'sessions', name), '{}')
  }
  const env = { HC_TERMINAL_ID: 't1', HERDR_APP_HOME: appHome, HOME: '/home/person' }
  const stop = followHerdrSaves(
    env,
    'codex',
    dir,
    id => heard.push(id),
    () => undefined,
  )
  try {
    await until(() => {
      save('s1.json')
      return heard.length > 0
    })
    heard.length = 0
    save('s2.json')
    save('s1.json.123.tmp')
    save('s1.json')
    await until(() => heard.includes('s1'))
    await new Promise(r => setTimeout(r, 200))
    assert.deepEqual([...new Set(heard)], ['s1'])
  } finally {
    stop?.()
  }
  assert.equal(
    followHerdrSaves(
      { HERDR_PANE_ID: 'p1' },
      'codex',
      dir,
      () => undefined,
      () => undefined,
    ),
    null,
  )
})

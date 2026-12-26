import { afterEach, expect, test } from 'bun:test'
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { withLock } from '../../node-host/lock'
import { statePath } from '../../node-host/session-files'
import type { Activation } from '../src/activation'
import { handleHook } from '../src/hook'
import { agyStore } from '../src/state'
import { CONV_META, DESKTOP, makeDesktopServer, NOW } from './desktop-world'

const TERMINAL = { ...DESKTOP, mode: 'herdr' as const, terminal: 't1' }

const folders: string[] = []
afterEach(async () => {
  for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true })
})

const step = (text: string) =>
  `${JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date().toISOString(), content: text })}\n`

async function appFolder() {
  const dir = await mkdtemp(join(tmpdir(), 'agy-fork-'))
  folders.push(dir)
  const transcriptOf = (id: string) => join(dir, 'brain', id, '.system_generated', 'logs', 'transcript_full.jsonl')
  const create = async (id: string, transcript: string) => {
    await mkdir(join(transcriptOf(id), '..'), { recursive: true })
    await writeFile(transcriptOf(id), transcript)
    await Bun.sleep(20)
  }
  const wentOn = async (id: string, ...texts: string[]) => {
    for (const text of texts) await appendFile(transcriptOf(id), step(text))
    await Bun.sleep(20)
  }
  const began = async (id: string, ...texts: string[]) => {
    await create(id, step(`Start ${id}`))
    await wentOn(id, ...texts)
  }
  const forked = async (from: string, id: string, steps?: number) => {
    const lines = (await readFile(transcriptOf(from), 'utf8')).split('\n').slice(0, -1)
    await create(
      id,
      lines
        .slice(0, steps)
        .map(line => `${line.replace(`task id: ${from}/`, `task id: ${id}/`)}\n`)
        .join(''),
    )
  }
  const replaced = async (id: string, from: string, to: string) => {
    await writeFile(transcriptOf(id), (await readFile(transcriptOf(id), 'utf8')).replace(from, to))
  }
  const logged = async (name: string, forks: [parent: string, fork: string][]) => {
    await mkdir(join(dir, 'log'), { recursive: true })
    const lines = forks.map(([parent, fork]) => `I1226 server.go:1] Forked conversation ${parent} -> ${fork}\n`)
    await writeFile(join(dir, 'log', name), lines.join(''))
  }
  const asked = (id: string, ask: string) =>
    agyStore.updateState(
      dir,
      id,
      s => ({
        ...s,
        transcriptPath: transcriptOf(id),
        ledger: {
          ...s.ledger,
          nextId: 2,
          items: [
            {
              id: 'i1',
              kind: 'question' as const,
              label: ask,
              ask,
              options: [],
              rec: '',
              helps: [],
              from: 'record' as const,
              at: NOW,
              turn: 1,
            },
          ],
        },
      }),
      () => NOW,
    )
  const hook = (id: string, initialNumSteps: number, activation: Activation = DESKTOP) =>
    handleHook(
      JSON.stringify({
        hookEventName: 'PreInvocation',
        conversationId: id,
        rootConversationId: id,
        transcriptPath: transcriptOf(id),
        cwd: null,
        lastUserInput: 'Go on',
        invocationNum: 0,
        initialNumSteps,
      }),
      {
        dir,
        now: () => NOW,
        run: async () => ({ code: 1, stdout: '', stderr: '' }),
        activation: async () => activation,
        cliDir: dir,
        startUpdate: () => undefined,
        log: () => undefined,
      },
    )
  const asks = async (id: string) => (await agyStore.readState(dir, id)).ledger.items.map(item => item.ask)

  return { dir, began, wentOn, forked, replaced, logged, asked, hook, asks }
}

test("a fork's first message carries on with its parent's rows and tells the agent of them", async () => {
  const app = await appFolder()
  await app.began('parent', 'one', 'two')
  await app.asked('parent', 'Ship it?')
  await app.began('other', 'one', 'two')
  await app.asked('other', 'Rename it?')
  await app.forked('parent', 'fork')
  await app.wentOn('parent', 'three')
  await app.wentOn('fork', 'go on')

  const told = await app.hook('fork', 3)
  expect(await app.asks('fork')).toEqual(['Ship it?'])
  expect(JSON.stringify(told)).toContain('Ship it?')
})

test('a fork opened in the side pane shows the rows before its first message', async () => {
  const app = await appFolder()
  await app.began('parent', 'one')
  await app.asked('parent', 'Ship it?')
  await app.forked('parent', 'fork')
  const world = await makeDesktopServer(folders, { dir: app.dir })

  const view = await world.tool('inbox_view', {}, { [CONV_META]: 'fork' })
  expect(JSON.stringify(view)).toContain('Ship it?')
  await world.server.end()
})

test('a fork takes the rows of the conversation it was made from, not of another fork', async () => {
  const app = await appFolder()
  await app.began('parent', 'one')
  await app.asked('parent', 'Ship it?')
  await app.forked('parent', 'first')
  await app.forked('parent', 'second')
  await app.wentOn('first', 'go on')
  await app.asked('first', 'Add a test?')
  await app.wentOn('second', 'go on, please')
  await app.hook('second', 2)
  expect(await app.asks('second')).toEqual(['Ship it?'])

  await app.forked('first', 'ofFirst')
  await app.wentOn('ofFirst', 'three')
  await app.hook('ofFirst', 3)
  expect(await app.asks('ofFirst')).toEqual(['Add a test?'])
})

test('a fork of a conversation that ran a background command takes its rows, unless it was made from an earlier reply', async () => {
  const app = await appFolder()
  const background = (id: string) => `Tool is running as a background task with task id: ${id}/task-2`
  await app.began('parent', 'one', background('parent'), 'two')
  await app.asked('parent', 'Ship it?')
  await app.forked('parent', 'fork')
  await app.wentOn('fork', 'go on')
  await app.hook('fork', 4)
  expect(await app.asks('fork')).toEqual(['Ship it?'])

  await app.forked('parent', 'second')
  await app.wentOn('second', 'go on')
  await app.hook('second', 4)
  expect(await app.asks('second')).toEqual(['Ship it?'])

  await app.forked('fork', 'ofFork')
  await app.wentOn('ofFork', 'go on')
  await app.hook('ofFork', 5)
  expect(await app.asks('ofFork')).toEqual(['Ship it?'])

  await app.forked('parent', 'early', 3)
  await app.wentOn('early', 'go on')
  await app.hook('early', 3)
  expect(await app.asks('early')).toEqual([])

  await app.forked('parent', 'otherTask')
  await app.wentOn('parent', 'three')
  await app.replaced('otherTask', 'otherTask/task-2', 'stranger/task-2')
  await app.hook('otherTask', 4)
  expect(await app.asks('otherTask')).toEqual([])
})

test('a conversation whose parent the app does not show starts empty', async () => {
  const app = await appFolder()
  await app.began('original', 'one', 'two')
  await app.forked('original', 'first')
  await app.forked('original', 'second')
  await app.wentOn('first', 'go on')
  await app.asked('first', 'Ship it?')
  await app.wentOn('second', 'go on')
  await app.hook('second', 3)
  expect(await app.asks('second')).toEqual([])
  await app.hook('original', 3)
  expect(await app.asks('original')).toEqual([])

  await app.forked('original', 'early', 2)
  await app.asked('original', 'Rename it?')
  await app.wentOn('early', 'go on')
  await app.hook('early', 2)
  expect(await app.asks('early')).toEqual([])
})

test('a fork in agy CLI takes the rows of the parent agy logged, also through a fork that got no message', async () => {
  const cli = await appFolder()
  await cli.asked('parent', 'Ship it?')
  await cli.asked('other', 'Rename it?')
  await cli.logged('cli-1.log', [['parent', 'fork']])
  await cli.logged('cli-2.log', [['fork', 'forkOfFork']])

  const told = await cli.hook('forkOfFork', 3, TERMINAL)
  expect(await cli.asks('forkOfFork')).toEqual(['Ship it?'])
  expect(JSON.stringify(told)).toContain('Ship it?')

  await cli.hook('resumed', 3, TERMINAL)
  expect(await cli.asks('resumed')).toEqual([])

  await cli.began('used', 'one')
  await cli.logged('cli-3.log', [
    ['parent', 'used'],
    ['used', 'forkOfUsed'],
  ])
  await cli.hook('forkOfUsed', 3, TERMINAL)
  expect(await cli.asks('forkOfUsed')).toEqual([])
})

test('a fork whose parent cannot be read starts empty and still takes its first message', async () => {
  const cli = await appFolder()
  await cli.asked('parent', 'Ship it?')
  await writeFile(join(cli.dir, 'sessions', 'parent.json'), '{')
  await cli.logged('cli-1.log', [['parent', 'fork']])

  await cli.hook('fork', 3, TERMINAL)
  expect(await cli.asks('fork')).toEqual([])
  expect((await agyStore.readState(cli.dir, 'fork')).presence.isTurnRunning).toBe(true)
})

test('a watcher cannot recreate a pruned fork from a surviving transcript, but opening it can', async () => {
  const app = await appFolder()
  await app.began('parent', 'one')
  await app.asked('parent', 'Ship it?')
  await app.forked('parent', 'child')
  await agyStore.updateState(app.dir, 'child', s => s)
  const world = await makeDesktopServer(folders, { dir: app.dir })
  const path = statePath(app.dir, 'child')
  await withLock(path + '.lock', async () => {
    await world.hear('child')
    await rm(path)
  })
  await world.server.end()
  expect(await app.asks('child')).toEqual([])
  const reopened = await makeDesktopServer(folders, { dir: app.dir })
  await reopened.tool('inbox_view', {}, { [CONV_META]: 'child' })
  await reopened.server.end()
  expect(await app.asks('child')).toEqual(['Ship it?'])
})

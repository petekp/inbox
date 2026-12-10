import { expect, test } from 'bun:test'

import type { Run } from '../../core/domain/gh'
import { startBackground } from '../src/background'
import { CodexDaemonAnswers } from '../src/codex-daemon'
import type { Place } from '../src/place'
import { ReadGate, loadSession } from '../src/reads'
import type { Held } from '../src/reads'
import { REREAD_MS } from '../src/status-look'
import { copyPlace, hostTasks, openPanel } from './gpui-stand-in'
import { HostTasks } from './host-tasks'

test('a burst of draws while a session read is out leaves no more host tasks than one draw', async () => {
  const { paint, settle } = await openPanel()
  copyPlace.isReadHeld = true
  copyPlace.agentTitle = 'Working 0'
  paint()
  await settle()
  const afterOneDraw = hostTasks().outstanding
  for (let n = 1; n <= 1100; n++) {
    copyPlace.agentTitle = `Working ${n}`
    paint()
  }
  await settle()
  expect(hostTasks().outstanding).toBe(afterOneDraw)
})

type TaskContext = {
  spawn(body: (cx: TaskContext) => unknown): unknown
  sleep(ms?: number): Promise<void>
  timer: {
    after(ms: number, fn: (cx: TaskContext) => void): { cancel(): void }
    every(ms: number, fn: (cx: TaskContext) => void): unknown
  }
  notify(): void
}

function contextOn(tasks: HostTasks) {
  const failures: unknown[] = []
  const ticks: { ms: number; fn: (cx: TaskContext) => void }[] = []
  const cx: TaskContext = {
    spawn: body =>
      tasks.spawn(cx, async (c: TaskContext) => {
        try {
          await body(c)
        } catch (e) {
          failures.push(e)
        }
      }),
    sleep: ms => tasks.sleep(ms),
    timer: {
      after: (ms, fn) => tasks.after(cx, ms, fn),
      every: (ms, fn) => {
        ticks.push({ ms, fn })
        return tasks.every()
      },
    },
    notify() {},
  }
  const tick = (ms: number) => {
    for (const t of ticks) if (t.ms === ms) t.fn(cx)
  }

  return { cx, failures, tick }
}

function fillPool(tasks: HostTasks, leave = 0): () => void {
  const taken = 1024 - leave - tasks.outstanding
  tasks.outstanding += taken
  return () => {
    tasks.outstanding -= taken
  }
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0))

test('a session read Herdr refuses to start throws nothing and leaves the next read free to start', async () => {
  const tasks = new HostTasks()
  const { cx } = contextOn(tasks)
  const reads: string[] = []
  const place = {
    machine: null,
    appHome: () => '/home',
    read: async (sessionId: string) => {
      reads.push(sessionId)
      return { is: 'unchanged' as const }
    },
  } as unknown as Place
  const look = {
    sessionId: 's1',
    place,
    reads: new ReadGate(),
    read: null,
    unreachable: null,
    took: async (_held: Held, _cx: TaskContext) => {},
  }
  const free = fillPool(tasks)
  loadSession(look, 's1', cx, false)
  free()
  loadSession(look, 's1', cx, false)
  await settle()
  expect(reads).toEqual(['s1'])
})

test('a list edge read Herdr refuses to start or to wait for leaves the next one free to start', async () => {
  const { ListScroll } = await import('../src/paint-list')
  for (const leave of [0, 1]) {
    const tasks = new HostTasks()
    const { cx } = contextOn(tasks)
    const scroll = new ListScroll()
    const free = fillPool(tasks, leave)
    scroll.watch(cx, 'needsYou')
    free()
    await settle()
    scroll.watch(cx, 'needsYou')
    await settle()
    expect(scroll.edgesAt('needsYou')).toEqual({ isAbove: false, isBelow: false })
  }
})

test('a Codex daemon ask Herdr refuses to start or to run leaves the next draw free to ask again', async () => {
  const tasks = new HostTasks()
  const { cx } = contextOn(tasks)
  let asks = 0
  const run = ((_args: string[]) => {
    asks += 1
    if (asks === 1) throw new Error('exec exceeded the per-runtime outstanding host task limit of 1024')
    return Promise.resolve({ code: 0, stdout: '', stderr: '' })
  }) as Run
  const answers = new CodexDaemonAnswers(run)
  const cli = { pid: 200, argv: ['codex'] }
  const free = fillPool(tasks)
  expect(answers.isOn(cli, Date.now(), cx)).toBeNull()
  free()
  answers.isOn(cli, Date.now(), cx)
  await settle()
  expect(asks).toBe(1)
  answers.isOn(cli, Date.now(), cx)
  await settle()
  expect(asks).toBe(2)
  expect(answers.isOn(cli, Date.now(), cx)).toBe(false)
})

test('the session folder watch goes on after Herdr refuses its watch, and starts again after Herdr refuses its wait', async () => {
  const tasks = new HostTasks()
  const { cx, tick } = contextOn(tasks)
  const watches: ((e: Error) => void)[] = []
  const watchFolder = (_path: string): Promise<readonly string[]> => {
    if (watches.length === 0) {
      watches.push(() => {})
      throw new Error('watchFolder exceeded the per-runtime outstanding host task limit of 1024')
    }
    return new Promise((_resolve, reject) => watches.push(reject))
  }
  const look = {
    sessionId: null,
    place: { machine: null },
    load() {},
    isOnScreen: () => true,
    viewCache: { prepare() {} },
    checkLook: async () => {},
    scroll: null,
  }
  startBackground(look, { isChecking: () => false, appHome: () => '/home', watchFolder }, cx)
  await settle()
  expect(watches.length).toBe(2)
  const free = fillPool(tasks)
  watches[1]?.(new Error('no folder'))
  await settle()
  free()
  tick(REREAD_MS)
  await settle()
  expect(watches.length).toBe(3)
})

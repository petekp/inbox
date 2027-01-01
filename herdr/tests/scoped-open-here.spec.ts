import { afterEach, expect, setSystemTime, test } from 'bun:test'

import { FOLD_QUIET_MS, SETTLED_MS } from '../../core/view/timing'
import type { ListInput } from '../../core/view/timing'
import type { LocalResult } from '../../types'
import { GIVE_UP_MS, NEVER_STARTED, START_BY_MS } from '../src/out'
import { PressQueue } from '../src/press-queue'
import type { HereEffect } from '../src/run-here'
import { dropPassed, isRunningHere, openHere } from '../src/scoped-open-here'
import type { ScopeContext } from '../src/scope-context'
import { fakeIo, opts, rowId, target, view } from './queue-fixtures'

const KEY = `scoped:s1/${rowId}`
const press = { action: 'step', id: rowId, step: 0, label: 'Open plan' } as const
const opens: HereEffect[] = [{ kind: 'open', target: 'https://example.com/plan', name: 'the plan' }]
const openFile: HereEffect[] = [{ kind: 'open', target: '/work/plan.md', name: 'plan.md' }]

const NOW = 1_800_000_000_000

afterEach(() => {
  setSystemTime()
})

type Opening = (error: string | null) => void

function listOn(queue: PressQueue, machine: string | null = null, effects = opens) {
  const results = new Map<string, LocalResult>()
  const timers: { ms: number; run: (cx: ScopeContext) => void }[] = []
  const sleeps: { ms: number; wake: () => void }[] = []
  const draws = { count: 0 }
  const use: { listInput: ListInput | null } = { listInput: null }
  const running: Opening[] = []
  const calls = { here: 0, there: 0 }
  const cx = {
    notify: () => void draws.count++,
    sleep: (ms: number) => new Promise<void>(wake => sleeps.push({ ms, wake })),
    timer: {
      after: (ms: number, run: (cx: ScopeContext) => void) => {
        timers.push({ ms, run })
        return { cancel: () => {} }
      },
    },
  } as unknown as ScopeContext
  const opening = (where: keyof typeof calls) => () => {
    calls[where] += 1
    return new Promise<{ code: number; stdout: string; stderr: string }>(done =>
      running.push(error => done({ code: error === null ? 0 : 1, stdout: '', stderr: error ?? '' })),
    )
  }
  const io = {
    machine,
    run: opening('here'),
    runThere: opening('there'),
    home: '/home',
    projectFolder: null,
    fetch: async ({ stillRunning }: { stillRunning: (withinMs: number) => void }) => {
      stillRunning(60_000)
      const { code, stderr } = await opening('there')()
      return code === 0 ? { path: '/home/copy/plan.md' } : { why: stderr }
    },
    copy: () => {},
  }
  const open = () =>
    openHere(results, KEY, press, effects, {
      entry: { queue, view },
      cx,
      ioOf: () => io,
      listInput: () => use.listInput,
      start: body => {
        void body(cx)
        return true
      },
    })
  const pass = (ms: number) => timers.filter(t => t.ms === ms).forEach(t => t.run(cx))
  const passLater = () => timers.at(-1)?.run(cx)
  const end = async (error: string | null) => {
    running.shift()?.(error)
    await new Promise(done => setTimeout(done, 0))
  }
  const shown = () => {
    dropPassed(results)
    return results.get(KEY)
  }

  return { open, pass, passLater, end, shown, calls, sleeps, draws, use }
}

test('an open whose task Herdr stopped midway gives its button back at the give-up time, and its late result still shows', async () => {
  const list = listOn(new PressQueue(fakeIo().io))
  expect(list.open()).toBe(true)
  expect(isRunningHere(list.shown(), 'step-0')).toBe(true)
  list.pass(START_BY_MS)
  expect(list.open()).toBe(false)

  list.pass(GIVE_UP_MS)
  expect(list.shown()).toMatchObject({ state: 'failed', parts: [{ error: 'it did not finish within 15 seconds' }] })
  expect(isRunningHere(list.shown(), 'step-0')).toBe(false)
  await list.end(null)
  expect(list.shown()?.state).toBe('done')
})

test('the result of an open stays while the person uses the list, and is drawn away once they stop', async () => {
  setSystemTime(NOW)
  const list = listOn(new PressQueue(fakeIo().io))
  list.open()
  await list.end(null)
  const wake = async (at: number) => {
    setSystemTime(at)
    list.sleeps.at(-1)?.wake()
    await new Promise(done => setTimeout(done, 0))
  }
  const drawn = list.draws.count
  list.use.listInput = { since: NOW + 4_000, last: NOW + SETTLED_MS - 100 }
  await wake(NOW + SETTLED_MS)
  expect(list.sleeps.map(s => s.ms)).toEqual([SETTLED_MS, FOLD_QUIET_MS - 100])
  expect(list.draws.count).toBe(drawn)

  await wake(NOW + SETTLED_MS + FOLD_QUIET_MS - 100)
  expect(list.sleeps).toHaveLength(2)
  expect(list.draws.count).toBe(drawn + 1)
})

test('a failed open on one list goes once the same open works from another, and stays when that one fails too', async () => {
  const queue = new PressQueue(fakeIo().io)
  const [all, coordinator] = [listOn(queue), listOn(queue)]
  all.open()
  await all.end('no browser')
  expect(all.shown()?.state).toBe('failed')

  coordinator.open()
  await coordinator.end('no browser')
  expect(all.shown()?.state).toBe('failed')

  coordinator.open()
  await coordinator.end(null)
  expect(all.shown()).toBeUndefined()
  expect(coordinator.shown()?.state).toBe('done')
})

test('a failed open on the session page goes once the same open works from a list', async () => {
  const queue = new PressQueue(fakeIo().io)
  const sent = queue.send(target, press, { ...opts('Open plan', 'local', 1), effects: opens })
  if (sent.is !== 'sent') throw new Error('The open was refused.')
  await sent.finish(
    async () => {
      throw new Error('no browser')
    },
    () => undefined,
  )
  expect(queue.lines[rowId]?.tone).toBe('error')

  const all = listOn(queue)
  all.open()
  await all.end(null)
  expect(queue.lines[rowId]).toBeUndefined()
})

test('a message that was not sent keeps its words above an open that is refused after it', () => {
  const queue = new PressQueue(fakeIo().io)
  queue.send({ ...target, isNotTakingPresses: true }, { action: 'discuss', id: rowId }, opts('Discuss', 'talk', 1))
  const unsent = queue.lines[rowId]?.text
  if (!unsent) throw new Error('The refused press left no line.')
  queue.send(target, press, { ...opts('Open plan', 'local', 2), effects: opens })
  queue.send(target, press, { ...opts('Open plan', 'local', 3), effects: opens })
  expect(queue.lines[rowId]).toMatchObject({ isOpen: true, above: { text: unsent } })
})

test('a link of a session on another computer opens on this one', async () => {
  const list = listOn(new PressQueue(fakeIo().io), 'box-2')
  list.open()
  await list.end(null)
  expect(list.calls).toEqual({ here: 1, there: 0 })
  expect(list.shown()?.state).toBe('done')
})

test('a file still coming from another computer keeps its button out past the give-up time, until its step is overdue', async () => {
  const list = listOn(new PressQueue(fakeIo().io), 'box-2', openFile)
  list.open()
  list.pass(GIVE_UP_MS)
  expect(isRunningHere(list.shown(), 'step-0')).toBe(true)
  list.passLater()
  expect(list.shown()?.parts[0]?.error).toMatch(/^it did not finish within \d+ seconds$/)
  await list.end("box-2 can't be reached")
  expect(list.shown()?.parts[0]?.error).toBe("box-2 can't be reached")
})

test('opens that ran for minutes reach the host as made when they ended, so it still takes them', async () => {
  const { io, files, clock } = fakeIo()
  const queue = new PressQueue(io)
  const sent = queue.send(target, press, { ...opts('Open plan', 'local', 1), effects: openFile })
  if (sent.is !== 'sent') throw new Error('The open was refused.')
  await sent.finish(
    async (_effects, pending): Promise<LocalResult> => {
      clock.now += 5 * 60_000
      return { ...pending, state: 'done' }
    },
    () => undefined,
  )
  expect([...files.values()].map(text => JSON.parse(text).pressedAt)).toEqual([clock.now])
})

test('a message Herdr never started says so though an open was pressed on its row after it', () => {
  const queue = new PressQueue(fakeIo().io)
  const discuss = { action: 'discuss', id: rowId } as const
  const newestBefore = queue.newestLike(discuss)
  queue.send(target, discuss, opts('Discuss', 'talk', 1))
  queue.send(target, press, { ...opts('Open plan', 'local', 2), effects: opens })
  const end = queue.endUnstarted({
    sender: 'session',
    uiPressId: 1,
    press: discuss,
    kind: 'talk',
    isTaken: true,
    newestBefore,
  })
  expect(end).toBe('not-sent')
})

function neverStart(queue: PressQueue, uiPressId: number) {
  const newestBefore = queue.newestLike(press)
  return queue.endUnstarted({ sender: 'session', uiPressId, press, kind: 'local', isTaken: false, newestBefore })
}

test('an open Herdr never started leaves its row once the same open works', async () => {
  const queue = new PressQueue(fakeIo().io)
  expect(neverStart(queue, 1)).toBe('not-sent')
  expect(queue.lines[rowId]).toMatchObject({ source: { is: 'notSent', reason: NEVER_STARTED }, isOpen: true })
  queue.send(target, press, { ...opts('Open plan', 'local', 2), effects: opens })
  expect(queue.lines[rowId]).toBeUndefined()

  neverStart(queue, 3)
  const all = listOn(queue)
  all.open()
  await all.end(null)
  expect(queue.lines[rowId]).toBeUndefined()
})

test('a message that was not sent keeps its reason above an open Herdr never started, and once that open works', () => {
  const queue = new PressQueue(fakeIo().io)
  queue.send({ ...target, isNotTakingPresses: true }, { action: 'discuss', id: rowId }, opts('Discuss', 'talk', 1))
  const unsent = queue.lines[rowId]?.text
  if (!unsent) throw new Error('The refused press left no line.')
  neverStart(queue, 2)
  expect(queue.lines[rowId]).toMatchObject({ isOpen: true, above: { text: unsent } })
  queue.send(target, press, { ...opts('Open plan', 'local', 3), effects: opens })
  expect(queue.lines[rowId]?.text).toBe(unsent)
})

test('a message that was not sent keeps its words above an open on its row, until the next message', async () => {
  const queue = new PressQueue(fakeIo().io)
  const discuss = { action: 'discuss', id: rowId } as const
  const notTaking = { ...target, isNotTakingPresses: true }
  queue.send(notTaking, discuss, opts('Discuss', 'talk', 1))
  const unsent = queue.lines[rowId]?.text
  if (!unsent) throw new Error('The refused press left no line.')
  expect(unsent).toStartWith('Not sent: ')

  const opened = queue.send(notTaking, press, { ...opts('Open plan', 'local', 2), effects: opens })
  if (opened.is !== 'sent') throw new Error('The open was refused.')
  await opened.finish(
    async (_effects, pending): Promise<LocalResult> => ({ ...pending, state: 'done' }),
    () => undefined,
  )
  expect(queue.lines[rowId]).toMatchObject({ source: { is: 'local' }, above: { text: unsent } })
  queue.send(target, discuss, opts('Discuss', 'talk', 3))
  expect(queue.lines[rowId]).toBeUndefined()
})

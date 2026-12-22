import { expect, test } from 'bun:test'

import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { pressFile } from '../../core/remote/herdr-press-file'
import { rowVersion } from '../../core/domain/preconditions'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { emptySession } from '../../core/view/session-files'
import { SETTLED_MS } from '../../core/view/timing'
import type { LastAction, Session } from '../../types'
import type { Block } from '../src/blocks'
import { placesOn } from '../src/place'
import { GIVE_UP_MS } from '../src/out'
import { ScopeController } from '../src/scope-controller'
import { NO_WAIT } from './host-tasks'
import { finishedDraw } from './finished-draw'

const now = 1_700_000_000_000

function stopped(at: number, last: LastAction | null = null, isStopped = true): Session {
  const s = emptySession()
  return {
    ...s,
    stop: isStopped
      ? {
          kind: 'api-error',
          apiError: { cause: 'overloaded', text: null },
          detail: 'overloaded_error',
          resets: null,
          at,
        }
      : null,
    lastActions: last ? { session: last } : {},
    presence: { ...s.presence, turnsStarted: isStopped ? 0 : 1 },
  }
}

const handled = (s: Session, pressId: string): Session => ({
  ...s,
  lastHerdrPress: { id: pressId, outcome: 'applied' },
})

const resumed = (delivery: LastAction['delivery']): LastAction => ({
  kind: 'handoff',
  action: 'resume',
  text: 'Resume',
  at: now + 10,
  turnsStarted: 0,
  delivery,
})

function envelope(id: string, session: Session, takesResume = true): string {
  const remoteActions = REMOTE_ACTIONS.filter(a => takesResume || a !== 'resume')
  return JSON.stringify(
    herdrEnvelope(
      { host: 'claude-code', agent: 'Claude', sessionId: id, terminal: `t-${id}`, writtenAt: now, remoteActions },
      session,
    ),
  )
}

const headingOf = (blocks: Block[]) => {
  const heading = blocks.find(b => b.id === 'scoped-group-api-error-stops')
  if (heading?.kind !== 'heading') throw new Error('expected the API error group heading')
  return heading
}

test('Resume all resumes every stopped session in the All scope and reports each outcome in place', async () => {
  const files = new Map([
    ['/app/inbox/sessions/s-a.json', envelope('s-a', stopped(now - 3000))],
    ['/app/inbox/sessions/s-b.json', envelope('s-b', stopped(now - 2000))],
    ['/app/inbox/sessions/s-old.json', envelope('s-old', stopped(now - 1000), false)],
  ])
  const writes: { path: string; text: string }[] = []
  const calls = {
    appHome: () => '/app',
    home: () => '/home',
    readTextFile: async (path: string) => files.get(path) ?? null,
    writeTextFile: async () => null,
    exec: async () => ({ code: 0, stdout: '', stderr: '' }),
    hc: async () => ({ code: 0, stdout: '', stderr: '' }),
  }
  const io = {
    now: () => now,
    random: () => 0.25,
    write: async (path: string, text: string) => {
      writes.push({ path, text })
      return null
    },
    isGone: async () => false,
    claim: async () => true,
    wake: async () => undefined,
  }
  type TestCx = {
    notify(): void
    sleep(ms: number): Promise<unknown>
    spawn(fn: (c: TestCx) => Promise<void>): void
    timer: { every: () => { cancel(): void }; after: () => { cancel(): void } }
  }
  const tasks: Promise<void>[] = []
  const cx: TestCx = {
    notify() {},
    sleep: async () => undefined,
    spawn(fn) {
      tasks.push(fn(cx))
    },
    timer: { every: () => ({ cancel() {} }), after: () => ({ cancel() {} }) },
  }
  const controller = new ScopeController(placesOn(calls, io, () => io))
  controller.init({ scope: 'all' }, false, () => true, cx)
  controller.syncTerminals(
    ['s-a', 's-b', 's-old'].map(id => ({
      address: `t-${id}`,
      labels: { [SESSION_LABEL]: id, [HOME_LABEL]: '/app', 'inbox.title': id },
      program: { name: 'Claude Code', shell: false },
      state: 'live',
      report: { app: 'claude-code' },
    })),
    false,
    cx,
    now,
  )
  await controller.provider.refresh(NO_WAIT, false, now)

  const ready = headingOf(finishedDraw(controller, null, now).blocks)
  expect(ready.text).toBe('Stopped by an API error')
  expect(ready.count).toBe(3)
  expect(ready.buttons.map(b => [b.label, b.isOut])).toEqual([['Resume 2', false]])

  const resumeAll = ready.buttons[0]
  if (!resumeAll) throw new Error('expected Resume all')
  controller.handleButton(resumeAll, cx)
  expect(headingOf(finishedDraw(controller, null, now).blocks).buttons.map(b => [b.label, b.isOut])).toEqual([
    ['Resuming 2…', true],
  ])
  await Promise.all(tasks)

  controller.setScope({ kind: 'fleet', rootKey: 'herdr:local:s-old' }, cx)
  const otherGroup = headingOf(finishedDraw(controller, null, now).blocks)
  expect(otherGroup.result).toBeUndefined()
  expect(otherGroup.buttons).toEqual([])
  controller.setScope({ kind: 'all' }, cx)
  await Promise.all(tasks)

  const presses = writes.flatMap(w => {
    const parsed = pressFile(w.text)
    return parsed.ok && 'press' in parsed.file
      ? [
          {
            id: parsed.file.id,
            path: w.path,
            press: parsed.file.press,
            when: 'when' in parsed.file ? parsed.file.when : undefined,
          },
        ]
      : []
  })
  expect(presses.map(p => p.path.split('/').at(-2))).toEqual(['s-a', 's-b'])
  expect(presses.every(p => p.press.action === 'resume')).toBe(true)
  expect(presses.map(p => p.when?.find(c => c.kind === 'row-version'))).toEqual([
    { kind: 'row-version', row: 'session', version: rowVersion(stopped(now - 3000), 'session') },
    { kind: 'row-version', row: 'session', version: rowVersion(stopped(now - 2000), 'session') },
  ])
  expect(headingOf(finishedDraw(controller, null, now).blocks).buttons.map(b => b.label)).toEqual(['Resuming 2…'])

  const [pressA, pressB] = presses
  if (!pressA || !pressB) throw new Error('expected a Resume press for each session')
  files.set(
    '/app/inbox/sessions/s-a.json',
    envelope('s-a', handled(stopped(now - 3000, resumed({ state: 'arrived' }), false), pressA.id)),
  )
  files.set(
    '/app/inbox/sessions/s-b.json',
    envelope(
      's-b',
      handled(stopped(now - 2000, resumed({ state: 'failed', reason: 'The terminal closed.' })), pressB.id),
    ),
  )
  const later = now + 2000
  await controller.provider.refresh(NO_WAIT, false, later)
  const settled = finishedDraw(controller, null, later)
  const result = headingOf(settled.blocks)
  expect(result.count).toBe(2)
  expect(result.buttons).toEqual([])
  expect(result.result).toEqual([
    { text: '✓ Resumed 1', tone: 'done' },
    { text: '1 failed', tone: 'error' },
  ])
  const failedRow = settled.blocks.find(b => b.id === 'scoped:herdr:local:s-b/session')
  expect(failedRow?.kind === 'row' ? failedRow.feedback : null).toMatchObject({
    text: 'Not sent: The terminal closed.',
    tone: 'error',
  })
  expect(settled.wakeAt).toBe(later + SETTLED_MS)

  const after = headingOf(finishedDraw(controller, null, later + SETTLED_MS).blocks)
  expect(after.result).toBeUndefined()
  expect(after.buttons.map(b => [b.label, b.isOut])).toEqual([['Resume 1', false]])

  const again = after.buttons[0]
  if (!again) throw new Error('expected Resume all again')
  controller.handleButton(again, cx)
  await Promise.all(tasks)
  const pressAgain = pressFile(writes.at(-1)?.text ?? '')
  if (!pressAgain.ok) throw new Error('expected the second Resume’s press file')
  files.set(
    '/app/inbox/sessions/s-b.json',
    envelope('s-b', handled(stopped(now - 2000, resumed({ state: 'arrived' }), false), pressAgain.file.id)),
  )
  files.set('/app/inbox/sessions/s-old.json', envelope('s-old', stopped(now - 1000, null, false), false))
  const last = later + SETTLED_MS + 1000
  await controller.provider.refresh(NO_WAIT, false, last)
  const allResumed = headingOf(finishedDraw(controller, null, last).blocks)
  expect(allResumed.count).toBeNull()
  expect(allResumed.buttons).toEqual([])
  expect(allResumed.result).toEqual([{ text: '✓ Resumed 1', tone: 'done' }])
  const gone = finishedDraw(controller, null, last + SETTLED_MS).blocks
  expect(gone.some(b => b.id === 'scoped-group-api-error-stops')).toBe(false)
})

test('Resume all counts a Resume its host took but never recorded as not confirmed, not failed', async () => {
  const files = new Map([['/app/inbox/sessions/s-a.json', envelope('s-a', stopped(now - 3000))]])
  const calls = {
    appHome: () => '/app',
    home: () => '/home',
    readTextFile: async (path: string) => files.get(path) ?? null,
    writeTextFile: async () => null,
    exec: async () => ({ code: 0, stdout: '', stderr: '' }),
    hc: async () => ({ code: 0, stdout: '', stderr: '' }),
  }
  let clock = now
  const io = {
    now: () => clock,
    random: () => 0.25,
    write: async () => null,
    isGone: async () => true,
    claim: async () => true,
    wake: async () => undefined,
  }
  type TestCx = {
    notify(): void
    sleep(ms: number): Promise<unknown>
    spawn(fn: (c: TestCx) => Promise<void>): void
    timer: { every: () => { cancel(): void }; after: () => { cancel(): void } }
  }
  const tasks: Promise<void>[] = []
  const cx: TestCx = {
    notify() {},
    sleep: async () => undefined,
    spawn(fn) {
      tasks.push(fn(cx))
    },
    timer: { every: () => ({ cancel() {} }), after: () => ({ cancel() {} }) },
  }
  const controller = new ScopeController(placesOn(calls, io, () => io))
  controller.init({ scope: 'all' }, false, () => true, cx)
  controller.syncTerminals(
    [
      {
        address: 't-s-a',
        labels: { [SESSION_LABEL]: 's-a', [HOME_LABEL]: '/app' },
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
    ],
    false,
    cx,
    now,
  )
  await controller.provider.refresh(NO_WAIT, false, now)
  const resumeAll = headingOf(finishedDraw(controller, null, now).blocks).buttons[0]
  if (!resumeAll) throw new Error('expected Resume all')
  controller.handleButton(resumeAll, cx)
  await Promise.all(tasks)

  const givenUp = now + GIVE_UP_MS + 1000
  clock = givenUp
  await controller.provider.refresh(NO_WAIT, false, givenUp)
  expect(headingOf(finishedDraw(controller, null, givenUp).blocks).result).toEqual([
    { text: '1 not confirmed', tone: 'muted' },
  ])
})

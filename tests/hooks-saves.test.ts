import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { Session } from '../types'
import { w, world } from './hooks-world'
import { SAVED_SESSION, promptIn } from './hooks-helpers'
import { changeSaved, readRemoteState, readSettled, save, type SaveEngine } from '../hooks/mod/mod-saves'
import { emptySession } from '../core/view/session-files'

test('tool calls during a turn leave the saved session alone, and the turn’s update saves it', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  let saves = 0
  w.storeSetHold = async key => {
    if (key === 's:session-1') saves++
  }

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.start({ text: 'add a greeting cli', turnId: 't1' })
  await clock.settle()
  const savesAtStart = saves
  for (const command of ['ls', 'cat package.json', 'npm test'])
    await $.tool.call({ tool: 'Bash', command, description: command } as never)
  await clock.settle()
  expect(saves).toBe(savesAtStart)

  await $.turn.complete({ answer: 'Plan ready.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  expect(saves).toBeGreaterThan(savesAtStart)
  expect(JSON.parse(w.stored.get('s:session-1')!).presence.turnsApplied).toBe(1)
})

test('a failed first save keeps the prior saved session intact', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  const prior = JSON.stringify(SAVED_SESSION)
  w.stored.set('s:session-1', prior)
  w.storeSetRefusal = 'store unavailable'
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'new request', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'New reply.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  expect(w.stored.get('s:session-1')).toBe(prior)
})

test('a save that meets a held store lock waits, and the turn’s update still lands', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  let session: Pick<Session, 'ledger'> | null = null
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    session = e.value as never
    return next(e)
  })
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await clock.settle()
  w.storeSetLockHeld = 1
  const completing = $.turn.complete({
    answer: 'Plan ready.',
    durationMs: 5,
    isAborted: false,
    turnId: 't1',
    reason: 'answer',
  })
  await clock.advance(5_000)
  await completing
  await clock.settle()

  const asks = ['Use Node or Python?', 'Name the command greet?']
  expect(w.storeSetLockHeld).toBe(0)
  expect(session!.ledger.items.map(i => i.ask)).toEqual(asks)
  expect((JSON.parse(w.stored.get('s:session-1')!) as Session).ledger.items.map(i => i.ask)).toEqual(asks)
  expect(w.logged).toEqual([])
})

test('when the store lock stays held, the update still shows and the next save writes it', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  let session: Pick<Session, 'ledger'> | null = null
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    session = e.value as never
    return next(e)
  })
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await clock.settle()
  const before = w.stored.get('s:session-1')
  w.storeSetLockHeld = Infinity
  const completing = $.turn.complete({
    answer: 'Plan ready.',
    durationMs: 5,
    isAborted: false,
    turnId: 't1',
    reason: 'answer',
  })
  await clock.advance(60_000)
  await completing
  await clock.settle()

  const asks = ['Use Node or Python?', 'Name the command greet?']
  expect(session!.ledger.items.map(i => i.ask)).toEqual(asks)
  expect(w.stored.get('s:session-1')).toBe(before)
  expect(w.logged.length).toBeGreaterThan(0)
  expect(w.logged.every(line => line.includes('Lock file is already being held'))).toBe(true)

  w.storeSetLockHeld = 0
  w.ledgerReply = 'NONE'
  await $.prompt.submit({ text: 'go on', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Done.', durationMs: 5, isAborted: false, turnId: 't2', reason: 'answer' })
  await clock.settle()
  expect((JSON.parse(w.stored.get('s:session-1')!) as Session).ledger.items.map(i => i.ask)).toEqual(asks)
})

async function heldStatusAfterClear(
  $: Parameters<typeof world>[0],
  on: Parameters<typeof world>[1],
  heads = ['Adding a greeting CLI'],
  locks: 'the store' | 'session-1' = 'the store',
) {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  let session: Pick<Session, 'ledger'> | null = null
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    session = e.value as never
    return next(e)
  })
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  let release: () => void = () => undefined
  w.statusHold = new Promise<void>(resolve => (release = resolve))
  w.statusReply = heads.map(head => `HEAD: ${head} | Building a CLI that greets by name`)
  for (const [n, head] of heads.entries()) {
    await $.prompt.submit({ text: head, wait: false, origin: { kind: 'composer' } })
    await $.turn.complete({ answer: 'Noted.', durationMs: 5, isAborted: false, turnId: `t${n}`, reason: 'answer' })
    await clock.settle()
  }
  await $.session.end({ reason: 'clear', sessionId: 'session-1', resume: { id: 'session-1' } })
  await promptIn($, 'session-2')
  await clock.settle()
  if (locks === 'the store') w.isStoreLocked = true
  else w.storeLockedKey = 's:session-1'
  release()
  await clock.advance(3_000)
  const unlock = () => {
    w.isStoreLocked = false
    w.storeLockedKey = undefined
  }

  return { clock, unlock, drawn: () => session!, savedHead: () => storedHead('s:session-1') }
}

const storedHead = (key: string) => JSON.parse(w.stored.get(key) ?? '{}').ledger?.overview?.head?.title

test('a write to a conversation off screen that meets a held lock lands in the background, and drawn saves go on meanwhile', async ($, on) => {
  const { clock, unlock, savedHead } = await heldStatusAfterClear($, on, undefined, 'session-1')
  expect(savedHead()).toBeUndefined()
  expect(w.logged.filter(line => line.includes('session-1 waits for the store lock'))).toHaveLength(1)

  w.ledgerReply = 'NEW: do | - | Water the plants | - | -'
  await $.prompt.submit({ text: 'water the plants', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Noted.', durationMs: 5, isAborted: false, turnId: 't2', reason: 'answer' })
  await clock.settle()
  expect(JSON.parse(w.stored.get('s:session-2')!).ledger.items.map((i: { ask: string }) => i.ask)).toEqual([
    'Water the plants',
  ])
  expect(savedHead()).toBeUndefined()

  unlock()
  await clock.advance(10_000)
  await clock.settle()
  expect(savedHead()).toBe('Adding a greeting CLI')
})

test('a later write to a conversation whose write is held runs after it, and both land in order', async ($, on) => {
  const { clock, unlock, savedHead } = await heldStatusAfterClear($, on, [
    'Adding a greeting CLI',
    'Naming the command',
  ])
  await clock.advance(3_000)
  expect(w.statusPrompts).toHaveLength(2)
  expect(w.statusPrompts[1]).toContain('<head>\nAdding a greeting CLI |')
  expect(savedHead()).toBeUndefined()

  unlock()
  await clock.advance(10_000)
  await clock.settle()
  expect(savedHead()).toBe('Naming the command')
})

test('resuming a conversation whose write is held shows that write, and it lands before any drawn save does', async ($, on) => {
  const { clock, unlock, drawn, savedHead } = await heldStatusAfterClear($, on)
  await $.session.end({ reason: 'resume', sessionId: 'session-2', resume: { id: 'session-2' } })
  const resuming = promptIn($, 'session-1')
  await clock.settle()
  expect(drawn().ledger.overview?.head?.title).toBe('Adding a greeting CLI')

  unlock()
  await clock.advance(10_000)
  await clock.settle()
  await resuming
  expect(savedHead()).toBe('Adding a greeting CLI')

  w.ledgerReply = 'NEW: do | - | Water the plants | - | -'
  await $.prompt.submit({ text: 'water the plants', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Noted.', durationMs: 5, isAborted: false, turnId: 't9', reason: 'answer' })
  await clock.advance(10_000)
  await clock.settle()
  const saved = JSON.parse(w.stored.get('s:session-1')!) as Session
  expect(saved.ledger.items.map(i => i.ask)).toContain('Water the plants')
  expect(saved.ledger.overview?.head?.title).toBe('Adding a greeting CLI')
})

test('a held session never lands over a newer save of its conversation', async ($, on) => {
  const { clock, unlock, savedHead } = await heldStatusAfterClear($, on)
  const newer = { ...JSON.parse(w.stored.get('s:session-1')!), savedAt: 2_000_000 }
  w.stored.set('s:session-1', JSON.stringify(newer))

  unlock()
  await clock.advance(10_000)
  await clock.settle()
  expect(JSON.parse(w.stored.get('s:session-1')!).savedAt).toBe(2_000_000)
  expect(savedHead()).toBeUndefined()
  expect(w.logged.filter(line => line.includes('dropped the held session session-1'))).toHaveLength(1)
})

test('a held write that cannot land within the cap is dropped and logged', async ($, on) => {
  const { clock, unlock, savedHead } = await heldStatusAfterClear($, on)
  await clock.advance(11 * 60_000)
  expect(w.logged.filter(line => line.includes('session-1 failed after 10 minutes'))).toHaveLength(1)

  unlock()
  await clock.advance(60_000)
  await clock.settle()
  expect(savedHead()).toBeUndefined()
})

function fakeSaves(id: string) {
  const store = new Map<string, unknown>([[`s:${id}`, SAVED_SESSION]])
  const timers: { fn: () => void; isLive: boolean }[] = []
  const fake = {
    isLocked: true,
    sets: 0,
    readableGets: Infinity,
    gate: null as { reached: () => void; open: Promise<void> } | null,
    storedNextId: () => (store.get(`s:${id}`) as Session).ledger.nextId,
    liveTimers: () => timers.filter(t => t.isLive),
    fire: () => {
      const [timer] = fake.liveTimers()
      timer!.isLive = false
      timer!.fn()
    },
    engine: {
      store: {
        get: async (key: string) => {
          if (fake.readableGets-- <= 0) throw new Error('the store could not be read')
          return store.get(key)
        },
        set: async (key: string, value: unknown) => {
          fake.sets++
          if (fake.isLocked) throw new Error('Lock file is already being held')
          const gate = fake.gate
          fake.gate = null
          gate?.reached()
          await gate?.open
          store.set(key, JSON.parse(JSON.stringify(value)))
        },
        delete: async (key: string) => void store.delete(key),
        keys: async () => [...store.keys()],
        versions: async () => null,
      },
      sleep: async () => undefined,
      now: async () => 0,
      after: (_ms: number, fn: () => void) => {
        const timer = { fn, isLive: true }
        timers.push(timer)
        return { cancel: () => void (timer.isLive = false) }
      },
      log: () => undefined,
      runningSessions: async () => null,
    } satisfies SaveEngine,
  }
  return fake
}

const bumped = (s: Session): Session => ({ ...s, ledger: { ...s.ledger, nextId: s.ledger.nextId + 1 } })

test('a retry queued behind a write that landed and a newly held write leaves one retry timer', async () => {
  const f = fakeSaves('timers')
  await changeSaved(f.engine, 'timers', bumped)
  expect(f.liveTimers()).toHaveLength(1)
  f.isLocked = false
  let open: () => void = () => undefined
  let reached: () => void = () => undefined
  const isReached = new Promise<void>(resolve => (reached = resolve))
  f.gate = { reached, open: new Promise<void>(resolve => (open = resolve)) }
  const landing = changeSaved(f.engine, 'timers', bumped)
  const holding = changeSaved(f.engine, 'timers', bumped)
  await isReached
  f.fire()
  f.isLocked = true
  open()
  await Promise.all([landing, holding])
  await readSettled(f.engine, 'timers')
  expect(f.liveTimers()).toHaveLength(1)
})

test('a held change that makes a fresh id each run keeps one id for its caller, a read and the write that lands', async () => {
  const f = fakeSaves('ids')
  let runs = 0
  const stamped = (s: Session): Session => ({ ...s, ledger: { ...s.ledger, nextId: 100 + ++runs } })
  const { after } = await changeSaved(f.engine, 'ids', stamped)
  const read = await readSettled(f.engine, 'ids')
  f.isLocked = false
  f.fire()
  await readSettled(f.engine, 'ids')
  expect(read?.session?.ledger?.nextId).toBe(after.ledger.nextId)
  expect(f.storedNextId()).toBe(after.ledger.nextId)
})

test('a change to a held conversation that changes nothing writes nothing, and a change tries once', async () => {
  const f = fakeSaves('quiet')
  await changeSaved(f.engine, 'quiet', bumped)
  const setsWhenHeld = f.sets
  await changeSaved(f.engine, 'quiet', s => s)
  expect(f.sets).toBe(setsWhenHeld)
  await changeSaved(f.engine, 'quiet', bumped)
  expect(f.sets).toBe(setsWhenHeld + 1)
})

test('a write whose retry cannot read the store returns no session, not the one it could not write', async () => {
  const f = fakeSaves('unread')
  f.readableGets = 1
  const { after, unsaved } = await changeSaved(f.engine, 'unread', bumped)
  expect(after.ledger.items).toEqual([])
  expect(unsaved).toBe('unreadable')
})

test('an older write reports the failure of the newer save that replaced it', async () => {
  const owner = { id: 'refused', generation: 1 }
  const f = fakeSaves(owner.id)
  const latest = save(f.engine, owner, { ...emptySession(), revision: 2 })
  const older = save(f.engine, owner, { ...emptySession(), revision: 1 })
  expect(await Promise.all([latest, older])).toEqual(['locked', 'locked'])
})

test('session pruning uses saved time and retains records whose age cannot be read', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.stored.set('s:unknown', JSON.stringify({ savedAt: 'unknown', ledger: SAVED_SESSION.ledger }))
  for (let n = 3; n <= 41; n++)
    w.stored.set(`s:prior-${n}`, JSON.stringify({ savedAt: n, ledger: SAVED_SESSION.ledger }))
  w.stored.set('s:prior-1', JSON.stringify({ savedAt: 1, ledger: SAVED_SESSION.ledger }))
  w.stored.set('s:prior-2', JSON.stringify({ savedAt: 2, ledger: SAVED_SESSION.ledger }))

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'new request', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'New reply.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  expect(w.stored.has('s:prior-1')).toBe(false)
  expect(w.stored.has('s:prior-2')).toBe(false)
  expect(w.stored.has('s:prior-3')).toBe(true)
  expect(w.stored.has('s:unknown')).toBe(true)
  expect(w.stored.has('s:session-1')).toBe(true)
})

test('resuming a conversation waits for its ledger write committed before clear', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  let entered!: () => void
  let release!: () => void
  const afterWrite = new Promise<void>(resolve => (entered = resolve))
  const held = new Promise<void>(resolve => (release = resolve))
  on('state.set', { plugin: 'inbox', key: 'session' } as const, async (_$, e, next) => {
    const result = await next(e)
    if (e.value.ledger.findings.some((f: { title: string }) => f.title === 'Late finding')) {
      entered()
      await held
    }
    return result
  })
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'old request', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Old reply.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const adding = $.tool.call({
    tool: 'mcp__inbox__record',
    kind: 'finding',
    finding_kind: 'issue',
    title: 'Late finding',
    detail: 'Late detail.',
  })
  await afterWrite
  await $.session.end({ reason: 'clear', sessionId: 'session-1', resume: { id: 'session-1' } })
  await promptIn($, 'session-2')
  await clock.settle()
  await $.session.end({ reason: 'resume', sessionId: 'session-2', resume: { id: 'session-2' } })
  const resuming = promptIn($, 'session-1', 'continue here')
  await clock.settle()
  release()
  await Promise.all([resuming, adding])
  await clock.settle()
  const second = w.stored.get('s:session-2')
  if (!second) throw new Error('The second session was not saved')
  expect(JSON.parse(second).ledger.findings).toEqual([])
  expect(second).not.toContain('Late finding')
  expect(w.stored.get('s:session-1')).toContain('continue here')
  expect(
    JSON.parse(w.stored.get('s:session-1') ?? '{}').ledger.findings.map((f: { title: string }) => f.title),
  ).toContain('Late finding')
})

test('the latest committed ledger wins when an older write completes afterward', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  let entered!: () => void
  let release!: () => void
  const afterWrite = new Promise<void>(resolve => (entered = resolve))
  const held = new Promise<void>(resolve => (release = resolve))
  on('state.set', { plugin: 'inbox', key: 'session' } as const, async (_$, e, next) => {
    const result = await next(e)
    const titles = e.value.ledger.findings.map((f: { title: string }) => f.title)
    if (titles.includes('First finding') && !titles.includes('Second finding')) {
      entered()
      await held
    }
    return result
  })
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  const first = $.tool.call({
    tool: 'mcp__inbox__record',
    kind: 'finding',
    finding_kind: 'issue',
    title: 'First finding',
    detail: 'First.',
  })
  await afterWrite
  await $.tool.call({
    tool: 'mcp__inbox__record',
    kind: 'finding',
    finding_kind: 'issue',
    title: 'Second finding',
    detail: 'Second.',
  })
  release()
  await first
  await clock.settle()
  expect(
    JSON.parse(w.stored.get('s:session-1') ?? '{}').ledger.findings.map((f: { title: string }) => f.title),
  ).toEqual(['First finding', 'Second finding'])
})

test('readRemoteState publishes remoteHistoryAfter when log.commands is empty but log.floor > 0', async () => {
  const saved = { ...emptySession(), savedAt: 100 }
  const engine = {
    store: {
      get: async () => JSON.stringify(saved),
      set: async () => {},
    },
    commands: () => ({
      read: async () => ({ version: 1 as const, writtenAt: 500, floor: 1234, commands: {} }),
    }),
  } as unknown as SaveEngine
  const state = await readRemoteState(engine, 'session-1', saved, {})
  expect(state).toEqual({ receipts: {}, remoteHistoryAfter: 1234 })
})

test('an edit cannot write a held session over a save the store failed to read', async () => {
  const f = fakeSaves('held-read')
  await changeSaved(f.engine, 'held-read', bumped)
  f.isLocked = false
  f.readableGets = 0
  const before = f.storedNextId()
  expect((await changeSaved(f.engine, 'held-read', bumped)).unsaved).toBe('unreadable')
  expect(f.storedNextId()).toBe(before)
  f.readableGets = 2
  f.fire()
  await readSettled(f.engine, 'held-read')
  expect(f.storedNextId()).toBe(before + 1)
})

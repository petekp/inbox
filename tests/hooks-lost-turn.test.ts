import { expect, mock } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { lostTurn } from '../core/domain/presence'
import type { Session } from '../types'
import { isRunnerGone } from '../hooks/mod/mod-runner'
import { MACHINE, ownLookup, psCommand } from './hooks-world-files'
import { w, world } from './hooks-world'
import { BAND, PANE, promptIn } from './hooks-helpers'

async function startedTurn($: Engine, on: Parameters<typeof mock.clock>[0], { ownPid = 100 } = {}) {
  const clock = mock.clock(on, { now: 1_000_000_000 })
  world($, on, [])
  w.ownPid = ownPid
  let session: Session | null = null
  const saved: Session[] = []
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    session = e.value as never
    saved.push(e.value as never)
    return next(e)
  })
  const start = async () => {
    session = null
    await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
    await clock.settle()
  }
  const isLost = () => {
    if (!session) throw new Error('The session did not publish its state after starting')
    return lostTurn(session.presence) !== null
  }
  await start()
  await $.prompt.submit({ text: 'fix the parser', wait: false, origin: { kind: 'composer' } })
  await $.turn.start({ text: 'fix the parser', turnId: 't1' })
  await clock.settle()
  w.processAgeMs += 61_000
  await clock.advance(61_000)
  await $.tool.call({ tool: 'Bash', command: 'npm test', description: 'test' } as never)
  await clock.settle()
  const quit = async () => {
    await $.session.end({ reason: 'other', sessionId: 'session-1' } as never)
    await clock.settle()
  }

  return { clock, start, quit, isLost, read: () => session, saved }
}

function heldGit() {
  const held: (() => void)[] = []
  w.ghAnswers.push({
    match: argv => argv[0] === 'git',
    stdout: '',
    hold: () => new Promise<void>(resolve => held.push(resolve)),
  })

  return {
    isAsked: () => held.length > 0,
    release: () => {
      for (const resolve of held.splice(0)) resolve()
    },
  }
}

test('a turn whose Claude Code process ended reads as stopped at the time it was last active once the session opens again, until the next turn', async ($, on) => {
  const t = await startedTurn($, on)
  await t.quit()
  w.endedPids = [100]
  await t.start()
  expect(t.isLost()).toBe(true)
  expect(t.read()?.presence.activeTurn?.at).toBe(1_000_061_000)
  const pane = await $.ui.mount(PANE)
  const band = await $.ui.mount({ plugin: 'inbox', surface: 'terminal', ...BAND })
  for (const look of [pane, band]) {
    expect(await look.find({ text: /closed before it finished/ })).toBeDefined()
    expect(await look.find({ text: /Nothing needed|All caught up/ })).toBeUndefined()
    expect((await look.find({ key: 'resume' }))?.props.label).toBe('Resume')
  }

  await $.turn.start({ text: 'Continue', turnId: 't2' })
  await t.clock.settle()
  expect(t.isLost()).toBe(false)
})

test('a session opened while the process of its running turn still runs, or when ps cannot tell, says nothing', async ($, on) => {
  const t = await startedTurn($, on)
  await t.quit()
  await t.start()
  expect(t.isLost()).toBe(false)

  await $.turn.start({ text: 'go on', turnId: 't2' })
  await t.clock.settle()
  await t.quit()
  w.endedPids = [100]
  w.isPsMissing = true
  await t.start()
  expect(t.isLost()).toBe(false)
})

test('a turn whose pid another process took since reads as stopped', async ($, on) => {
  const t = await startedTurn($, on)
  await t.quit()
  await t.clock.advance(120_000)
  w.processAgeMs = 1_000
  await t.start()
  expect(t.isLost()).toBe(true)
})

for (const [when, ownPid] of [
  ['another process has the same session open', 200],
  ['its own process id cannot be read', 0],
] as const)
  test(`a turn started while ${when} says nothing once that other process ends`, async ($, on) => {
    const t = await startedTurn($, on, { ownPid })
    await t.quit()
    w.endedPids = [100]
    await t.start()
    expect(t.isLost()).toBe(false)
  })

test('Esc, then quitting, says nothing', async ($, on) => {
  const t = await startedTurn($, on)
  await $.turn.complete({ answer: '', durationMs: 5, isAborted: true, turnId: 't1', reason: 'aborted' })
  await t.clock.settle()
  await t.quit()
  w.endedPids = [100]
  await t.start()
  expect(t.isLost()).toBe(false)
})

for (const reason of ['answer', 'aborted'] as const)
  test(`quitting while git is still asked after a turn that ended with ${reason} says nothing`, async ($, on) => {
    const t = await startedTurn($, on)
    const git = heldGit()
    const answer = reason === 'answer' ? 'Done.' : ''
    const ending = $.turn.complete({ answer, durationMs: 5, isAborted: reason === 'aborted', turnId: 't1', reason })
    await t.clock.settle()
    expect(git.isAsked()).toBe(true)
    await t.quit()
    w.endedPids = [100]
    w.ghAnswers = []
    await t.start()
    expect(t.isLost()).toBe(false)
    git.release()
    await ending
  })

test('a turn an API error ended reads as stopped while git is still asked after it', async ($, on) => {
  const t = await startedTurn($, on)
  const git = heldGit()
  const savedBefore = t.saved.length
  const ending = $.turn.complete({ answer: '', durationMs: 5, isAborted: false, turnId: 't1', reason: 'error' })
  await t.clock.settle()
  expect(git.isAsked()).toBe(true)
  const ended = t.saved.slice(savedBefore).filter(s => !s.presence.isTurnRunning)
  expect(ended.length).toBeGreaterThan(0)
  expect(ended.every(s => s.stop?.kind === 'api-error')).toBe(true)
  const band = await $.ui.mount({ plugin: 'inbox', surface: 'terminal', ...BAND })
  expect(await band.find({ text: /Stopped/ })).toBeDefined()
  expect(await band.find({ text: /Nothing needed/ })).toBeUndefined()
  git.release()
  await ending
})

test('a process counts as ended only when it ran on this machine', async () => {
  const processes = { endedPids: [100], processAgeMs: 0 }
  const commands = {
    now: async () => 1_000_000_000,
    run: async (argv: readonly string[]) => ownLookup(argv, 1) ?? psCommand(argv, processes),
  }
  const isGone = (machine?: string) => isRunnerGone({ commands } as never, { pid: 100, startedAt: 1, machine })
  expect([await isGone(MACHINE), await isGone('other-mac'), await isGone()]).toEqual([true, false, false])
})

test('a reload in the middle of a turn says nothing', async ($, on) => {
  const t = await startedTurn($, on)
  await t.start()
  expect(t.isLost()).toBe(false)
})

for (const reason of ['clear', 'resume'] as const)
  test(`a session left by /${reason} in the middle of a turn says nothing, also after Claude Code quits`, async ($, on) => {
    const t = await startedTurn($, on)
    await $.session.end({ reason, sessionId: 'session-1', resume: { id: 'session-1' } })
    await promptIn($, 'session-2')
    await t.clock.settle()
    expect(t.isLost()).toBe(false)
    await t.quit()
    w.endedPids = [100]
    w.sessionId = 'session-1'
    await t.start()
    expect(t.isLost()).toBe(false)
  })

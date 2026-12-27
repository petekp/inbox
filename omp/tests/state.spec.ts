import { afterEach, expect, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { KEPT_SESSIONS } from '../../core/domain/ledger'
import { SESSION_VERSION } from '../../core/domain/session-version'
import { withCommandLog } from '../src/command-log'
import { exclusiveRun, pruneSessions, readState, statePath, statusCallsInOrder, updateState } from '../src/state'
import type { OmpState } from '../src/state'
import { freshUi } from '../../core/view/ui-controller-types'
import { OMP_LOOK } from '../src/panel'

const dirs: string[] = []
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'inbox-omp-state-'))
  dirs.push(dir)

  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const withTurns =
  (n: number) =>
  (s: OmpState): OmpState => ({
    ...s,
    presence: { ...s.presence, turnsStarted: n },
  })

test('a session nobody saved reads as a new one', async () => {
  const state = await readState(tempDir(), 's1')
  expect(state.sessionId).toBe('s1')
  expect(state.presence.turnsStarted).toBe(0)
})

test('concurrent updates run one after another and each sees the last one', async () => {
  const dir = tempDir()
  await Promise.all(
    Array.from({ length: 20 }, () =>
      updateState(dir, 's1', async s => {
        await new Promise(resolve => setTimeout(resolve, 1))

        return withTurns(s.presence.turnsStarted + 1)(s)
      }),
    ),
  )
  expect((await readState(dir, 's1')).presence.turnsStarted).toBe(20)
})

test('a failed update leaves the saved state and does not block the next one', async () => {
  const dir = tempDir()
  await updateState(dir, 's1', withTurns(1))
  await expect(
    updateState(dir, 's1', () => {
      throw new Error('boom')
    }),
  ).rejects.toThrow('boom')
  await updateState(dir, 's1', s => withTurns(s.presence.turnsStarted + 1)(s))
  expect((await readState(dir, 's1')).presence.turnsStarted).toBe(2)
})

test('a save leaves the session file readable only by its owner, also when an older build saved it for all', async () => {
  const dir = tempDir()
  const mode = () => statSync(statePath(dir, 's1')).mode & 0o777
  await updateState(dir, 's1', withTurns(1))
  expect(mode()).toBe(0o600)
  chmodSync(statePath(dir, 's1'), 0o644)
  await updateState(dir, 's1', withTurns(2))
  expect(mode()).toBe(0o600)
})

test('a resume waits for a busy session while ordinary overlapping updates are skipped', async () => {
  const dir = tempDir()
  let release = () => {}
  const first = exclusiveRun(dir, 's1', () => new Promise<string>(resolve => (release = () => resolve('first'))))
  expect(await exclusiveRun(dir, 's1', async () => 'second')).toEqual({ acquired: false })
  expect(await exclusiveRun(dir, 's2', async () => 'other')).toEqual({ acquired: true, value: 'other' })
  const resume = exclusiveRun(dir, 's1', async () => 'resumed', 'wait')
  release()
  expect(await first).toEqual({ acquired: true, value: 'first' })
  expect(await resume).toEqual({ acquired: true, value: 'resumed' })
  expect(await exclusiveRun(dir, 's1', async () => 'again')).toEqual({ acquired: true, value: 'again' })
})

test('the exclusive hold is released when the run throws', async () => {
  const dir = tempDir()
  await expect(
    exclusiveRun(dir, 's1', async () => {
      throw new Error('boom')
    }),
  ).rejects.toThrow('boom')
  expect(await exclusiveRun(dir, 's1', async () => 1)).toEqual({ acquired: true, value: 1 })
})

test('a corrupt file throws instead of resetting the session', async () => {
  const dir = tempDir()
  mkdirSync(join(dir, 'sessions'))
  writeFileSync(statePath(dir, 's1'), '{"presence": ')
  await expect(readState(dir, 's1')).rejects.toThrow()
  await expect(updateState(dir, 's1', withTurns(1))).rejects.toThrow()
  expect(readFileSync(statePath(dir, 's1'), 'utf8')).toBe('{"presence": ')
})

test('a file from a newer version throws', async () => {
  const dir = tempDir()
  mkdirSync(join(dir, 'sessions'))
  writeFileSync(statePath(dir, 's1'), JSON.stringify({ version: 2 }))
  await expect(readState(dir, 's1')).rejects.toThrow('Unsupported inbox state version: 2')
})

test('a file with no version and missing newer fields, such as the call failure records, reads with their defaults, and its next save writes the session version', async () => {
  const dir = tempDir()
  mkdirSync(join(dir, 'sessions'))
  writeFileSync(statePath(dir, 's1'), JSON.stringify({ presence: { turnsStarted: 4 } }))
  const state = await readState(dir, 's1')
  expect(state.presence).toEqual({
    turnsStarted: 4,
    turnsApplied: 0,
    ledgerState: 'current',
    hasDroppedReply: false,
    failedAttempts: 0,
    isConversationUnreadable: false,
    isUpdating: false,
    isTurnRunning: false,
    turnStartedAt: null,
    lastReplyAt: null,
    lastTypedMessageAt: null,
  })
  expect(state.pending).toEqual([])
  expect(state.prViews.isFetching).toBe(false)
  expect(state.callFailures).toEqual({
    ledger: { lastFailure: null, recoveredAt: null },
    status: { lastFailure: null, recoveredAt: null },
  })
  await updateState(dir, 's1', withTurns(5))
  expect(JSON.parse(readFileSync(statePath(dir, 's1'), 'utf8')).version).toBe(SESSION_VERSION)
})

test('a session id that is not a plain name is refused', async () => {
  await expect(readState(tempDir(), '../escape')).rejects.toThrow('Not a session id')
})

test('pruning removes the oldest sessions beyond the kept count and never the current one', async () => {
  const dir = tempDir()
  const total = KEPT_SESSIONS + 3
  for (let n = 0; n < total; n++) {
    await updateState(dir, `s${n}`, withTurns(n))
    const at = new Date(1_700_000_000_000 + n * 1000)
    utimesSync(statePath(dir, `s${n}`), at, at)
  }
  await pruneSessions(dir, 's0')
  const present = async (id: string) => (await readState(dir, id)).presence.turnsStarted !== 0 || id === 's0'
  expect(await present('s0')).toBe(true)
  expect(await present('s1')).toBe(false)
  expect(await present('s2')).toBe(false)
  expect(await present(`s${total - 1}`)).toBe(true)
})

test('pruning waits for command log changes and Status calls to finish', async () => {
  const dir = tempDir()
  const total = KEPT_SESSIONS + 3
  for (let n = 0; n < total; n++) {
    await updateState(dir, `s${n}`, withTurns(n))
    const at = new Date(1_700_000_000_000 + n * 1000)
    utimesSync(statePath(dir, `s${n}`), at, at)
  }
  let release = () => {}
  const inFlight = withCommandLog(dir, 's1', () => new Promise<void>(resolve => (release = resolve)))
  await statusCallsInOrder(dir, 's2', () => pruneSessions(dir, 's0'))
  expect(existsSync(statePath(dir, 's1'))).toBe(true)
  expect(existsSync(statePath(dir, 's2'))).toBe(true)
  expect(existsSync(statePath(dir, 's3'))).toBe(false)
  release()
  await inFlight
  await pruneSessions(dir, 's0')
  expect(existsSync(statePath(dir, 's1'))).toBe(false)
  expect(existsSync(statePath(dir, 's2'))).toBe(false)
})

test('a session 0.6.0 saved loads with its ledger and held rows, and with no kept panel state', async () => {
  const dir = tempDir()
  mkdirSync(join(dir, 'sessions'))
  const saved = readFileSync(join(import.meta.dir, 'fixtures', 'state-0.6.0.json'), 'utf8')
  writeFileSync(statePath(dir, 'omp-060'), saved)
  const state = await readState(dir, 'omp-060')
  const old = JSON.parse(saved)
  expect(state.ui).toBeNull()
  expect(state.ledger.items.map(i => i.id)).toEqual(old.ledger.items.map((i: { id: string }) => i.id))
  expect(state.heldRows).toEqual(old.heldRows)
  expect(state.lastActions).toEqual(old.lastActions)
})

test('a kept draft survives a save and a read, and a missing newer field reads with its default', async () => {
  const dir = tempDir()
  await updateState(dir, 's1', s => ({
    ...s,
    ui: { ...freshUi(OMP_LOOK), drafts: { d1: { text: 'go with B', since: 5 } } },
  }))
  const file = JSON.parse(readFileSync(statePath(dir, 's1'), 'utf8'))
  delete file.ui.sentReplies
  writeFileSync(statePath(dir, 's1'), JSON.stringify(file))
  const state = await readState(dir, 's1')
  expect(state.ui?.drafts).toEqual({ d1: { text: 'go with B', since: 5 } })
  expect(state.ui?.sentReplies).toEqual({})
  expect(state.ui?.config).toEqual(OMP_LOOK)
})

import assert from 'node:assert/strict'
import { chmod, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'

import { KEPT_SESSIONS } from '../../core/domain/ledger'
import { closeItem } from '../../core/domain/ledger-close'
import { historyFileName } from '../../core/domain/question-history'
import { SESSION_VERSION } from '../../core/domain/session-version'
import { commandsLockPath } from '../../node-host/command-log'
import { questionHistoryPlace } from '../../node-host/question-history'
import { withLock } from '../../node-host/lock'
import { savePaneDraft } from '../../node-host/reply-drafts'
import { viewersLockPath } from '../../node-host/viewer-files'
import { notePrompt } from '../src/core'
import { pruneSessions, readState, statePath, updateState, useQuestionHistory } from '../src/state'
import { tempDir } from './helpers'
import { blockSessionWrites, setup } from './server-fixtures'

test('a refused question save publishes no answer to other sessions until a successful retry', async t => {
  const { dir } = await setup(0)
  const place = questionHistoryPlace({ XDG_STATE_HOME: dir }, dir, 'codex', readState)
  assert.ok(place)
  useQuestionHistory(place)
  t.after(() => useQuestionHistory(null))
  const file = join(place.folder, historyFileName('codex', 's1'))
  const answer = () =>
    updateState(dir, 's1', s => ({
      ...s,
      ledger: closeItem(s.ledger, 'i1', { how: 'answered', outcome: 'Yes' }, Date.now()),
    }))
  const resume = blockSessionWrites(t, dir)
  await assert.rejects(answer(), /could not be saved/)
  assert.equal((await readState(dir, 's1')).ledger.items[0]?.id, 'i1')
  await assert.rejects(readFile(file), { code: 'ENOENT' })
  resume()
  await answer()
  assert.deepEqual(
    JSON.parse(await readFile(file, 'utf8')).questions.map((q: { answer: string }) => q.answer),
    ['Yes'],
  )
})

test('a save leaves the session file readable only by its owner, also when an older build saved it for all', async t => {
  const dir = tempDir()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const mode = async () => (await stat(statePath(dir, 's1'))).mode & 0o777
  await updateState(dir, 's1', s => ({ ...s, ledger: { ...s.ledger, turn: 1 } }))
  assert.equal(await mode(), 0o600)
  await chmod(statePath(dir, 's1'), 0o644)
  await updateState(dir, 's1', s => ({ ...s, ledger: { ...s.ledger, turn: 2 } }))
  assert.equal(await mode(), 0o600)
})

test('a file saved before the version, the rollout path, the dropped-reply flag, the covered turn and the shared call failure existed reads with their defaults and its Codex failure as the shared record, with only its stderr’s warnings and recovered unless its call still fails, a save writes the session version, and its covered turn is the last recorded prompt’s, or the one before while that turn runs', async t => {
  const dir = tempDir()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const initial = await updateState(dir, 's1', s => s)
  assert.equal(JSON.parse(await readFile(statePath(dir, 's1'), 'utf8')).version, SESSION_VERSION)
  const { version: _version, transcriptPath: _path, coveredTurn: _covered, callFailures: _failures, ...older } = initial
  const { hasDroppedReply: _flag, ...presence } = initial.presence
  const oldFailure = {
    at: 7,
    cli: '/apps/codex',
    code: -1,
    stderr: 'Should I deploy?\nThe person asked\nwarning: slow\n',
  }
  const failing = { ...presence, ledgerState: 'failed' }
  await writeFile(statePath(dir, 's1'), JSON.stringify({ ...older, presence: failing, lastModelFailure: oldFailure }))
  await writeFile(statePath(dir, 's5'), JSON.stringify({ ...older, sessionId: 's5', lastModelFailure: oldFailure }))
  const kindedFailure = {
    ...oldFailure,
    signal: 'SIGTERM',
    errorCode: null,
    timeoutMs: null,
    call: 'status',
    elapsedMs: 40,
  }
  await writeFile(statePath(dir, 's4'), JSON.stringify({ ...older, sessionId: 's4', lastModelFailure: kindedFailure }))

  const read = await readState(dir, 's1')
  const failure = {
    at: 7,
    call: null,
    reads: null,
    isRetry: null,
    cause: 'process',
    model: null,
    error: null,
    answerChars: null,
    ms: null,
    process: { cli: '/apps/codex', code: -1, stderr: 'warning: slow', signal: null, errorCode: null, timeoutMs: null },
  }
  assert.deepEqual(read.callFailures, {
    ledger: { lastFailure: failure, recoveredAt: null },
    status: { lastFailure: null, recoveredAt: null },
  })
  assert.deepEqual((await readState(dir, 's4')).callFailures, {
    ledger: { lastFailure: null, recoveredAt: null },
    status: {
      lastFailure: { ...failure, call: 'status', ms: 40, process: { ...failure.process, signal: 'SIGTERM' } },
      recoveredAt: 7,
    },
  })
  assert.deepEqual((await readState(dir, 's5')).callFailures.ledger, { lastFailure: failure, recoveredAt: 7 })
  assert.equal('lastModelFailure' in (await updateState(dir, 's1', s => ({ ...s, tabSeenAt: 1 }))), false)
  assert.equal(read.version, SESSION_VERSION)
  assert.equal(read.transcriptPath, null)
  assert.equal(read.presence.hasDroppedReply, false)
  assert.equal(read.coveredTurn, null)

  const heard = { ...older.heard, promptTurns: ['t1', 't2'] }
  await writeFile(statePath(dir, 's2'), JSON.stringify({ ...older, sessionId: 's2', heard }))
  await writeFile(
    statePath(dir, 's3'),
    JSON.stringify({ ...older, sessionId: 's3', heard, turn: { ...older.turn, person: 'Run the tests' } }),
  )
  assert.equal((await readState(dir, 's2')).coveredTurn, 't2')
  assert.equal((await readState(dir, 's3')).coveredTurn, 't1')
})

test('a file saved by the Progress trial build reads without its subagents and stated step', async t => {
  const dir = tempDir()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const initial = await updateState(dir, 's1', s => s)
  await writeFile(
    statePath(dir, 's1'),
    JSON.stringify({
      ...initial,
      subagents: [{ id: 'a1', task: 'x' }],
      ledger: { ...initial.ledger, milestones: [{ id: 'm1' }] },
      presence: { ...initial.presence, statedStep: 'Reading x' },
    }),
  )

  const read = (await readState(dir, 's1')) as unknown as Record<string, Record<string, unknown>>
  assert.equal('subagents' in read, false)
  assert.equal('milestones' in read.ledger!, false)
  assert.equal('statedStep' in read.presence!, false)
})

test('older queued messages upgrade without inventing a press time or confirming same-time presses', async t => {
  const dir = tempDir()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const initial = await updateState(dir, 's1', s => s)
  const text = 'Explain the question'
  await writeFile(
    statePath(dir, 's1'),
    JSON.stringify({
      ...initial,
      sent: [{ text, press: null, at: 100, row: 'i1', queuedId: 'q1' }],
      lastActions: {
        i1: { kind: 'talk', action: 'explain', text: 'Explain', at: 100, delivery: { state: 'queued', message: text } },
        i2: { kind: 'talk', action: 'explain', text: 'Explain', at: 100, delivery: { state: 'queued', message: text } },
        i3: {
          kind: 'talk',
          action: 'explain',
          text: 'Explain',
          at: 100,
          delivery: { state: 'queued', message: text, id: 'new' },
        },
      },
    }),
  )
  const old = await readState(dir, 's1')
  assert.equal(old.sent[0]?.pressedAt, null)
  assert.equal(old.sent[0]?.deliveryId, null)
  const observed = notePrompt(old, text, 300).state
  assert.equal(observed.lastActions.i1?.delivery?.state, 'unconfirmed')
  assert.equal(observed.lastActions.i2?.delivery?.state, 'unconfirmed')
  assert.equal(observed.lastActions.i3?.delivery?.state, 'queued')
  assert.equal(observed.sent.length, 0)
  assert.equal(observed.ledger.turn, old.ledger.turn + 1)
})

async function savedSessions(dir: string, count: number) {
  const ids = Array.from({ length: count }, (_, i) => `s${String(i).padStart(3, '0')}`)
  for (const [i, id] of ids.entries()) {
    await updateState(dir, id, s => s)
    await utimes(statePath(dir, id), 1000 + i, 1000 + i)
  }

  return ids
}

const remaining = async (dir: string) => (await readdir(join(dir, 'sessions'))).sort()

test('pruning keeps the newest saved sessions and the current one', async t => {
  const dir = tempDir()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const ids = await savedSessions(dir, KEPT_SESSIONS + 5)
  const [current, stale] = ids
  if (!current || !stale) throw new Error('Missing saved sessions')
  const write = (thread: string) =>
    savePaneDraft(dir, thread, {
      thread,
      edit: { row: 'i1', before: null, after: { text: 'Keep this', since: 2 } },
    })
  const fixture = await setup(0)
  const { ledger } = await readState(fixture.dir, 's1')
  for (const [i, id] of [current, stale].entries()) {
    await updateState(dir, id, state => ({ ...state, ledger }))
    await utimes(statePath(dir, id), 1000 + i, 1000 + i)
    await write(id)
  }
  assert.equal((await stat(join(dir, 'drafts', stale + '.json'))).mode & 0o777, 0o600)
  await pruneSessions(dir, current)
  await write(stale)
  assert.deepEqual(await readdir(join(dir, 'drafts')), [current + '.json'])
  const kept = ids.slice(6).map(id => id + '.json')
  assert.deepEqual(await remaining(dir), [current + '.json', ...kept].sort())
})

test('pruning leaves a session while its state, update, Status, command log or viewer lock is held', async t => {
  const dir = tempDir()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const ids = await savedSessions(dir, KEPT_SESSIONS + 5)
  const [first, second, third, fourth, fifth, kept] = ids
  if (!first || !second || !third || !fourth || !fifth || !kept) throw new Error('savedSessions saved too few sessions')
  await withLock(`${statePath(dir, first)}.lock`, () =>
    withLock(`${statePath(dir, second)}.updating`, () =>
      withLock(commandsLockPath(dir, third), () =>
        withLock(viewersLockPath(dir, fourth), () =>
          withLock(`${statePath(dir, fifth)}.results`, () => pruneSessions(dir, kept)),
        ),
      ),
    ),
  )
  assert.deepEqual(
    await remaining(dir),
    ids.map(id => `${id}.json`),
  )
})

test('pruning leaves unreadable and newer-version files and does not count them', async t => {
  const dir = tempDir()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const ids = await savedSessions(dir, KEPT_SESSIONS + 1)
  await writeFile(statePath(dir, 'broken'), '{')
  await writeFile(statePath(dir, 'future'), JSON.stringify({ version: 2 }))
  await utimes(statePath(dir, 'broken'), 1, 1)
  await utimes(statePath(dir, 'future'), 1, 1)
  await pruneSessions(dir, ids.at(-1)!)
  const names = await remaining(dir)
  assert.ok(names.includes('broken.json'))
  assert.ok(names.includes('future.json'))
  assert.ok(!names.includes(`${ids[0]}.json`))
  assert.equal(names.length, KEPT_SESSIONS + 2)
})

test('pruning leaves no lock files behind', async t => {
  const dir = tempDir()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const ids = await savedSessions(dir, KEPT_SESSIONS + 1)
  await pruneSessions(dir, ids.at(-1)!)
  assert.deepEqual(
    (await remaining(dir)).filter(name => !name.endsWith('.json')),
    [],
  )
})

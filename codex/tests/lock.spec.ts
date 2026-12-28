import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { lstat, mkdir, readlink, rename, rm, rmdir, stat, symlink, unlink, utimes } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { tryWithLock, withLock } from '../../node-host/lock'
import { readState, statePath, updateState } from '../src/state'
import { tempDir } from './helpers'

const childMode = process.env.INBOX_STATE_LOCK_CHILD
if (childMode) {
  const path = process.argv[2]!
  const hold = async () => {
    const disconnected = once(process, 'disconnect')
    process.send?.('ready')
    await disconnected
    process.exit(0)
  }
  if (childMode === 'prepare') {
    await mkdir(`${path}.owner-${process.pid}-${randomUUID()}`, { recursive: true })
    await hold()
  } else if (childMode === 'hold') await withLock(path, hold)
  else {
    const target = await readlink(path)
    const owner = target.endsWith('/held') ? dirname(target) : target
    await rename(owner, `${owner}.recover-${process.pid}-${randomUUID()}`)
    await hold()
  }
}

async function lockChild(path: string, mode: 'prepare' | 'hold' | 'recover') {
  const child = fork(fileURLToPath(import.meta.url), [path], {
    env: { ...process.env, INBOX_STATE_LOCK_CHILD: mode },
    silent: true,
  })
  try {
    await once(child, 'message', { signal: AbortSignal.timeout(5_000) })
  } catch (err) {
    child.kill('SIGKILL')
    throw err
  }

  return child
}

async function kill(child: ReturnType<typeof fork>) {
  assert.equal(child.exitCode, null)
  assert.equal(child.signalCode, null)
  const exited = once(child, 'exit', { signal: AbortSignal.timeout(5_000) })
  assert.equal(child.kill('SIGKILL'), true)
  assert.deepEqual(await exited, [null, 'SIGKILL'])
}

test('a live writer keeps its lock after fifteen seconds and a waiting writer preserves both updates', async t => {
  const dir = tempDir()
  t.after(() => rm(dir, { recursive: true, force: true }))
  let entered!: () => void
  const ready = new Promise<void>(resolve => (entered = resolve))
  let release!: () => void
  const held = new Promise<void>(resolve => (release = resolve))
  const first = updateState(dir, 's1', async s => {
    entered()
    await held
    return { ...s, ledger: { ...s.ledger, turn: s.ledger.turn + 1 } }
  })
  await ready
  const path = `${statePath(dir, 's1')}.lock`
  const old = new Date(Date.now() - 20_000)
  await utimes(dirname(await readlink(path)), old, old)
  try {
    await assert.rejects(
      withLock(path, async () => assert.fail('entered a live lock'), 30),
      /Timed out/,
    )
  } finally {
    release()
  }
  await first
  await updateState(dir, 's1', s => ({ ...s, ledger: { ...s.ledger, turn: s.ledger.turn + 1 } }))
  assert.equal((await readState(dir, 's1')).ledger.turn, 2)
})

test('an older writer waits and times out on an aged new lock', async t => {
  const dir = tempDir()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'test.lock')
  await withLock(path, async () => {
    const target = await readlink(path)
    const old = new Date(Date.now() - 20_000)
    await utimes(dirname(target), old, old)
    const until = Date.now() + 80
    let attempts = 0
    await assert.rejects(async () => {
      for (;;) {
        if (++attempts > 100) throw new Error('older writer spun')
        try {
          await mkdir(path)
          assert.fail('older writer entered a live lock')
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
          const age = await stat(path).then(
            s => Date.now() - s.mtimeMs,
            () => 0,
          )
          if (age > 15_000) await rmdir(path).catch(() => undefined)
          else if (Date.now() > until) throw new Error('older writer timed out')
          else await new Promise(resolve => setTimeout(resolve, 15))
        }
      }
    }, /older writer timed out/)
  })
})

test('a killed lock owner is recovered by concurrent writers without losing updates', async t => {
  const dir = tempDir()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = `${statePath(dir, 's1')}.lock`
  const preparing = await lockChild(path, 'prepare')
  t.after(() => preparing.kill('SIGKILL'))
  await kill(preparing)
  await withLock(path, async () => undefined)
  const child = await lockChild(path, 'hold')
  t.after(() => child.kill('SIGKILL'))
  await kill(child)
  await Promise.all(
    Array.from({ length: 20 }, () =>
      updateState(dir, 's1', s => ({ ...s, ledger: { ...s.ledger, turn: s.ledger.turn + 1 } })),
    ),
  )
  assert.equal((await readState(dir, 's1')).ledger.turn, 20)
  await assert.rejects(lstat(path), { code: 'ENOENT' })
})

test('recovery resumes when its process dies after claiming a dead owner', async t => {
  const dir = tempDir()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = `${statePath(dir, 's1')}.lock`
  const owner = await lockChild(path, 'hold')
  t.after(() => owner.kill('SIGKILL'))
  await kill(owner)
  const recovering = await lockChild(path, 'recover')
  t.after(() => recovering.kill('SIGKILL'))
  await kill(recovering)
  await updateState(dir, 's1', s => ({ ...s, ledger: { ...s.ledger, turn: 1 } }))
  assert.equal((await readState(dir, 's1')).ledger.turn, 1)
  await assert.rejects(lstat(path), { code: 'ENOENT' })
})

test('an old owner cannot release a replacement lock', async t => {
  const dir = tempDir()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'test.lock')
  let firstEntered!: () => void
  let releaseFirst!: () => void
  const firstReady = new Promise<void>(resolve => (firstEntered = resolve))
  const firstHeld = new Promise<void>(resolve => (releaseFirst = resolve))
  const first = withLock(path, async () => {
    firstEntered()
    await firstHeld
  })
  await firstReady
  await unlink(path)
  let secondEntered!: () => void
  let releaseSecond!: () => void
  const secondReady = new Promise<void>(resolve => (secondEntered = resolve))
  const secondHeld = new Promise<void>(resolve => (releaseSecond = resolve))
  const second = withLock(path, async () => {
    secondEntered()
    await secondHeld
  })
  await secondReady
  releaseFirst()
  await first
  try {
    await assert.rejects(
      withLock(path, async () => assert.fail('replacement lost its lock'), 30),
      /Timed out/,
    )
  } finally {
    releaseSecond()
  }
  await second
})

test('aliases share a live lock and recover an old absolute owner link', async t => {
  const dir = tempDir()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const real = join(dir, 'real')
  const alias = join(dir, 'alias')
  await mkdir(real)
  await symlink(real, alias)
  const path = join(real, 'test.lock')
  const aliasPath = join(alias, 'test.lock')
  await withLock(path, async () => {
    await assert.rejects(
      withLock(aliasPath, async () => assert.fail('entered the alias of a live lock'), 30),
      /Timed out/,
    )
  })
  const liveOwner = `${aliasPath}.owner-${process.pid}-${randomUUID()}`
  await mkdir(liveOwner)
  await symlink(liveOwner, path)
  await assert.rejects(
    withLock(path, async () => assert.fail('reclaimed an older live owner'), 30),
    /Timed out/,
  )
  await unlink(path)
  await rmdir(liveOwner)
  const owner = `${aliasPath}.owner-999999-${randomUUID()}`
  await mkdir(owner)
  await symlink(owner, path)
  await withLock(path, async () => undefined)
  await assert.rejects(lstat(path), { code: 'ENOENT' })
})

test('a reused PID cannot keep a dead owner or recovery claim live', async t => {
  const dir = tempDir()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'test.lock')
  const owner = `${path}.owner-${process.pid}-${randomUUID()}-${'0'.repeat(32)}`
  await mkdir(owner)
  await symlink(join(owner, 'held'), path)
  await withLock(path, async () => undefined, 100)
  const interrupted = `${path}.owner-999999-${randomUUID()}`
  const claim = `${interrupted}.recover-${process.pid}-${randomUUID()}-${'0'.repeat(32)}`
  await mkdir(claim)
  await symlink(join(interrupted, 'held'), path)
  await withLock(path, async () => undefined, 100)
  await assert.rejects(lstat(path), { code: 'ENOENT' })
})

test('ownerless legacy locks and symlinks outside this lock generation are retained', async t => {
  const dir = tempDir()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'test.lock')
  const legacy = join(dir, 'legacy.lock')
  await mkdir(legacy)
  const old = new Date(Date.now() - 20_000)
  await utimes(legacy, old, old)
  await assert.rejects(
    withLock(legacy, async () => assert.fail('stole a legacy lock'), 30),
    /Timed out/,
  )
  assert.equal((await lstat(legacy)).isDirectory(), true)
  await symlink(legacy, path)
  await assert.rejects(
    withLock(path, async () => assert.fail('followed an external target'), 30),
    /Timed out/,
  )
  assert.equal(await readlink(path), legacy)
  assert.equal((await lstat(legacy)).isDirectory(), true)
})

test('throwing while holding a lock releases it for the next writer', async t => {
  const dir = tempDir()
  t.after(() => rm(dir, { recursive: true, force: true }))
  await assert.rejects(
    updateState(dir, 's1', () => {
      throw new Error('interrupted')
    }),
    /interrupted/,
  )
  await updateState(dir, 's1', s => ({ ...s, ledger: { ...s.ledger, turn: 1 } }))
  assert.equal((await readState(dir, 's1')).ledger.turn, 1)
})

test('tryWithLock preserves a nested lock timeout after acquiring its own lock', async t => {
  const dir = tempDir()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const outer = join(dir, 'outer.lock')
  const inner = join(dir, 'inner.lock')
  let entered!: () => void
  let release!: () => void
  const started = new Promise<void>(resolve => (entered = resolve))
  const held = new Promise<void>(resolve => (release = resolve))
  const holder = withLock(inner, async () => {
    entered()
    await held
  })
  await started
  try {
    await assert.rejects(
      tryWithLock(outer, () => withLock(inner, async () => undefined, 0)),
      /Timed out waiting/,
    )
  } finally {
    release()
    await holder
  }
})

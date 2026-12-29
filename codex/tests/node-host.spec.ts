import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { chmod, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { atomicWritePrivateFile } from '../../node-host/atomic-write'
import { nodeCommandStore } from '../../node-host/command-log'
import { copyToClipboard } from '../../node-host/clipboard'
import { run } from '../../node-host/run'
import { moveNoReplace } from '../../node-host/summary-files'
import { COPY_NO_REPLACE, NOT_CREATED } from '../../core/remote/copy-no-replace'

test('copyToClipboard does not wait on a daemon child holding stdout/stderr open', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'clip-daemon-'))
  const previousPath = process.env.PATH
  try {
    const fakeWlCopy = join(dir, 'wl-copy')
    const daemonPid = join(dir, 'daemon-pid')
    await writeFile(fakeWlCopy, `#!/bin/sh\nsleep 60 &\necho $! > '${daemonPid}'\nexit 0\n`, { mode: 0o755 })
    await chmod(fakeWlCopy, 0o755)
    process.env.PATH = `${dir}:${previousPath ?? ''}`

    const error = await copyToClipboard('hello world', undefined, 'linux')
    const wasDaemonRunning = process.kill(Number(await readFile(daemonPid, 'utf8')))

    assert.equal(error, null)
    assert.equal(wasDaemonRunning, true)
  } finally {
    process.env.PATH = previousPath
    await rm(dir, { recursive: true, force: true })
  }
})

test('on a Mac, text copies as UTF-8 though the host has no locale of its own', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'clip-locale-'))
  const { PATH, LC_ALL } = process.env
  try {
    const copied = join(dir, 'copied')
    await writeFile(join(dir, 'pbcopy'), `#!/bin/sh\n{ echo "$LC_ALL"; cat; } > '${copied}'\n`, { mode: 0o755 })
    process.env.PATH = `${dir}:${PATH ?? ''}`
    delete process.env.LC_ALL

    for (const exec of [undefined, run]) {
      assert.equal(await copyToClipboard('café', exec, 'darwin'), null)
      assert.equal(await readFile(copied, 'utf8'), 'en_US.UTF-8\ncafé')
      await rm(copied)
    }
  } finally {
    process.env.PATH = PATH
    if (LC_ALL !== undefined) process.env.LC_ALL = LC_ALL
    await rm(dir, { recursive: true, force: true })
  }
})

test('atomicWritePrivateFile uses distinct temporary paths for concurrent writes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'atomic-concurrent-'))
  try {
    const target = join(dir, 'state.json')
    const payloads = Array.from({ length: 8 }, (_, i) => JSON.stringify({ n: i, body: 'x'.repeat(256) }))
    await Promise.all(payloads.map(text => atomicWritePrivateFile(target, text)))

    const saved = await readFile(target, 'utf8')
    assert.ok(payloads.includes(saved))
    assert.deepEqual(await readdir(dir), ['state.json'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('moveNoReplace moves a file to a free name, and leaves both files when one is there', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'move-no-replace-'))
  try {
    const [from, to, taken] = [join(dir, 'a.tmp'), join(dir, 'b.json'), join(dir, 'taken.json')]
    await writeFile(from, 'moved')
    await writeFile(taken, 'kept')
    assert.equal(await moveNoReplace(from, taken), false)
    assert.deepEqual([await readFile(from, 'utf8'), await readFile(taken, 'utf8')], ['moved', 'kept'])
    assert.equal(await moveNoReplace(from, to), true)
    assert.deepEqual((await readdir(dir)).sort(), ['b.json', 'taken.json'])
    assert.equal(await readFile(to, 'utf8'), 'moved')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the mod’s copy script copies to a free name only, and says a file is there only when one is', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'copy-no-replace-'))
  const copy = (from: string, to: string) => spawnSync('sh', ['-c', COPY_NO_REPLACE, 'sh', from, to]).status
  try {
    const [from, to, taken] = [join(dir, 'a.tmp'), join(dir, 'b.json'), join(dir, 'taken.json')]
    await writeFile(from, 'moved')
    await writeFile(taken, 'kept')

    assert.equal(copy(from, to), 0)
    assert.equal(await readFile(to, 'utf8'), 'moved')
    assert.equal((await stat(to)).mode & 0o777, 0o600)
    assert.equal(copy(from, taken), NOT_CREATED)
    assert.equal(await readFile(taken, 'utf8'), 'kept')
    assert.equal(copy(from, join(dir, 'missing', 'c.json')), 1)
    assert.equal(copy(join(dir, 'gone.tmp'), join(dir, 'd.json')), 1)
    assert.deepEqual((await readdir(dir)).sort(), ['a.tmp', 'b.json', 'taken.json'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a command log reads a runner as quit once a process that started after it holds its pid', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'inbox-runner-'))
  const child = spawn('sleep', ['30'], { stdio: 'ignore' })
  try {
    const pid = child.pid
    if (pid === undefined) throw new Error('sleep did not start')
    const store = nodeCommandStore(dir, 's1', Date.now, (_path, fn) => fn())

    assert.equal(await store.isRunning({ id: String(pid), startedAt: Date.now() - 60_000 }), false)
    assert.equal(await store.isRunning({ id: String(pid), startedAt: Date.now() }), true)
    assert.equal(await store.isRunning(store.runner), true)
  } finally {
    child.kill()
    await rm(dir, { recursive: true, force: true })
  }
})

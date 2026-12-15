import assert from 'node:assert/strict'
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { atomicWritePrivateFile } from '../../node-host/atomic-write'
import { copyToClipboard } from '../../node-host/clipboard'
import { moveNoReplace } from '../../node-host/summary-files'

test('copyToClipboard does not wait on a daemon child holding stdout/stderr open', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'clip-daemon-'))
  const previousPath = process.env.PATH
  try {
    const fakeWlCopy = join(dir, 'wl-copy')
    await writeFile(fakeWlCopy, '#!/bin/sh\nsleep 2 &\nexit 0\n', { mode: 0o755 })
    await chmod(fakeWlCopy, 0o755)
    process.env.PATH = `${dir}:${previousPath ?? ''}`

    const start = Date.now()
    const error = await copyToClipboard('hello world', undefined, 'linux')
    const elapsed = Date.now() - start

    assert.equal(error, null)
    assert.ok(elapsed < 1000, `expected fast return without waiting on daemon pipes, took ${elapsed}ms`)
  } finally {
    process.env.PATH = previousPath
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

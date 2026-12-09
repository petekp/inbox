import assert from 'node:assert/strict'
import { test } from 'node:test'

import { fileViewerStore, readViewers, removeViewers } from '../../node-host/viewer-files'
import type { ViewerLeases } from '../../types'
import { tempDir } from './helpers'

const LEASES: ViewerLeases = {
  phone: {
    generation: 1,
    sequence: 1,
    expiresAt: 60_000,
    released: false,
    replies: {},
    shownRows: {},
    shownSince: null,
    tab: 'inbox',
    listActiveAt: null,
  },
}

test('a lease written through the file viewer store reads back with readViewers', async () => {
  const dir = tempDir()
  let changes = 0
  const store = fileViewerStore(
    dir,
    'session-a',
    () => 5_000,
    async () => void changes++,
  )

  await store.update(() => LEASES)

  const saved = await readViewers(dir, 'session-a')
  assert.deepEqual(saved.leases, LEASES)
  assert.equal(saved.writtenAt, 5_000)
  assert.deepEqual(await store.read(), LEASES)
  assert.equal(changes, 1)
})

test("removing a session's viewers deletes its leases", async () => {
  const dir = tempDir()
  const store = fileViewerStore(
    dir,
    'session-a',
    () => 5_000,
    async () => {},
  )
  await store.update(() => LEASES)

  await removeViewers(dir, 'session-a')

  assert.deepEqual((await readViewers(dir, 'session-a')).leases, {})
  assert.deepEqual(await store.read(), {})
})

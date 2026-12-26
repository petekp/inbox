import assert from 'node:assert/strict'
import { rm, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'

import { handlerLoader } from '../../node-host/handler-loader'
import { tempDir } from './helpers'

type Handler = { name: string; isIdle: boolean; isStopped: boolean }

test('a changed build takes over once the running handler is idle, and one that fails to load leaves it running', async t => {
  const dir = tempDir()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'server-handler.mjs')
  let isInstalled = true
  let at = 1_800_000_000
  const install = async (text: string) => {
    await writeFile(path, text)
    at += 1
    await utimes(path, at, at)
  }
  const loader = handlerLoader<{ name: string }, Handler>({
    bundle: async () => (isInstalled ? path : null),
    missing: 'no build',
    create: module => {
      if (module.name === 'refused') throw new Error('cannot start')
      return { name: module.name, isIdle: true, isStopped: false }
    },
    isIdle: handler => handler.isIdle,
    stop: handler => {
      handler.isStopped = true
    },
  })

  await install("export const name = 'first'")
  const first = await loader.current()
  assert.equal(first.name, 'first')

  first.isIdle = false
  await install("export const name = 'second'")
  assert.equal(await loader.current(), first)
  assert.equal(first.isStopped, false)

  first.isIdle = true
  const [second, sameSecond] = await Promise.all([loader.current(), loader.current()])
  assert.equal(second.name, 'second')
  assert.equal(second, sameSecond)
  assert.equal(first.isStopped, true)

  for (const broken of ['export const name =', "export const name = 'refused'"]) {
    await install(broken)
    assert.equal(await loader.current(), second)
    assert.equal(second.isStopped, false)
    assert.match(loader.loadError() ?? '', /server-handler\.mjs: /)
  }

  await install("export const name = 'third'")
  assert.equal((await loader.current()).name, 'third')
  assert.equal(loader.loadError(), null)

  isInstalled = false
  assert.equal((await loader.current()).name, 'third')
  assert.equal(loader.isBundleGone(), true)
})

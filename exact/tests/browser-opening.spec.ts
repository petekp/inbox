import { expect, test } from 'bun:test'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { helperAt } from '../tools/browser-opening'
import { HELPER_HEADER } from '../wire-schema'
import { startFixture } from './fixture-server'

test('stopping the command while it waits removes its page and its code', async () => {
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    const root = await mkdtemp(join(tmpdir(), 'inbox-opening-'))
    const child = Bun.spawn([process.execPath, resolve(import.meta.dir, 'waiting-opening.ts'), root], {
      stdout: 'pipe',
    })
    try {
      const output = child.stdout.getReader()
      await output.read()
      expect(await readdir(root)).toHaveLength(2)
      child.kill(signal)
      const last = await output.read()
      expect(new TextDecoder().decode(last.value).trim()).toBe('stopped')
      expect([signal, await child.exited, await readdir(root)]).toEqual([signal, 0, []])
    } finally {
      child.kill('SIGKILL')
      await rm(root, { recursive: true, force: true })
    }
  }
})

test('a helper that asks for a key, an older one, another program and an unused port are told apart', async () => {
  const fixture = await startFixture()
  const answerWith = (headers: Record<string, string>) =>
    Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => Response.json({}, { headers }) })
  const older = answerWith({ [HELPER_HEADER]: '1' })
  const other = answerWith({})
  const unused = answerWith({})
  const unusedAddress = unused.url.origin
  await unused.stop(true)
  try {
    expect(await helperAt(fixture.origin)).toBe('current')
    expect(await helperAt(older.url.origin)).toBe('older')
    expect(await helperAt(other.url.origin)).toBe('none')
    expect(await helperAt(unusedAddress)).toBe('none')
  } finally {
    await Promise.all([fixture.stop(), older.stop(true), other.stop(true)])
  }
})

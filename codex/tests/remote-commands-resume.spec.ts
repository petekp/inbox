import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pressFile } from '../../core/remote/herdr-press-file'
import { remoteRowDigest } from '../../core/remote/remote-commands'
import type { RemoteCommand } from '../../core/remote/remote-commands'
import { remoteCommandFixture as fixture } from './remote-commands-fixture'

test('Resume is durable, sends once, and refuses a changed or non-resumable stop', async () => {
  const f = fixture()
  f.host.supportsResume = true
  await f.host.update(s => ({
    ...s,
    stop: { kind: 'api-error', apiError: null, detail: 'overloaded', resets: null, at: 999999 },
    presence: { ...s.presence, isTurnRunning: false },
  }))
  const resume = {
    ...f.command(),
    press: { action: 'resume', id: 'session' },
    expected: await remoteRowDigest(f.state(), 'session'),
  } as RemoteCommand
  assert.equal(pressFile(JSON.stringify(resume)).ok, true)
  assert.equal(pressFile(JSON.stringify({ ...resume, press: { action: 'resume', id: 'i1' } })).ok, false)
  await f.run(resume)
  f.restart()
  await f.run(resume)
  assert.deepEqual(f.delivered, ['Continue'])
  const repeated = { ...f.command(), press: resume.press, expected: await remoteRowDigest(f.state(), 'session') }
  await f.run(repeated)
  assert.equal(f.delivered.length, 1)
  await f.host.update(s => ({
    ...s,
    stop: { kind: 'sign-in', apiError: null, detail: 'expired', resets: null, at: 1000010 },
  }))
  const denied = { ...f.command(), press: resume.press, expected: await remoteRowDigest(f.state(), 'session') }
  await f.run(denied)
  assert.equal(f.delivered.length, 1)
  const stale = { ...f.command(), press: resume.press, expected: await remoteRowDigest(f.state(), 'session') }
  await f.host.update(s => ({ ...s, stop: null }))
  await f.run(stale)
  assert.equal(f.delivered.length, 1)
})

test('a host without Resume support keeps its refusal after another command and a restart', async () => {
  const f = fixture()
  await f.host.update(s => ({
    ...s,
    stop: { kind: 'api-error', apiError: null, detail: 'overloaded', resets: null, at: 999999 },
    presence: { ...s.presence, isTurnRunning: false },
  }))
  const command: RemoteCommand = {
    ...f.command(),
    press: { action: 'resume', id: 'session' },
    expected: await remoteRowDigest(f.state(), 'session'),
  }
  await f.run(command)
  const stale = { ...f.command(), expected: 'a different row version' }
  await f.run(stale)
  assert.equal((await f.receipt(stale.id))?.state, 'stale')
  f.restart()
  assert.equal(f.delivered.length, 0)
  assert.equal((await f.receipt(command.id))?.state, 'refused')
})

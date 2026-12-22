import assert from 'node:assert/strict'
import { test } from 'node:test'

import { fakeHostWith, runSessionScript } from '../../tests/session-script'
import type { MakeHost } from '../../tests/session-script'
import { sessionStore } from '../src/state'
import type { SessionState } from '../src/state'
import { tempDir } from './helpers'

const SESSION_ID = 'script'

const codexHost = (dir: string): MakeHost<SessionState> => {
  const { read, update, exclusive } = sessionStore(dir, SESSION_ID, () => 0)

  return fakeHostWith<SessionState>({ read, update, exclusive })
}

test('one scripted session runs through the Codex session host', async () => {
  await runSessionScript(codexHost(tempDir()), (actual, expected, label) => assert.deepEqual(actual, expected, label))
})

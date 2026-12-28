import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'

import { fakeHostWith, runSessionScript } from '../../tests/session-script'
import type { MakeHost } from '../../tests/session-script'
import { runSummaryScript } from '../../tests/summary-script'
import { summaryOnWrite } from '../src/summary'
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

test("a Codex chat's summary lists each unfinished row once, through every state its press can have", async () => {
  await runSummaryScript<SessionState>(
    async () => {
      const [dir, stateHome] = [tempDir(), tempDir()]
      const path = join(stateHome, 'inbox', 'summaries', `codex-${SESSION_ID}.json`)
      const env = { XDG_STATE_HOME: stateHome }

      return {
        makeHost: codexHost(dir),
        summaryAt: async (s, now) => {
          await summaryOnWrite(
            env,
            dir,
            () => now,
            process.pid,
            null,
            () => undefined,
          )?.(s)
          return JSON.parse(await readFile(path, 'utf8'))
        },
      }
    },
    (actual, expected, label) => assert.deepEqual(actual, expected, label),
  )
})

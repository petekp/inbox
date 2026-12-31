import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { TestContext } from 'node:test'

import type { Run } from '../../core/domain/gh'
import { herdrTerminal, readClaim } from '../../node-host/herdr-terminal'
import { herdrOnWrite } from '../src/host'
import { publishResumedChat, resumedChatOf } from '../src/resumed-chat'
import { readState, updateState } from '../src/state'

const CHAT = '01a2be68-0000-7000-8000-000000000001'
const LATER_CHAT = '01a2be68-0000-7000-8000-000000000002'
const NOW = 1_800_000_000_000
const ENDED_PID = 999_999

async function endedChat(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), 'codex-resumed-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const dir = join(home, 'data')
  const env = { HOME: home, HERDR_APP_HOME: join(home, 'herdr'), HC_TERMINAL_ID: 't1' }
  const run: Run = async args => ({
    code: 0,
    stdout: args[0] === 'ps' ? `/opt/bin/codex resume ${CHAT}\n` : '',
    stderr: '',
  })
  const log = () => undefined
  const before = herdrTerminal(env, 'codex', run, dir, ENDED_PID, log)
  await before?.start(CHAT)
  await updateState(
    dir,
    CHAT,
    s => ({ ...s, endedAt: NOW - 1000 }),
    () => NOW,
  )
  await before?.end(CHAT)
  const herdr = herdrOnWrite(env, run, dir, () => NOW, log)
  const publish = () =>
    publishResumedChat({
      env,
      run,
      dir,
      codexPid: process.pid,
      now: () => NOW,
      onWrite: async s => herdr?.(s),
      log,
    })

  return {
    dir,
    publish,
    claim: (id: string) => herdrTerminal(env, 'codex', run, dir, process.pid, log)?.start(id),
    isPublished: () => existsSync(join(home, 'herdr', 'inbox', 'sessions', `${CHAT}.json`)),
  }
}

test('a chat Herdr resumed is published before its first prompt', async t => {
  const chat = await endedChat(t)
  assert.equal(chat.isPublished(), false)

  await chat.publish()

  assert.equal(chat.isPublished(), true)
  assert.equal((await readState(chat.dir, CHAT)).endedAt, null)
  assert.deepEqual(await readClaim(chat.dir, 't1'), { sessionId: CHAT, pid: process.pid, isEnded: false })
})

test('a chat the same Codex left for another stays ended', async t => {
  const chat = await endedChat(t)
  await chat.claim(LATER_CHAT)

  await chat.publish()

  assert.equal(chat.isPublished(), false)
  assert.equal((await readClaim(chat.dir, 't1'))?.sessionId, LATER_CHAT)
})

test('only a resume command names the chat it opens', () => {
  assert.equal(resumedChatOf(`codex resume ${CHAT}`), CHAT)
  assert.equal(resumedChatOf(`/opt/bin/codex --no-daemon resume -m some-model ${CHAT} go on`), CHAT)
  assert.equal(resumedChatOf('codex resume --last'), null)
  assert.equal(resumedChatOf(`codex fork ${CHAT}`), null)
  assert.equal(resumedChatOf('codex'), null)
})

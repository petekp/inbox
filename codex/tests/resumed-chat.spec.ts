import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, open, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { TestContext } from 'node:test'

import { childStarted } from '../../core/domain/children'
import type { Run } from '../../core/domain/gh'
import { statusChanged } from '../../core/runtime/session-status'
import { turnEnded, turnStarted } from '../../core/runtime/session-turns'
import { herdrTerminal, readClaim } from '../../node-host/herdr-terminal'
import { run as nodeRun } from '../../node-host/run'
import { herdrOnWrite } from '../src/host'
import { ancestorCodex } from '../src/cli'
import { noteHook } from '../src/core'
import { isExecResume, isInExecResume, resumedChatOf } from '../src/codex-command'
import { publishResumedChat } from '../src/resumed-chat'
import { readState, updateState } from '../src/state'
import type { SessionState } from '../src/state'
import { turnRow } from './helpers'

const CHAT = '01a2be68-0000-7000-8000-000000000001'
const LATER_CHAT = '01a2be68-0000-7000-8000-000000000002'
const NOW = 1_800_000_000_000
const ENDED_PID = 999_999
const UNREADABLE_PID = 999_998
const rolloutOf = (chat: string) => `rollout-2027-01-01T10-00-00-${chat}.jsonl`
const lockOf = (chat: string) => `thread-writer-locks/${chat}.lock`

const metaRow = (originator: string) => JSON.stringify({ type: 'session_meta', payload: { id: CHAT, originator } })

async function endedChat(
  t: TestContext,
  {
    command = `/opt/bin/codex resume ${CHAT}`,
    rows = [metaRow('codex_cli')],
    held = [lockOf(CHAT)],
    change = (s: SessionState) => s,
  } = {},
) {
  const home = await mkdtemp(join(tmpdir(), 'codex-resumed-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const dir = join(home, 'data')
  const env = { HOME: home, HERDR_APP_HOME: join(home, 'herdr'), HC_TERMINAL_ID: 't1' }
  const run: Run = async (args, options) =>
    args[0]?.endsWith('lsof')
      ? nodeRun(args, options)
      : { code: 0, stdout: args[0] === 'ps' ? `${command}\n` : '', stderr: '' }
  const log = () => undefined
  const before = herdrTerminal(env, 'codex', run, dir, ENDED_PID, log)
  const transcriptPath = join(home, 'rollout.jsonl')
  await writeFile(transcriptPath, `${rows.join('\n')}\n`)
  await before?.start(CHAT)
  await updateState(
    dir,
    CHAT,
    s => change({ ...s, transcriptPath, endedAt: NOW - 1000 }),
    () => NOW,
  )
  await before?.end(CHAT)
  const herdr = herdrOnWrite(env, run, dir, () => NOW, log)
  const publish = (codexPid = process.pid) =>
    publishResumedChat({
      env,
      run,
      dir,
      codexPid,
      now: () => NOW,
      onWrite: async s => herdr?.(s),
      log,
    })

  const hold = async (name: string) => {
    await mkdir(join(home, 'thread-writer-locks'), { recursive: true })
    const file = await open(join(home, name), 'a')
    t.after(() => file.close())
  }
  for (const name of held) await hold(name)

  return {
    dir,
    publish,
    claim: (id: string, pid: number | null = process.pid) => herdrTerminal(env, 'codex', run, dir, pid, log)?.start(id),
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

for (const command of ['codex resume --last', '/opt/bin/codex --no-daemon resume'])
  for (const held of [[rolloutOf(CHAT)], [lockOf(CHAT)], [rolloutOf(CHAT), lockOf(CHAT)]])
    test(`a chat "${command}" opened is published while its Codex holds ${held.join(' and ')}`, async t => {
      const chat = await endedChat(t, { command, held })
      await chat.publish()
      assert.equal(chat.isPublished(), true)
    })

for (const [what, command, held] of [
  ['its Codex holds no chat', 'codex resume --last', []],
  ['its Codex holds another chat too', 'codex resume --last', [rolloutOf(CHAT), lockOf(LATER_CHAT)]],
  ['its Codex forked it', `codex resume ${CHAT}`, [lockOf(LATER_CHAT)]],
  ['no person is in the run', 'codex exec resume --last', [rolloutOf(CHAT)]],
] as const)
  test(`a chat stays ended when ${what}`, async t => {
    const chat = await endedChat(t, { command, held: [...held] })
    await chat.publish()
    assert.equal(chat.isPublished(), false)
  })

test('a chat its command names is published when the files of its Codex cannot be read', async t => {
  const chat = await endedChat(t, { held: [] })
  await chat.publish(UNREADABLE_PID)
  assert.equal(chat.isPublished(), true)
})

test('a chat whose hook could not tell the pid is left alone once a hook ran in this Codex, and published when its last one ran in an earlier one', async t => {
  const isRunning = (s: SessionState, at: number) => noteHook(turnStarted(s, at), 'prompt', at, 't1')
  const hasEnded = (s: SessionState, at: number) => noteHook(turnEnded(isRunning(s, at), at), 'stop', at)
  for (const withTurn of [isRunning, hasEnded])
    for (const isEarlier of [false, true]) {
      const chat = await endedChat(t)
      await chat.claim(CHAT, null)
      const at = isEarlier ? 1 : Date.now()
      await updateState(
        chat.dir,
        CHAT,
        s => ({ ...withTurn(s, at), endedAt: null }),
        () => at,
      )
      const before = await readState(chat.dir, CHAT)
      await chat.publish()
      assert.equal(chat.isPublished(), isEarlier)
      if (!isEarlier) assert.deepEqual(await readState(chat.dir, CHAT), before)
    }
})

test('a native Codex started by its name is found above a hook', async () => {
  const ps: Record<string, string> = { '30': '20 /bin/sh', '20': '10 codex', '10': '1 -zsh' }
  const exec: Run = async args => ({ code: 0, stdout: ps[args.at(-1) ?? ''] ?? '', stderr: '' })

  assert.deepEqual(await ancestorCodex(exec, 30), { pid: 20, cli: null })
  assert.equal(await ancestorCodex(exec, 10), null)
})

test('a chat the same Codex left for another stays ended', async t => {
  const chat = await endedChat(t)
  await chat.claim(LATER_CHAT)

  await chat.publish()

  assert.equal(chat.isPublished(), false)
  assert.equal((await readClaim(chat.dir, 't1'))?.sessionId, LATER_CHAT)
})

test('a chat stays ended while another chat runs in the terminal, or when no person chats in it', async t => {
  const taken = await endedChat(t)
  await taken.claim(LATER_CHAT, process.ppid)
  await taken.publish()

  assert.equal(taken.isPublished(), false)
  assert.equal((await readClaim(taken.dir, 't1'))?.sessionId, LATER_CHAT)

  for (const options of [{ rows: [metaRow('codex_exec')] }, { command: `codex exec resume ${CHAT}` }]) {
    const chat = await endedChat(t, options)
    await chat.publish()

    assert.equal(chat.isPublished(), false)
    assert.equal((await readState(chat.dir, CHAT)).endedAt, NOW - 1000)
    assert.equal((await readClaim(chat.dir, 't1'))?.isEnded, true)
  }
})

test('a chat killed in the middle of a turn comes back with neither the turn nor its helpers running', async t => {
  const chat = await endedChat(t, {
    rows: [metaRow('codex_cli'), turnRow('task_started', 'turn-1')],
    change: s => {
      const helper = { ref: 'helper', kind: 'subagent' as const, name: 'Look' }

      return statusChanged(turnStarted(s, NOW - 5000), o => childStarted(o, helper, NOW - 4000))
    },
  })

  await chat.publish()

  const back = await readState(chat.dir, CHAT)
  assert.equal(back.presence.isTurnRunning, false)
  assert.deepEqual(
    back.ledger.overview?.children.map(c => [c.ref, c.endedAt]),
    [['helper', NOW]],
  )
  assert.equal(chat.isPublished(), true)
})

test('only a resume command names the chat it opens', () => {
  assert.equal(resumedChatOf(`codex resume ${CHAT}`), CHAT)
  assert.equal(resumedChatOf(`/opt/bin/codex --no-daemon resume -m some-model ${CHAT} go on`), CHAT)
  assert.equal(resumedChatOf('codex resume --last'), null)
  assert.equal(resumedChatOf(`codex fork ${CHAT}`), null)
  assert.equal(resumedChatOf('codex'), null)
  assert.equal(
    resumedChatOf(`codex -m=some-model --add-dir /tmp resume --all ${CHAT} compare with ${LATER_CHAT}`),
    CHAT,
  )
  for (const command of [
    `codex exec resume ${CHAT}`,
    `codex e --json resume ${CHAT}`,
    `codex Please resume the work from chat ${CHAT}`,
    `codex resume the work from chat ${CHAT}`,
    `codex fork ${CHAT} then resume ${LATER_CHAT}`,
    `codex --unknown resume ${CHAT}`,
    `codex resume --last ${CHAT}`,
    `vim codex resume ${CHAT}`,
  ])
    assert.equal(resumedChatOf(command), null, command)
})

test('options that take no word, one or several are skipped as Codex reads them', () => {
  for (const options of [
    '--yolo',
    '-mgpt-5',
    '-sread-only --yolo',
    '-ia.png',
    '--image=a.png',
    '-i a.png b.png --search',
  ]) {
    assert.equal(resumedChatOf(`codex ${options} resume ${options} ${CHAT}`), CHAT, options)
    assert.equal(isExecResume(`codex ${options} exec resume ${CHAT}`), true, options)
  }
  assert.equal(resumedChatOf(`codex -i a.png resume ${CHAT}`), null)
  assert.equal(resumedChatOf(`codex resume -i a.png ${CHAT}`), null)
  assert.equal(isExecResume(`codex --image a.png exec resume ${CHAT}`), false)
})

test('a resume with no person in it is told from an interactive one', () => {
  assert.equal(isExecResume(`/opt/bin/codex exec --json resume ${CHAT} go on`), true)
  assert.equal(isExecResume(`codex -m some-model e resume --last`), true)
  assert.equal(isExecResume(`codex resume ${CHAT} exec the plan`), false)
  assert.equal(isExecResume('codex exec Fix the test'), false)
})

test('a hook of a resume with no person in it knows it, however that Codex was started', async () => {
  const under = (codex: string) =>
    isInExecResume(
      async args => ({
        code: 0,
        stdout: args.at(-1) === '300' ? '200 /bin/sh -c node hook.mjs' : `1 ${codex}`,
        stderr: '',
      }),
      300,
    )

  assert.equal(await under(`codex exec resume ${CHAT}`), true)
  assert.equal(await under(`/opt/bin/codex exec resume ${CHAT}`), true)
  assert.equal(await under(`codex resume ${CHAT}`), false)
  assert.equal(await under('-zsh'), false)
})

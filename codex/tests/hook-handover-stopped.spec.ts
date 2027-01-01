import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

import type { SessionSummary } from '../../core/domain/session-tree'
import { followRunningChats, RUNNING_LOOK_MS } from '../../node-host/running-chats'
import { POLL_MS } from '../src/settle'
import { summaryOnWrite } from '../src/summary'
import { chat } from './handover-fixtures'
import { tempDir } from './helpers'

async function stoppedWithAnswer(options: Parameters<typeof chat>[0] = {}) {
  const t = await chat(options)
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()
  t.pass(1_000)
  await t.interrupt()

  return t
}

const isWaitingForMessage = async (t: Awaited<ReturnType<typeof chat>>) => {
  const delivery = (await t.state()).lastActions.i1?.delivery

  return delivery?.state === 'held' && delivery.waitsForMessage === true
}

test('an answer reads as waiting for the next message soon after a stop, with no tab open to ask for it', async () => {
  const t = await chat({ isInApp: false })
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()
  assert.equal(await isWaitingForMessage(t), false)

  t.log('turn_aborted')
  const tries = (2 * POLL_MS) / 100
  for (let i = 0; i < tries && !(await isWaitingForMessage(t)); i++) await sleep(100)
  assert.equal(await isWaitingForMessage(t), true)
})

test('a turn stopped in a terminal is reported as ended soon after, with no message kept and no tab open', async () => {
  let heard: (id: string) => void = () => undefined
  const reports: { isTurnRunning: boolean; writtenAt: number }[] = []
  const t = await chat({
    isInApp: false,
    server: {
      followSaves: given => {
        heard = given
      },
      onWrite: async ({ presence, writtenAt = 0 }) =>
        void reports.push({ isTurnRunning: presence.isTurnRunning, writtenAt }),
    },
  })
  await t.start('Build it')
  const { presence, writtenAt = 0 } = await t.state()
  assert.equal(presence.isTurnRunning, true)
  heard('s1')

  await sleep(1.2 * POLL_MS)
  assert.equal(reports.length, 0)

  t.log('turn_aborted')
  const tries = (1.5 * POLL_MS) / 100
  for (let i = 0; i < tries && reports.length === 0; i++) await sleep(100)
  assert.deepEqual(
    reports.map(r => [r.isTurnRunning, r.writtenAt > writtenAt]),
    [[false, true]],
  )
})

test('a turn stopped in the app ends in its summary within a minute with its tab closed, and no chat with no turn or of another Codex is read', async () => {
  const env = { XDG_STATE_HOME: tempDir() }
  const looked: string[] = []
  const writes: Promise<void>[] = []
  let tick = () => {}
  let onWrite: ReturnType<typeof summaryOnWrite>
  const t = await chat({
    server: {
      followRunning: look => {
        const noted = (id: string) => {
          looked.push(id)
          look(id)
        }
        followRunningChats(env, 'codex', Promise.resolve(process.pid), noted, (ms, fn) => {
          assert.ok(ms < 60_000)
          tick = fn
          return () => {}
        })
      },
      onWrite: s => {
        const write = onWrite?.(s) ?? Promise.resolve()
        writes.push(write)
        return write
      },
    },
  })
  onWrite = summaryOnWrite(
    env,
    t.dir,
    () => t.clock.at,
    process.pid,
    null,
    () => undefined,
  )
  const summaryPath = (id: string) => join(env.XDG_STATE_HOME, 'inbox', 'summaries', `codex-${id}.json`)
  const summary = async () => JSON.parse(await readFile(summaryPath('s1'), 'utf8')) as SessionSummary
  const lookAgain = async () => {
    t.pass(RUNNING_LOOK_MS)
    await tick()
    await t.settled()
    await Promise.all(writes)
  }
  await t.start('Build it')
  await onWrite?.(await t.state())
  const elsewhere = { ...(await summary()), sessionId: 's2', pid: process.pid + 1 }
  await writeFile(summaryPath('s2'), JSON.stringify(elsewhere))

  await lookAgain()
  assert.deepEqual([looked, (await summary()).isTurnRunning], [['s1'], true])

  t.log('turn_aborted')
  await lookAgain()
  assert.deepEqual([looked, (await summary()).isTurnRunning], [['s1', 's1'], false])

  await lookAgain()
  assert.deepEqual(looked, ['s1', 's1'])
})

test('a turn whose Stop hook ran stays ended while Codex has not logged its end', async () => {
  let heard: (id: string) => void = () => undefined
  const t = await chat({
    isInApp: false,
    server: {
      followSaves: given => {
        heard = given
      },
    },
  })
  await t.start('Build it')
  heard('s1')
  await sleep(100)
  await t.hook('Stop', { last_assistant_message: 'Done.' })
  assert.equal((await t.state()).presence.isTurnRunning, false)

  await sleep(1.3 * POLL_MS)
  const { presence, turn } = await t.state()
  assert.equal(presence.isTurnRunning, false)
  assert.equal(turn.cutOff, undefined)
})

test('a turn stays running when the log ends with the turn before it, until its start is overdue', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.stop()
  await t.hook('UserPromptSubmit', { prompt: 'Ship it', turn_id: 'next' })
  await t.look()
  assert.equal((await t.state()).presence.isTurnRunning, true)

  t.pass(POLL_MS)
  await t.look()
  assert.equal((await t.state()).presence.isTurnRunning, false)
})

test('an answer stays older than a message the agent read after it and before the stop', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()
  assert.doesNotMatch(await t.steer('Stop, do not ship'), /Re "Ship it/)
  t.pass(1_000)
  await t.interrupt()
  await t.press('i2', 'No')
  await t.settle()

  assert.match(
    await t.start('And now?'),
    /"Ship it\?": Yes\nThe user pressed this before the last message they typed\..*\nRe "Which port\?": No\nThe prompt is newer/,
  )
})

test('an answer that waits when a chat opens again is older than the message that carries it', async () => {
  const t = await stoppedWithAnswer({ isInApp: false })
  await t.hook('SessionStart', { source: 'resume', cwd: '/repo' })
  t.pass(1_000)

  const beside = await t.start('Do not ship')
  assert.match(beside, /"Ship it\?": Yes\nThe prompt is newer/)
  t.reads(beside)
  await t.stop()
  assert.doesNotMatch(await t.start('And now?'), /Ship it/)
})

test('an automation’s prompt after a stop leaves the answers waiting for a message the person typed', async () => {
  const t = await stoppedWithAnswer()

  assert.doesNotMatch(await t.start('Check the build', { trigger: 'automation_heartbeat_scheduled' }), /Re "Ship it/)
  assert.equal(await t.toolCall(), '')
  assert.equal(await t.stop(), null)
  await t.look()
  assert.equal(await isWaitingForMessage(t), true)
  assert.deepEqual(t.codex.texts(), [])

  assert.match(await t.start('Stop, do not ship'), /"Ship it\?": Yes\nThe prompt is newer/)
})

test('a message typed into the turn an automation started releases the answers', async () => {
  const t = await stoppedWithAnswer()
  await t.start('Check the build', { trigger: 'automation_heartbeat_scheduled' })
  t.pass(1_000)

  assert.match(await t.steer('Go on'), /Re "Ship it\?": Yes/)
})

for (const [name, compacted] of [
  ['$inbox', undefined],
  ['/compact', 'x'.repeat(200_000)],
] as const)
  test(`${name} after a stop leaves the answers waiting, and the next typed message is the newer one`, async () => {
    const t = await stoppedWithAnswer({ isInApp: false })
    await t.turnWithoutPrompt(compacted)
    await t.look()
    assert.equal(await isWaitingForMessage(t), true)

    t.pass(1_000)
    assert.match(await t.start('Stop, do not ship'), /"Ship it\?": Yes\nThe prompt is newer/)
  })

test('an answer whose turn began before the part of the log Inbox reads stays queued, and holds back no later answer', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()
  t.reads(await t.toolCall())
  t.logBytes(5 * 1024 * 1024)
  await t.stop()
  await t.start('What now?')
  assert.equal(await t.delivery('i1'), 'queued')

  await t.press('i2', 'No')
  await t.settle()
  assert.deepEqual(await t.given(await t.toolCall()), ['i2'])
})

async function triedAgain() {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()
  await t.toolCall()
  await t.interrupt()
  await t.settle()
  assert.equal(await t.delivery('i1'), 'unconfirmed')
  assert.ok((await t.state()).ledger.items.some(i => i.id === 'i1'))

  await t.start('Go on')
  await t.press('i1', 'Yes')
  await t.settle()
  assert.equal(await t.delivery('i1'), 'queued')
  assert.ok((await t.state()).ledger.closed.some(c => c.id === 'i1'))

  return t
}

const rowOf = async (t: Awaited<ReturnType<typeof chat>>) =>
  (await t.look()).needsYou.questions.find(q => q.id === 'i1')

test('a lost answer tried again and stopped before the agent reads it waits on its row, and Cancel takes it back', async () => {
  const t = await triedAgain()
  t.pass(1_000)
  await t.interrupt()
  assert.equal(await isWaitingForMessage(t), true)
  assert.notEqual(await rowOf(t), undefined)

  await t.cancel('i1')
  assert.equal((await rowOf(t))?.feedback?.is, 'unconfirmed')
  assert.equal(await t.delivery('i1'), 'unconfirmed')
  assert.ok((await t.state()).ledger.items.some(i => i.id === 'i1'))

  assert.doesNotMatch(await t.start('Do not ship'), /Ship it/)
  assert.equal(await t.toolCall(), '')
  assert.equal(await t.stop(), null)
  assert.deepEqual(t.codex.texts(), [])
})

test('a lost answer tried again that the agent reads settles its question', async () => {
  const t = await triedAgain()
  t.pass(30_000)
  const given = await t.toolCall()
  assert.deepEqual(await t.given(given), ['i1'])
  t.reads(given)
  await t.look()

  const { ledger, lastActions } = await t.state()
  assert.equal(lastActions.i1?.delivery?.state, 'arrived')
  assert.equal(ledger.closed.find(c => c.id === 'i1')?.how, 'answered')
  assert.ok(!ledger.items.some(i => i.id === 'i1'))
})

test('Cancel after a stop puts back the press before it, not an older lost one with the same words', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()
  await t.toolCall()
  await t.interrupt()
  await t.settle()
  assert.equal(await t.delivery('i1'), 'unconfirmed')

  await t.start('Go on')
  await t.press('i1', 'No')
  await t.settle()
  t.pass(30_000)
  t.reads(await t.toolCall())
  await t.look()
  assert.equal(await t.delivery('i1'), 'arrived')

  await t.type('i1', 'Yes')
  await t.settle()
  t.pass(1_000)
  await t.interrupt()
  assert.equal(await isWaitingForMessage(t), true)

  await t.cancel('i1')
  const last = (await t.state()).lastActions.i1
  assert.deepEqual([last?.text, last?.delivery?.state], ['No', 'arrived'])
})

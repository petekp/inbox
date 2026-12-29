import assert from 'node:assert/strict'
import { existsSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { lostTurn } from '../../core/domain/presence'
import { LOG_LAG_MS } from '../src/handover'
import { statePath } from '../src/state'
import { removeStaleMarks, waitingOnWrite } from '../src/waiting-mark'
import { chat, contextOf } from './handover-fixtures'

test('answers given while a turn runs reach the agent beside its next tool result, once, in the order they were given', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'No')
  await t.press('i2', 'Yes')
  assert.equal(await t.toolCall(), '')

  await t.settle()
  const given = await t.toolCall()
  assert.deepEqual(await t.given(given), ['i1', 'i2'])
  assert.equal(await t.toolCall(), '')
  assert.deepEqual((await t.state()).turn.press, { id: 'i2', action: 'answer' })
  assert.equal(await t.delivery('i1'), 'queued')

  t.reads(given)
  await t.beforeCall()
  assert.deepEqual([await t.delivery('i1'), await t.delivery('i2')], ['arrived', 'arrived'])
  assert.deepEqual((await t.state()).sent, [])
  assert.deepEqual(t.codex.texts(), [])
})

test('a Codex that crashed after it was given an answer reads as stopped', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()
  assert.match(await t.toolCall(), /Ship it/)

  await t.crash()
  await t.look()
  assert.ok(lostTurn((await t.state()).presence))
})

test('two tool calls that end together hand an answer over once', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()

  const given = await Promise.all([t.toolCall(), t.toolCall()])
  assert.equal(given.filter(text => text !== '').length, 1)
})

test('a subagent’s tool call leaves the answer for the main agent', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()

  assert.equal(await t.hook('PostToolUse', { agent_id: 'a1' }), null)
  assert.deepEqual(await t.given(await t.toolCall()), ['i1'])
})

test('an answer left at the end of a turn reaches the agent before that turn ends, and then the turn ends', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()

  const given = (await t.stop()) ?? ''
  assert.deepEqual(await t.given(given), ['i1'])
  assert.equal((await t.state()).presence.isTurnRunning, true)

  t.reads(given, 'user')
  assert.equal(await t.stop(), null)
  assert.equal(await t.delivery('i1'), 'arrived')
  assert.equal((await t.state()).presence.isTurnRunning, false)
  assert.deepEqual(t.codex.texts(), [])
})

test('a reply given twice at the end of one turn reads arrived only once the agent read each', async () => {
  const t = await chat()
  await t.start('Build it')
  const reply = async () => {
    await t.type('i3', 'Which one is <b> & "c"?')
    await t.settle()

    return (await t.stop()) ?? ''
  }
  t.reads(await reply(), 'user')
  t.pass(1_000)
  const again = await reply()
  assert.match(again, /^From the user, in Inbox: /)
  await t.look()
  assert.equal(await t.delivery('i3'), 'queued')

  t.reads(again, 'user')
  assert.equal(await t.stop(), null)
  assert.equal(await t.delivery('i3'), 'arrived')
})

test('an answer that Cancel can still take back when the turn ends is sent once that time is over', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  assert.equal(await t.stop(), null)
  assert.deepEqual(t.codex.texts(), [])

  await t.settle()
  assert.equal(t.codex.texts().length, 1)
})

test('an answer to an open dialog waits for the turn to end, and the one after it goes beside its prompt', async () => {
  const t = await chat()
  await t.update(s => {
    const [first, ...rest] = s.ledger.items
    assert.ok(first)
    const dialog = { callId: 'c1', index: 0, question: first.ask }

    return { ...s, ledger: { ...s.ledger, items: [{ ...first, dialog }, ...rest] } }
  })
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.press('i2', 'Yes')
  await t.settle()

  assert.equal(await t.toolCall(), '')
  assert.equal(await t.stop(), null)
  assert.equal(t.codex.texts().length, 1)
  await t.look()
  assert.equal(t.codex.texts().length, 1)

  assert.deepEqual(await t.given(await t.start(t.codex.take())), ['i2'])
  assert.equal(await t.delivery('i1'), 'arrived')
})

test('answers too long to give together are handed over a tool call apart', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.type('i1', 'é'.repeat(2_400))
  await t.type('i2', 'é'.repeat(2_400))
  await t.settle()

  const given = await t.toolCall()
  assert.deepEqual(await t.given(given), ['i1'])
  t.reads(given)
  await t.beforeCall()
  assert.deepEqual(await t.given(await t.toolCall()), ['i2'])
})

for (const end of ['the next prompt', 'the tab'] as const)
  test(`an answer its turn ended without reads not confirmed at ${end}, and is never sent again`, async () => {
    const t = await chat()
    await t.start('Build it')
    await t.press('i1', 'Yes')
    await t.settle()
    await t.toolCall()
    await t.stop()
    await t.look()
    assert.equal(await t.delivery('i1'), 'queued')

    if (end === 'the next prompt') await t.start('Leave it')
    else {
      t.pass(LOG_LAG_MS)
      await t.look()
    }
    assert.equal(await t.delivery('i1'), 'unconfirmed')
    await t.look()
    assert.equal(await t.toolCall(), '')
    assert.deepEqual(t.codex.texts(), [])
  })

test('the person’s words come after what Inbox says of its rows', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'No')
  await t.settle()

  const given = await t.toolCall()
  assert.ok(given.includes('"Ship it?" → No'))
  assert.ok(given.lastIndexOf('"Ship it?" → No') < given.indexOf('<inbox_message'))
})

test('without approved hooks an answer goes to Codex’s queue, and after a stop its row opens again', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.update(s => ({ ...s, hooksTrust: 'untrusted' }))
  await t.press('i1', 'Yes')
  await t.settle()
  assert.equal(t.codex.texts().length, 1)

  await t.interrupt()
  await t.press('i2', 'Yes')
  await t.settle()
  assert.equal(t.codex.texts().length, 1)
  assert.equal(await t.delivery('i2'), 'failed')
  assert.ok((await t.state()).ledger.items.some(i => i.id === 'i2'))
})

test('the folder that starts the hook’s Node exists only while a running turn has an answer to hand over', async () => {
  const t = await chat()
  const mark = waitingOnWrite(t.dir)
  const isMarked = async () => {
    await mark(await t.state())

    return existsSync(join(t.dir, 'waiting'))
  }
  await t.start('Build it')
  assert.equal(await isMarked(), false)
  await t.press('i1', 'Yes')
  await t.settle()
  assert.equal(await isMarked(), true)

  await t.toolCall()
  assert.equal(await isMarked(), false)
})

test('a chat that ended, or stopped without an end, leaves no mark that starts Node', async () => {
  const t = await chat()
  const folder = join(t.dir, 'waiting')
  const mark = waitingOnWrite(t.dir)
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()
  const state = await t.state()
  await mark(state)
  await t.hook('SessionEnd')
  assert.equal(existsSync(folder), false)

  await mark({ ...state, sessionId: 's2' })
  await removeStaleMarks(t.dir)
  assert.equal(existsSync(folder), true)
  const longAgo = new Date(Date.now() - 60 * 60_000)
  utimesSync(join(folder, 's2'), longAgo, longAgo)
  await removeStaleMarks(t.dir)
  assert.equal(existsSync(folder), false)
})

test('another chat’s tool call leaves the old mark of a chat whose answer still waits', async () => {
  const t = await chat()
  const folder = join(t.dir, 'waiting')
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()
  await waitingOnWrite(t.dir)(await t.state())
  const longAgo = new Date(Date.now() - 60 * 60_000)
  utimesSync(join(folder, 's1'), longAgo, longAgo)

  await t.hook('PostToolUse', { session_id: 's2' })
  assert.equal(existsSync(join(folder, 's1')), true)
})

test('an old mark of a chat whose state cannot be read stops no other chat’s hook', async () => {
  const t = await chat()
  const folder = join(t.dir, 'waiting')
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()
  await waitingOnWrite(t.dir)({ ...(await t.state()), sessionId: 's2' })
  writeFileSync(statePath(t.dir, 's2'), '{')
  const longAgo = new Date(Date.now() - 60 * 60_000)
  utimesSync(join(folder, 's2'), longAgo, longAgo)

  assert.notEqual(contextOf(await t.hook('PostToolUse')), '')
})

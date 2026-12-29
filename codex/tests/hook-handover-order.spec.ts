import assert from 'node:assert/strict'
import { test } from 'node:test'

import { allRows, settledLabel } from '../../core/view/rows'
import { chat } from './handover-fixtures'

const lastWordOn = (ask: string, given: string) => given.slice(given.lastIndexOf(`"${ask}"`))

test('an answer waits while an earlier send may still be on its way, and follows once that time is over', async () => {
  const t = await chat()
  t.sends.code = 1
  await t.press('i1', 'Yes')
  await t.settle()
  assert.equal(await t.delivery('i1'), 'unconfirmed')

  await t.start('Build it')
  await t.press('i2', 'No')
  await t.settle()
  assert.equal(await t.toolCall(), '')
  t.pass(30_000)
  assert.deepEqual(await t.given(await t.toolCall()), ['i2'])
})

test('an answer never goes ahead of a message typed into Codex’s queue before it', async () => {
  const t = await chat()
  await t.start('Build it')
  t.codex.add('Go ahead and ship', t.clock.at)
  t.pass(100)
  await t.press('i1', 'No')
  await t.settle()

  assert.equal(await t.toolCall(), '')
  assert.equal(await t.stop(), null)
  const [typed, answer] = t.codex.texts()
  assert.equal(typed, 'Go ahead and ship')
  assert.match(answer ?? '', /Ship it\?.*No/)
})

test('an answer pressed before a message was typed into Codex’s queue goes ahead of it', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  t.codex.add('Stop, do not ship', t.clock.at)
  t.pass(100)
  await t.press('i2', 'Yes')
  await t.settle()

  assert.deepEqual(await t.given(await t.toolCall()), ['i1'])
})

test('an answer waits when Codex does not say what its queue holds, and is sent once the turn is over', async () => {
  const t = await chat({ isListRefused: true })
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()

  assert.equal(await t.toolCall(), '')
  assert.equal(await t.delivery('i1'), 'queued')
  assert.equal(await t.stop(), null)
  assert.equal(t.codex.texts().length, 1)
})

test('a withdrawn answer does not come back with a later change to another row', async () => {
  const t = await chat({ isInApp: false })
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.press('i2', 'Yes')
  await t.settle()
  await t.interrupt()

  const beside = await t.start('Stop, do not ship')
  assert.match(beside, /Ship it\?.*Yes[\s\S]*The prompt is newer/)
  await t.beforeCall()
  await t.type('i2', 'No')
  await t.settle()
  const given = await t.toolCall()
  assert.deepEqual(await t.given(given), ['i2'])
  assert.doesNotMatch(given.slice(given.indexOf('<inbox_message')), /Ship it/)
})

test('the last answer on each row is the last one the agent reads', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.press('i2', 'Yes')
  await t.settle()
  await t.type('i2', 'No')
  t.pass(8_000)
  await t.type('i1', 'No')
  await t.settle()

  const given = await t.toolCall()
  assert.match(lastWordOn('Ship it?', given), /^"Ship it\?": No/)
  assert.match(lastWordOn('Which port?', given), /^"Which port\?": No/)
})

test('an answer changed and changed back by Cancel keeps its place before a later answer', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()
  await t.press('i2', 'No')
  await t.settle()
  await t.type('i1', 'No')
  assert.equal(await t.toolCall(), '')
  await t.cancel('i1')

  assert.equal(await t.delivery('i1'), 'queued')
  const given = await t.toolCall()
  assert.deepEqual(await t.given(given), ['i1', 'i2'])
  assert.match(lastWordOn('Ship it?', given), /^"Ship it\?": Yes/)
})

test('an answer changed after the agent was given the first one follows it at the next tool call', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()
  const first = await t.toolCall()
  await t.type('i1', 'No')
  await t.settle()
  assert.equal(await t.toolCall(), '')

  t.reads(first)
  await t.beforeCall()
  assert.match(lastWordOn('Ship it?', await t.toolCall()), /^"Ship it\?": No/)
})

for (const isInApp of [true, false])
  test(`after a stop, answers wait for the next typed message and go beside it, ${isInApp ? 'in the app' : 'in the CLI'}`, async () => {
    const t = await chat({ isInApp })
    await t.start('Build it')
    await t.press('i1', 'Yes')
    await t.settle()
    t.pass(1_000)
    await t.interrupt()
    await t.press('i2', 'Yes')
    await t.settle()
    await t.look()
    const waits = async (id: string) => {
      const delivery = (await t.state()).lastActions[id]?.delivery

      return delivery?.state === 'held' && delivery.waitsForMessage === true
    }
    assert.deepEqual([await waits('i1'), await waits('i2')], [true, true])
    const drawn = allRows(await t.look()).filter(r => r.id === 'i1' || r.id === 'i2')
    assert.deepEqual(
      drawn.map(r => r.state.is === 'settled' && [settledLabel(r.state), r.state.canUndo]),
      [
        ['↳ Not sent until you write: Yes', true],
        ['↳ Not sent until you write: Yes', true],
      ],
    )
    assert.deepEqual(t.codex.texts(), [])

    const beside = await t.start('Go on, but do not deploy', { beforeHook: async () => void (await t.look()) })
    assert.match(beside, /"Ship it\?": Yes\nRe "Which port\?": Yes\nThe prompt is newer/)
    t.reads(beside)
    await t.beforeCall()
    assert.deepEqual([await t.delivery('i1'), await t.delivery('i2')], ['arrived', 'arrived'])
  })

test('an answer pressed right before a typed message goes beside it when the tab sees the turn start before the hook does', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.stop()
  t.pass(1_000)
  await t.press('i1', 'Yes')

  const beside = await t.start('Do not ship it', { beforeHook: async () => void (await t.look()) })
  assert.match(beside, /"Ship it\?": Yes\nThe prompt is newer/)
})

test('a message the app had queued before a stop says nothing about which came first', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()
  await t.interrupt()

  const beside = await t.start('Do not ship it', { trigger: 'queue' })
  assert.match(beside, /"Ship it\?": Yes/)
  assert.doesNotMatch(beside, /The prompt is newer/)
})

test('a turn whose prompt hook never runs still reads as running after a while', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.stop()
  t.log('task_started')
  await t.update(s => ({ ...s, heard: { ...s.heard, promptTurns: [] } }))
  await t.look()
  assert.equal((await t.state()).presence.isTurnRunning, false)
  t.pass(6_000)
  await t.look()
  assert.equal((await t.state()).presence.isTurnRunning, true)
})

test('Cancel takes back an answer that waits after a stop, and its question opens again', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()
  await t.interrupt()
  await t.cancel('i1')

  assert.ok((await t.state()).ledger.items.some(i => i.id === 'i1'))
  assert.doesNotMatch(await t.start('Go on'), /Re "Ship it/)
})

test('a message typed while Codex’s queue still holds an answer names that answer, since the agent reads it later', async () => {
  const t = await chat()
  await t.press('i1', 'Yes')
  await t.settle()
  assert.equal(t.codex.texts().length, 1)

  assert.match(await t.start('Do not ship it'), /you may still get the user's earlier answer to \\?"Ship it\?\\?": Yes/)
})

test('an answer changed after a stop goes beside the next message with the change last', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.interrupt()
  await t.press('i1', 'Yes')
  await t.settle()
  await t.type('i1', 'No, keep it')
  await t.settle()
  assert.deepEqual(t.codex.texts(), [])

  const beside = await t.start('Go on')
  const [yes, no] = [beside.indexOf('Re "Ship it?": Yes'), beside.indexOf('Re "Ship it?": No, keep it')]
  assert.ok(yes >= 0 && yes < no)
})

test('an answer that comes due while its turn ends still reaches the agent in that turn', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()
  const kept = await t.state()
  await t.update(s => ({ ...s, kept: [] }))
  const ending = t.stop()
  await t.update(s => ({ ...s, kept: kept.kept }))

  const given = await ending
  assert.ok(given === null ? t.codex.texts().length === 1 : (await t.given(given)).includes('i1'))
})

test('an answer too long to go beside a message is refused after a stop, and its row opens again', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.type('i1', 'é'.repeat(5_000))
  await t.settle()
  await t.interrupt()

  assert.equal(await t.delivery('i1'), 'failed')
  assert.deepEqual(t.codex.texts(), [])
})

for (const end of ['stopped', 'completed'] as const)
  test(`when a chat opens again after its turn was ${end}, a kept answer ${end === 'stopped' ? 'waits' : 'is sent'}`, async () => {
    const t = await chat()
    await t.start('Build it')
    await t.press('i1', 'Yes')
    await t.settle()
    t.log(end === 'stopped' ? 'turn_aborted' : 'task_complete')
    await t.hook('SessionStart', { source: 'resume', cwd: '/repo' })

    assert.equal(await t.delivery('i1'), end === 'stopped' ? 'held' : 'queued')
    assert.equal(t.codex.texts().length, end === 'stopped' ? 0 : 1)
  })

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { allRows, settledLabel } from '../../core/view/rows'
import { SETTLE_WINDOW_MS } from '../src/settle'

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

test('a message waiting in the app’s own store says nothing about an answer pressed while the turn ran', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.stop()

  assert.doesNotMatch(await t.start('Do not ship it'), /The prompt is newer/)
})

test('an answer says the prompt is newer when no view saw the stop before it', async () => {
  const t = await chat({ isInApp: false })
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()
  t.log('turn_aborted')
  t.pass(100)

  assert.match(await t.start('Stop, do not ship'), /"Ship it\?": Yes\nThe prompt is newer/)
})

for (const trigger of ['composer', 'queue'])
  test(`a reply typed after a stop on a row whose answer waits reaches the agent after that answer, by a prompt from the ${trigger}`, async () => {
    const t = await chat()
    await t.start('Build it')
    await t.press('i1', 'Yes')
    await t.settle()
    await t.interrupt()
    await t.type('i1', 'No')
    await t.settle()

    const beside = await t.start('Go on', { trigger })
    const read = [beside, await t.toolCall(), await t.stop(), ...t.codex.texts()].join('\n')
    assert.match(read, /Re "Ship it\?": Yes\n.*answered again.*\nRe "Ship it\?": No/)
    assert.equal(read.split('Re "Ship it?": Yes').length, 2)
  })

test('an answer whose later reply was refused never goes to the agent alone', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()
  await t.interrupt()
  await t.type('i1', 'é'.repeat(5_000))
  await t.settle()
  assert.equal(await t.delivery('i1'), 'failed')

  const beside = await t.start('Go on')
  assert.doesNotMatch([beside, await t.toolCall(), await t.stop()].join('\n'), /Re "Ship it\?": Yes/)
})

test('an answer whose change is taken back after a stop opens its question again', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()
  await t.type('i1', 'No')
  await t.settle()
  await t.interrupt()
  await t.cancel('i1')

  assert.ok((await t.state()).ledger.items.some(item => item.id === 'i1'))
  assert.doesNotMatch([await t.start('Go on'), await t.toolCall(), await t.stop()].join('\n'), /": Yes|→ Yes/)
})

test('a reply typed on a row whose typed answer the agent has not read goes with it, marked as the later one', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.type('i1', 'Yes, ship it')
  await t.settle()
  await t.type('i1', 'No')
  await t.settle()

  const given = await t.toolCall()
  assert.match(given, /Re "Ship it\?": Yes, ship it\n.*answered again.*\nRe "Ship it\?": No/)
  t.reads(given)
  await t.beforeCall()
  assert.equal(await t.delivery('i1'), 'arrived')
})

test('an option pressed after a typed answer the agent has not read leaves the typed words in the message', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.type('i1', 'Ship it, but keep the logs')
  await t.settle()
  await t.press('i1', 'No')
  await t.settle()

  assert.match(await t.toolCall(), /": Ship it, but keep the logs\n.*answered again.*\nRe "Ship it\?": No\n/)
})

test('an answer never goes to the agent alone when the reply typed after it is too long for a hook', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()
  await t.type('i1', 'é'.repeat(4_250))
  await t.settle()

  assert.equal(await t.toolCall(), '')
  assert.equal(await t.stop(), null)
  await t.look()
  assert.equal(t.codex.texts().length, 1)
  assert.match(t.codex.texts()[0] ?? '', /": Yes\n.*answered again.*\nRe "Ship it\?": é/)
})

test('an answer beside a prompt reads as not confirmed when Codex ended the prompt’s hook before it read what the hook gave', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.stop()
  t.pass(1_000)
  await t.press('i1', 'Yes')
  assert.match(await t.start('Go on'), /"Ship it\?": Yes/)
  await t.beforeCall()
  assert.equal(await t.delivery('i1'), 'queued')

  await t.stop()
  await t.start('What now?')
  assert.equal(await t.delivery('i1'), 'unconfirmed')
})

test('the end of a turn gives the answer alone, and the next prompt lists what is open', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()

  const given = (await t.stop()) ?? ''
  assert.match(given, /^inbox: the user sent this message[\s\S]*Re "Ship it\?": Yes\n<\/inbox_message>$/)
  t.reads(given, 'user')
  await t.stop()
  assert.match(await t.start('Go on'), /Which port\?[\s\S]*Closed since you last read the inbox:\n- "Ship it\?" → Yes/)
})

test('an answer reads as not sent once a turn after the stop ran without the inbox’s hooks', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()
  await t.interrupt()
  await t.turnWithoutHooks()
  await t.look()

  assert.equal(await t.delivery('i1'), 'failed')
  assert.deepEqual(t.codex.texts(), [])
  await t.press('i2', 'Yes')
  await t.settle()
  assert.equal(await t.delivery('i2'), 'queued')
})

test('an answer too long for a hook never follows the message typed after a stop no view saw', async () => {
  const t = await chat({ isInApp: false })
  await t.start('Build it')
  await t.type('i1', 'é'.repeat(4_250))
  await t.settle()
  t.log('turn_aborted')
  await t.start('Stop, do not ship')
  assert.equal(await t.delivery('i1'), 'failed')

  await t.stop()
  await t.look()
  assert.deepEqual(t.codex.texts(), [])
})

test('an answer whose Cancel is over waits for one pressed before it that is still held', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.type('i2', '8080')
  t.pass(SETTLE_WINDOW_MS - 2_000)
  await t.press('i3', 'No')
  t.pass(2_500)
  await t.look()
  assert.equal(await t.toolCall(), '')

  await t.settle()
  assert.match(await t.toolCall(), /Ship it[\s\S]*8080[\s\S]*Re "Why/)
})

test('a message typed at an unknown time in another agent’s turn says nothing about an answer pressed in it', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.press('i1', 'Yes')
  await t.settle()
  await t.interrupt()
  t.pass(1_000)
  await t.start('<hc from="t1">The review is in.</hc>')
  t.pass(1_000)
  await t.press('i2', 'No')
  await t.settle()
  await t.stop()

  const beside = await t.start('Use port 80')
  assert.match(beside, /"Ship it\?": Yes\nThe prompt is newer/)
  assert.match(beside, /"Which port\?": No\n(?!The)/)
})

test('an answer that does not fit beside a prompt holds back the ones pressed after it', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.type('i1', 'a'.repeat(5_000))
  await t.type('i2', 'b'.repeat(5_000))
  await t.press('i3', 'Yes')
  await t.settle()
  await t.interrupt()

  const beside = await t.start('Go on')
  assert.match(beside, /aaaa/)
  assert.doesNotMatch(beside, /bbbb|Re "Why\?"/)
  t.reads(beside)
  await t.beforeCall()
  assert.match(await t.toolCall(), /bbbb[\s\S]*Re "Why\?": Yes/)
})

for (const isSteered of [false, true])
  test(`after a stop another agent’s message leaves the answer for the person’s next one, ${isSteered ? 'typed into that turn' : 'in a later turn'}`, async () => {
    const t = await chat({ isInApp: false })
    await t.start('Build it')
    await t.press('i1', 'Yes')
    await t.settle()
    await t.interrupt()
    t.pass(1_000)

    const read = [await t.start('<hc from="t1">The review is in.</hc>'), await t.toolCall()]
    await t.look()
    assert.equal((await t.state()).presence.isTurnRunning, true)
    if (!isSteered) read.push((await t.stop()) ?? '')
    assert.doesNotMatch(read.join('\n'), /Re "Ship it/)
    assert.equal(await t.delivery('i1'), 'held')
    assert.deepEqual(t.codex.texts(), [])

    t.pass(1_000)
    const typed = 'Stop, do not ship'
    const beside = isSteered ? await t.steer(typed) : await t.start(typed)
    assert.match(beside, /"Ship it\?": Yes\nThe prompt is newer/)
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

test('a reply typed on an answer pressed after a stop goes beside the next message with that answer', async () => {
  const t = await chat()
  await t.start('Build it')
  await t.interrupt()
  await t.press('i1', 'Yes')
  await t.settle()
  await t.type('i1', 'No, keep it')
  await t.settle()
  assert.deepEqual(t.codex.texts(), [])

  const beside = await t.start('Go on')
  assert.match(beside, /Re "Ship it\?": Yes\n.*answered again.*\nRe "Ship it\?": No, keep it\nThe prompt is newer/)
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

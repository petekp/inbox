import assert from 'node:assert/strict'
import { test } from 'node:test'

import { TOOL_FIELDS } from '../../core/domain/tool-schemas'
import { press } from '../../core/runtime/host-press'
import { recorded } from '../../core/runtime/session-presses'
import { NO_HOLDS } from '../../core/view/timing'
import { fakeHost } from '../../tests/session-fake-host'
import { handleHook } from '../src/hook'
import { sessionStore } from '../src/state'
import { CODEX } from '../src/texts'
import { hookDeps, input, tempDir } from './helpers'

async function asked() {
  const dir = tempDir()
  const world = { clock: 1000 }
  const now = () => world.clock
  const deps = hookDeps(dir, now)
  const hook = (event: string, fields = {}) => handleHook(input(event, fields), deps).then(out => JSON.stringify(out))
  await hook('SessionStart', { cwd: tempDir(), source: 'startup' })
  const store = sessionStore(dir, 's1', now)
  const question = { kind: 'question', ask: 'Deploy to production?', options: ['Yes', 'No'] }
  await store.update(s => recorded(CODEX, s, 'record', question, now(), TOOL_FIELDS, null).state)
  const id = (await store.read()).ledger.items[0]?.id
  assert.ok(id)
  const host = { ...fakeHost(async () => null).host, ...store }
  const type = async (text: string) => {
    await press(host, { action: 'type', id, text }, false, NO_HOLDS)
    world.clock += 100
  }
  const delivery = async () => (await store.read()).lastActions[id]?.delivery?.state

  return { world, hook, type, delivery }
}

const STOP = { prompt: 'stop, do not deploy', turn_id: 't1' }

test('an answer still waiting for Cancel goes beside the message typed after it, and reads as arrived once that turn runs', async () => {
  const { hook, type, delivery } = await asked()
  await type('Yes')

  assert.doesNotMatch(await hook('UserPromptSubmit', { prompt: 'Look around', agent_id: 'a1' }), /The prompt is newer/)
  assert.equal(await delivery(), 'held')

  assert.match(await hook('UserPromptSubmit', STOP), /Deploy to production\?.*Yes.*The prompt is newer/)
  assert.equal(await delivery(), 'queued')
  await hook('PreToolUse', { turn_id: 't1', tool_name: 'Bash', tool_input: { command: 'ls' } })
  assert.equal(await delivery(), 'arrived')
})

test('an answer beside a prompt whose turn never showed that it ran reads not confirmed at the next prompt', async () => {
  const { hook, type, delivery } = await asked()
  await type('Yes')
  await hook('UserPromptSubmit', STOP)

  const next = await hook('UserPromptSubmit', { prompt: 'what is left?', turn_id: 't2' })

  assert.doesNotMatch(next, /The prompt is newer/)
  assert.equal(await delivery(), 'unconfirmed')
})

test('an answer longer than Codex keeps beside a prompt keeps waiting for Cancel', async () => {
  const { hook, type, delivery } = await asked()
  await type('Yes, and then this. '.repeat(700))

  const out = await hook('UserPromptSubmit', STOP)

  assert.doesNotMatch(out, /The prompt is newer/)
  assert.equal(await delivery(), 'held')
})

test('an answer pressed while a turn runs stays out of the prompts Codex reads in that turn and right after it', async () => {
  const { world, hook, type, delivery } = await asked()
  await hook('UserPromptSubmit', { prompt: 'Write the README', turn_id: 't1' })
  world.clock += 100
  await type('Yes')

  assert.doesNotMatch(await hook('UserPromptSubmit', STOP), /The prompt is newer/)
  world.clock += 100
  await hook('Stop', { turn_id: 't1', last_assistant_message: 'Done.' })
  world.clock += 100
  assert.doesNotMatch(await hook('UserPromptSubmit', { ...STOP, turn_id: 't2' }), /The prompt is newer/)
  assert.equal(await delivery(), 'held')
})

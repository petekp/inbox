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

test('an answer still waiting for Cancel goes beside the message typed after it, and a subagent prompt leaves it waiting', async () => {
  const dir = tempDir()
  const now = () => 1000
  const deps = hookDeps(dir, now)
  await handleHook(input('SessionStart', { cwd: tempDir(), source: 'startup' }), deps)
  const store = sessionStore(dir, 's1', now)
  const asked = { kind: 'question', ask: 'Deploy to production?', options: ['Yes', 'No'] }
  await store.update(s => recorded(CODEX, s, 'record', asked, now(), TOOL_FIELDS, null).state)
  const id = (await store.read()).ledger.items[0]?.id
  assert.ok(id)
  await press(
    { ...fakeHost(async () => null).host, ...store },
    { action: 'answer', id, option: 'Yes' },
    false,
    NO_HOLDS,
  )

  const sub = await handleHook(input('UserPromptSubmit', { prompt: 'Look around', agent_id: 'a1' }), deps)
  assert.doesNotMatch(JSON.stringify(sub), /The typed message is newer/)
  assert.equal((await store.read()).lastActions[id]?.delivery?.state, 'held')

  const main = await handleHook(input('UserPromptSubmit', { prompt: 'stop, do not deploy', turn_id: 't1' }), deps)
  assert.match(JSON.stringify(main), /Deploy to production\?.*Yes.*The typed message is newer/)
  assert.equal((await store.read()).lastActions[id]?.delivery?.state, 'arrived')
})

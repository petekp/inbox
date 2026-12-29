import { afterEach, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { TOOL_FIELDS } from '../../core/domain/tool-schemas'
import { pressOn, recorded } from '../../core/runtime/session-presses'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { handleHook } from '../src/hook'
import { agyStore } from '../src/state'
import { ANTIGRAVITY } from '../src/texts'

const NOW = 1_800_000_000_000
const ID = 'root-1'
const folders: string[] = []

afterEach(async () => {
  for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true })
})

test('an answer still waiting for Cancel goes beside the message typed after it, and reads as arrived', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agy-typed-'))
  folders.push(dir)
  const hook = (payload: Record<string, unknown>) =>
    handleHook(
      JSON.stringify({ conversationId: ID, rootConversationId: ID, lastUserInput: '', cwd: null, ...payload }),
      {
        dir,
        now: () => NOW,
        run: async () => ({ code: 1, stdout: '', stderr: '' }),
        activation: async () => ({
          isHost: true,
          mode: 'herdr',
          terminal: 't1',
          process: '4242-start',
          agyPath: '/opt/agy/bin/agy',
        }),
        startUpdate: () => undefined,
        log: () => undefined,
      },
    )
  await hook({ hookEventName: 'SessionStart' })
  const asked = { kind: 'question', ask: 'Deploy to production?', options: ['Yes', 'No'] }
  const store = agyStore.sessionStore(dir, ID, () => NOW)
  await store.update(s => recorded(ANTIGRAVITY, s, 'record', asked, NOW, TOOL_FIELDS, null).state)
  const id = (await store.read()).ledger.items[0]?.id
  if (id === undefined) throw new Error('no question')
  await store.update(s => {
    const drawn = { settleWindowMs: SETTLED_MS, holds: NO_HOLDS }
    const pressed = pressOn(s, { action: 'answer', id, option: 'Yes' }, NOW, drawn, {
      comparePage: '',
      compareInBackground: false,
    })
    if ('stale' in pressed) throw new Error('the press was refused')

    return { ...s, ledger: pressed.ledger, lastActions: { ...s.lastActions, ...pressed.lasts } }
  })
  expect((await store.read()).lastActions[id]?.delivery?.state).toBe('held')

  const out = await hook({
    hookEventName: 'PreInvocation',
    invocationNum: 0,
    initialNumSteps: 1,
    lastUserInput: 'stop, do not deploy',
  })

  expect(JSON.stringify(out)).toContain('Deploy to production?')
  expect(JSON.stringify(out)).toContain('The typed message is newer.')
  expect((await store.read()).lastActions[id]?.delivery?.state).toBe('arrived')
})

import { expect, test } from 'bun:test'

import { hooksJson } from '../src/hooks-registration'
import { fixture } from './replay'

type Recorded = { hooksJson: Record<string, Record<string, unknown[]>> }

const shapeOf = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(shapeOf)
    : typeof value === 'object' && value !== null
      ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shapeOf(v)]))
      : typeof value

test('PreToolUse runs the permission hook only for the three inbox tools, each matched by its exact name', () => {
  const built = hooksJson('node ./hook.js', 'node ./approve.js').inbox
  expect(Object.keys(built ?? {})).toEqual(['SessionStart', 'PreInvocation', 'PostToolUse', 'Stop', 'PreToolUse'])
  expect(built?.PreToolUse).toEqual(
    ['mcp_inbox_inbox_record', 'mcp_inbox_inbox_close', 'mcp_inbox_inbox_order_prs'].map(matcher => ({
      matcher,
      hooks: [{ type: 'command', command: 'node ./approve.js', timeout: 30 }],
    })),
  )
})

test('each event the probe registered has the shape of the hooks.json agy 1.5.28 loaded and ran', () => {
  const recorded = Object.values(fixture<Recorded>('spike-plugin.json').hooksJson)[0]
  const built = hooksJson('node ./hook.js', 'node ./approve.js').inbox
  if (!recorded || !built) throw new Error('a hooks.json has no group')
  for (const [event, entries] of Object.entries(built))
    if (event !== 'PreToolUse') expect(shapeOf(entries)).toEqual(shapeOf(recorded[event]))
  expect(built.PostToolUse).toEqual([
    { matcher: '*', hooks: [{ type: 'command', command: 'node ./hook.js', timeout: 30 }] },
  ])
})

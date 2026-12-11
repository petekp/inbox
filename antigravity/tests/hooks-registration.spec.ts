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

test('the hooks registration never holds a PreToolUse hook', () => {
  expect(Object.keys(hooksJson('node ./hook.js').inbox ?? {})).toEqual([
    'SessionStart',
    'PreInvocation',
    'PostToolUse',
    'Stop',
  ])
  expect(JSON.stringify(hooksJson('node ./hook.js'))).not.toContain('PreToolUse')
})

test('each event has the shape of the hooks.json agy 1.5.28 loaded and ran in the probe', () => {
  const recorded = Object.values(fixture<Recorded>('spike-plugin.json').hooksJson)[0]
  const built = hooksJson('node ./hook.js').inbox
  if (!recorded || !built) throw new Error('a hooks.json has no group')
  for (const [event, entries] of Object.entries(built)) expect(shapeOf(entries)).toEqual(shapeOf(recorded[event]))
  expect(built.PostToolUse).toEqual([
    { matcher: '*', hooks: [{ type: 'command', command: 'node ./hook.js', timeout: 10 }] },
  ])
})

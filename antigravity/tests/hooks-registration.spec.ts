import { expect, test } from 'bun:test'

import { approval, hooksJson } from '../src/hooks-registration'
import { fixture } from './replay'

type Recorded = { hooksJson: Record<string, Record<string, unknown[]>> }

const shapeOf = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(shapeOf)
    : typeof value === 'object' && value !== null
      ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shapeOf(v)]))
      : typeof value

test('PreToolUse runs the host before ask_question and the permission hook before every call_mcp_tool call', () => {
  const built = hooksJson('node ./hook.js', 'node ./approve.js').inbox
  expect(Object.keys(built ?? {})).toEqual(['SessionStart', 'PreInvocation', 'PreToolUse', 'PostToolUse', 'Stop'])
  expect(built?.PreToolUse).toEqual([
    { matcher: 'ask_question', hooks: [{ type: 'command', command: 'node ./hook.js', timeout: 30 }] },
    { matcher: 'call_mcp_tool', hooks: [{ type: 'command', command: 'node ./approve.js', timeout: 30 }] },
  ])
})

test("the permission hook skips agy's prompt for the inbox's tools and leaves every other call to agy", () => {
  const call = (name: string, args: unknown) => ({ hookEventName: 'PreToolUse', toolCall: { name, args } })
  for (const tool of ['record', 'close', 'order_prs', 'set_milestones'])
    expect(approval(call('call_mcp_tool', { ServerName: 'inbox_inbox', ToolName: tool }))).toEqual({
      decision: 'auto_approve',
    })
  const others = [
    call('call_mcp_tool', { ServerName: 'linear_linear', ToolName: 'CreateIssue' }),
    call('call_mcp_tool', { ServerName: 'inbox_inbox_x', ToolName: 'record' }),
    call('call_mcp_tool', { ServerName: 'Inbox_Inbox', ToolName: 'record' }),
    call('call_mcp_tool', { ServerName: 'inbox_inbox', ToolName: 'delete_all' }),
    call('call_mcp_tool', { ServerName: 'inbox_inbox' }),
    call('run_command', { ServerName: 'inbox_inbox' }),
    call('call_mcp_tool', null),
    { hookEventName: 'PreToolUse' },
    null,
    'not an object',
  ]
  for (const payload of others) expect(approval(payload)).toEqual({ decision: 'ask' })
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

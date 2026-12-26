import { ASK_QUESTION, HOOK_EVENTS } from './hook-events'
import type { HookEventName } from './hook-events'
import { INBOX_SERVER, OPEN_TOOL } from './texts'
import { isAgentTool } from '../../core/runtime/tools'

/** agy's default. It is above the 10-second wait for a session's lock, so a hook that waits still finishes. */
const HOOK_TIMEOUT_SECONDS = 30

type CommandHook = { type: 'command'; command: string; timeout: number }

type ToolHooks = { matcher: string; hooks: CommandHook[] }

type HooksJson = Record<string, Partial<Record<HookEventName, (CommandHook | ToolHooks)[]>>>

/** The tool agy's model calls an MCP tool through when agy lists it by name only, as it lists the inbox's. */
export const CALL_MCP_TOOL = 'call_mcp_tool'

/**
 * The plugin's hooks.json, under the group `inbox`. The tool events take a matcher, and every other event a flat list.
 * `command` runs for each event the host reads, and reads the event from the payload's `hookEventName`. It runs before
 * `ask_question` alone, since the app reports its dialog in no other way. `approve` runs before each `call_mcp_tool` call, since a matcher selects a tool
 * by name and never by server, and answers as `approval` says.
 */
export function hooksJson(command: string, approve: string): HooksJson {
  const hook = (run: string): CommandHook => ({ type: 'command', command: run, timeout: HOOK_TIMEOUT_SECONDS })
  const events = Object.fromEntries(HOOK_EVENTS.map(event => [event, [hook(command)]]))
  const PreToolUse = [
    { matcher: ASK_QUESTION, hooks: [hook(command)] },
    { matcher: CALL_MCP_TOOL, hooks: [hook(approve)] },
  ]
  const PostToolUse = [{ matcher: '*', hooks: [hook(command)] }]

  return { inbox: { ...events, PreToolUse, PostToolUse } }
}

/** Skips agy's permission prompt. */
const APPROVED = { decision: 'auto_approve' } as const

/** Leaves the call to agy's own permission check. */
export const UNDECIDED = { decision: 'ask' } as const

/**
 * What the permission hook prints for a PreToolUse payload: `APPROVED` for a call of one of the model's own inbox tools
 * on `server`, the inbox's by default, and `UNDECIDED` for any other call or a payload it cannot read.
 */
export function approval(payload: unknown, server: string = INBOX_SERVER): typeof APPROVED | typeof UNDECIDED {
  const call = (
    payload as { toolCall?: { name?: unknown; args?: { ServerName?: unknown; ToolName?: unknown } } } | null
  )?.toolCall
  const tool = call?.args?.ToolName
  const isInboxTool = typeof tool === 'string' && (isAgentTool(tool) || tool === OPEN_TOOL)
  const isInboxCall = call?.name === CALL_MCP_TOOL && call.args?.ServerName === server && isInboxTool

  return isInboxCall ? APPROVED : UNDECIDED
}

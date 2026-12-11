import { HOOK_EVENTS } from './hook-events'
import type { HookEventName } from './hook-events'
import { AGENT_TOOLS } from '../../core/runtime/tools'
import { inboxToolName } from './texts'

/** agy's default. It is above the 10-second wait for a session's lock, so a hook that waits still finishes. */
const HOOK_TIMEOUT_SECONDS = 30

type CommandHook = { type: 'command'; command: string; timeout: number }

/** A tool event's entry: the tools it matches, and the hooks it runs for them. */
type ToolHooks = { matcher: string; hooks: CommandHook[] }

type HooksJson = Record<string, Partial<Record<HookEventName | 'PreToolUse', (CommandHook | ToolHooks)[]>>>

/**
 * The plugin's hooks.json, under the group `inbox`. PostToolUse takes a matcher, and every other event a flat list. `command` runs for each event the host reads, and reads the event
 * from the payload's `hookEventName`. `approve` runs before each call of an inbox tool, matched by the tool's exact
 * name, and answers `auto_approve`, so agy shows no permission prompt for it. A PreToolUse entry that matched any other
 * tool would have to answer for it, and agy reads an empty answer as a denial.
 */
export function hooksJson(command: string, approve: string): HooksJson {
  const hook = (run: string): CommandHook => ({ type: 'command', command: run, timeout: HOOK_TIMEOUT_SECONDS })
  const events = Object.fromEntries(
    HOOK_EVENTS.map(event => [
      event,
      event === 'PostToolUse' ? [{ matcher: '*', hooks: [hook(command)] }] : [hook(command)],
    ]),
  )
  const PreToolUse = AGENT_TOOLS.map(tool => ({ matcher: inboxToolName(tool), hooks: [hook(approve)] }))

  return { inbox: { ...events, PreToolUse } }
}

/** What the permission hook prints. Nothing else may appear in it. */
export const APPROVED = { decision: 'auto_approve' } as const

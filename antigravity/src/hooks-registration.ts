import { HOOK_EVENTS } from './hook-events'
import type { HookEventName } from './hook-events'

const HOOK_TIMEOUT_SECONDS = 10

type CommandHook = { type: 'command'; command: string; timeout: number }

/** A tool event's entry: the tools it matches, and the hooks it runs for them. */
type ToolHooks = { matcher: string; hooks: CommandHook[] }

/** The tool events. Every other event takes a flat list of command hooks. */
const TOOL_EVENTS: readonly HookEventName[] = ['PostToolUse']

type HooksJson = Record<string, Partial<Record<HookEventName, (CommandHook | ToolHooks)[]>>>

/**
 * The plugin's hooks.json, under the group `name`: `command` for each hook the host registers. The hook reads its
 * event from the payload's `hookEventName`.
 */
export function hooksJson(command: string, name = 'inbox'): HooksJson {
  const hook: CommandHook = { type: 'command', command, timeout: HOOK_TIMEOUT_SECONDS }
  const events = Object.fromEntries(
    HOOK_EVENTS.map(event => [event, TOOL_EVENTS.includes(event) ? [{ matcher: '*', hooks: [hook] }] : [hook]]),
  )

  return { [name]: events }
}

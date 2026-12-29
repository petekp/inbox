/** What Codex gives a hook on its standard input. */
export type HookInput = {
  hook_event_name: string
  session_id: string
  turn_id?: string
  /** Set when a subagent's hook fires. It carries the parent's session id. */
  agent_id?: string
  agent_type?: string
  transcript_path: string | null
  cwd?: string
  source?: string
  prompt?: string
  tool_name?: string
  tool_input?: Record<string, unknown>
  tool_use_id?: string
  /** Set on the `apply_patch` hooks of a patch Codex took out of a shell call. It names that shell call. */
  parent_tool_use_id?: string
  /** True when Guardian reviews a recorded call. Codex runs nothing for it. */
  review_only?: boolean
  last_assistant_message?: string | null
}

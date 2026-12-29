import type { Ledger } from '../../types'

/**
 * An inbox tool call's answer. `result` is the text the agent reads back. `personLine` is the line
 * the person sees under the call in the conversation, or null when the call changed nothing in the inbox.
 */
export type ToolAnswer = { ledger: Ledger; result: string; personLine: string | null }

export function unchanged(ledger: Ledger, result: string): ToolAnswer {
  return { ledger, result, personLine: null }
}

export function trimmed(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** Whether a call's change reached the store: saved, refused as the store is full, or unknown after an error. */
export type ChangeSaved = 'saved' | 'not saved' | 'not confirmed'

/**
 * The line the person sees under a call, as the agent's answer reads it: the person line once the change is saved,
 * and otherwise the same line marked "not saved" or "not confirmed", so a lost change never reads as done.
 */
export function shownPersonLine(personLine: string | null, saved: ChangeSaved): string | null {
  return personLine === null || saved === 'saved' ? personLine : `${personLine} (${saved})`
}

/** How the answer to each inbox tool starts when no session took its change. */
const NOT_DONE = {
  record: 'Not recorded',
  close: 'Not closed',
  order_prs: 'Not set',
  set_milestones: 'Not set',
} as const

/**
 * The text a host answers an inbox tool call with. `run` makes the call's change and returns its answer, or '' when
 * no session took the change. The text is never empty, so the agent can tell a saved change from a lost one. An error
 * may come after the save, so its answer says the change is unconfirmed. Calling again is safe either way: a record
 * again answers "Already open", and a close "Already closed".
 */
export async function toolCallText(tool: keyof typeof NOT_DONE, run: () => Promise<string>): Promise<string> {
  try {
    const answer = await run()

    return answer || `${NOT_DONE[tool]}: the inbox found no session for this conversation to save it in.`
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error)

    return `Not confirmed: the inbox hit an error (${why}), so this ${tool} call may not be saved. Call ${tool} again.`
  }
}

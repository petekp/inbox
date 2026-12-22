import { injectedSteps } from '../antigravity/src/hook-events'
import { approval } from '../antigravity/src/hooks-registration'
import { PROBE } from './probe-tools'

/** The name agy gives the probe plugin's MCP server, `<plugin>_<server>`, as `call_mcp_tool` names it. */
export const AGY_SERVER = `${PROBE}_${PROBE}`

/** What the probe plugin's hook puts before agy's model: the guidance, or null in the control run, and the inbox notes. */
export type AgyHookTexts = { guidance: string | null; notes: string[] }

/** What an answer of the probe's hook gave the model, which the hook marks with a file so the runner can check it. */
type AgyHookGave = 'guidance' | 'notes'

/** The file of the texts the probe's hook gives in the run whose case folder is `dir`. */
export const agyHookTextsFile = (dir: string) => `${dir}/hook.json`

/** The file the probe's hook writes beside its texts file once it gave the model `gave`. */
export const agyHookMark = (textsFile: string, gave: AgyHookGave) => `${textsFile}.${gave}`

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * The probe plugin's answer to one agy hook, as the inbox's own hooks answer: the guidance at the root conversation's
 * SessionStart, the inbox notes at its first PreInvocation, and `auto_approve` before a call of a probe tool, as
 * `approval` answers for the inbox's. A subagent's hooks get nothing, as the inbox gives a subagent no guidance or notes.
 * `isNotesSent` says whether an earlier hook of the run sent the notes, since a subagent's end starts its parent's
 * PreInvocation 0 again.
 */
export function agyHookAnswer(
  payload: unknown,
  texts: AgyHookTexts,
  isNotesSent: boolean,
): { output: Record<string, unknown>; gave: AgyHookGave | null } {
  const p = isRecord(payload) ? payload : {}
  const none = { output: {}, gave: null }
  const isRoot = typeof p.conversationId === 'string' && p.conversationId === p.rootConversationId
  switch (p.hookEventName) {
    case 'PreToolUse':
      return { output: approval(payload, AGY_SERVER), gave: null }
    case 'SessionStart':
      if (!isRoot || texts.guidance === null) return none

      return { output: injectedSteps([texts.guidance]), gave: 'guidance' }
    case 'PreInvocation':
      if (!isRoot || p.invocationNum !== 0 || isNotesSent || texts.notes.length === 0) return none

      return { output: injectedSteps(texts.notes), gave: 'notes' }
  }

  return none
}

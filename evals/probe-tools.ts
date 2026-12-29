import type { DelegateSession } from '../core/remote/hc-terminals'
import { pressedFirstNote, promptNotes, TOLD_NOTHING } from '../core/domain/inbox-text'
import { guidedCloseDescription } from '../core/domain/model-text'
import type { Host } from '../core/domain/model-text'
import { TOOL_FIELDS, V0_3_TOOL_FIELDS } from '../core/domain/tool-schemas'
import { agentTools } from '../core/runtime/tools'
import type { Ledger, ToolFields } from '../types'

/** The name of the stand-in inbox: the MCP server's, and agy's plugin's. */
export const PROBE = 'probe'

/** The inbox tools a case gives the agent: this build's, or with `0.3.0`, those a session that 0.3.0 started keeps. */
export type CaseTools = '0.3.0'

/**
 * The tools a probe offers for a case, and their fields, which the answers take. A case that names no tools gets this
 * build's, as a new session does. With `0.3.0`, each schema keeps only 0.3.0's fields, and record has 0.3.0's
 * description, as a session 0.3.0 started sends them. The other descriptions, and the guidance in close's, are this
 * build's.
 */
export function probeTools(host: Host, tools: CaseTools | null | undefined) {
  if (tools !== '0.3.0') return { tools: agentTools(host), fields: TOOL_FIELDS }
  const only = (schema: Record<string, unknown>, fields: string[]) => ({
    ...schema,
    properties: Object.fromEntries(
      Object.entries(schema.properties as Record<string, unknown>).filter(([field]) => fields.includes(field)),
    ),
  })
  const fields: ToolFields = V0_3_TOOL_FIELDS

  const offered = agentTools(host).flatMap(t => {
    const names = fields[t.name]
    if (names === undefined) return []
    const description = t.name === 'record' ? v0_3RecordDescription(host) : t.description
    return [{ ...t, description, inputSchema: only(t.inputSchema, names) }]
  })

  return { tools: offered, fields }
}

/**
 * The tools a probe serves, with their fields. Claude Code reads the guidance in `close`'s description, as in the mod;
 * the other agents get it another way.
 */
export function servedTools(host: Host, tools: CaseTools | null | undefined, isClaudeGuided: boolean) {
  const offered = probeTools(host, tools)
  if (!isClaudeGuided) return offered
  const guided = offered.tools.map(tool =>
    tool.name === 'close'
      ? {
          ...tool,
          description: guidedCloseDescription(host, tool.description).replaceAll('mcp__inbox__', 'mcp__probe__'),
        }
      : tool,
  )

  return { ...offered, tools: guided }
}

/** The note a host gives beside a prompt for `messages`, which the person pressed before they typed it. */
export const pressedNotes = (host: Host, messages: readonly string[] | undefined): string[] =>
  messages === undefined ? [] : [pressedFirstNote(host, messages.join('\n'))]

/**
 * The inbox notes a host sends beside `prompt`, for the inbox the agent is `shown`: omp's as a hidden message, agy's as a
 * system message from its PreInvocation hook.
 */
export function promptNotesFor(
  host: Host,
  shown: Ledger,
  prompt: string,
  delegate: DelegateSession | null = null,
): string[] {
  return promptNotes(
    host,
    { ...shown, turn: shown.turn + 1 },
    { text: prompt, isPress: false, isOpen: false },
    TOLD_NOTHING,
    new Set(),
    delegate,
  ).notes
}

/** The record tool's description in 0.3.0, from `recordDescription` in v0.3.0's `hooks/tools.ts`. */
function v0_3RecordDescription(host: Host): string {
  return `Record something the user must see in ${host.surface}, and still say it in your reply. Use it in the turn you raise it, once for each thing.
- question: a decision, approval or piece of information only the user has, which you need before you go on. Give options, and rec when you recommend one. This includes an act you hold until they say so, such as "say when you want those committed".
- task: a step only the user can do, such as signing in or running a command with their password. Put the commands, files and links in steps. A step your own tools can take is not a task: take it, or ask for their OK as a question when it changes something other people see.
- finding: something outside the current task that deserves their attention. It waits in ${host.findingsIn} until it is closed, and the user can ask you to address it or discuss it. Record what a careful senior engineer would flag to a teammate, once you have checked it. Leave out style nits, anything the user already decided, todos or ideas the user mentioned, problems in your own change, progress, and anything only the user can do or decide: handle those in your reply, or record them as a question or task.
Do not record rhetorical questions, offers to continue when continuing is the default, FYIs, or invitations to look at finished work.`
}

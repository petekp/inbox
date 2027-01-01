import { agentTools } from '../../core/runtime/tools'
import { TOOL_FIELDS, V0_3_TOOL_FIELDS } from '../../core/domain/tool-schemas'
import {
  HOLDS_SCHEMA_PROPERTIES,
  holdsOf,
  MCP_TAB_ICONS,
  RESULT_PICTURE_TOOL,
  shownRowsOf,
  shownTabOf,
  TAB_ADDRESS,
  TAB_MIME,
} from '../../core/view/mcp-tab'
import { pageName, stamped } from '../../node-host/mcp-tab'
import type { ToolFields } from '../../types'
import { CODEX, INBOX_DESCRIPTION, VIEW_DESCRIPTION } from './texts'

export { holdsOf, pageName, shownRowsOf, shownTabOf, stamped, TAB_ADDRESS, TAB_MIME }

const APP_ONLY = { ui: { visibility: ['app'] } }

export const TOOLS = [
  ...agentTools(CODEX),
  // No resourceUri: Codex mounts every model-called MCP App inline in the transcript.
  { name: 'inbox', description: INBOX_DESCRIPTION, inputSchema: { type: 'object', properties: {} } },
  {
    // The side panel names the tab from this title. Entrypoints ignore `visibility`, so the tab still opens.
    name: 'inbox_view',
    title: 'Inbox',
    description: VIEW_DESCRIPTION,
    icons: MCP_TAB_ICONS,
    inputSchema: {
      type: 'object',
      properties: {
        demo: { type: 'boolean' },
        tab: { type: 'string' },
        shownRows: { type: 'object' },
        isInView: { type: 'boolean' },
        ...HOLDS_SCHEMA_PROPERTIES,
      },
    },
    _meta: {
      ui: { resourceUri: TAB_ADDRESS, visibility: ['app'] },
      'openai/ui': { entrypoints: [{ type: 'thread' }] },
    },
  },
  {
    name: 'inbox_press',
    description: 'A press in the Inbox tab.',
    inputSchema: {
      type: 'object',
      properties: {
        press: { type: 'object' },
        thread: { type: 'string' },
        demo: { type: 'boolean' },
        ...HOLDS_SCHEMA_PROPERTIES,
      },
      required: ['press'],
    },
    _meta: APP_ONLY,
  },
  {
    name: 'inbox_tab_page',
    description: 'The tab page the server serves now.',
    inputSchema: { type: 'object', properties: {} },
    _meta: APP_ONLY,
  },
  RESULT_PICTURE_TOOL,
]

const LISTED_FIELDS = Symbol.for('inbox.listedToolFields')
type Listed = { [LISTED_FIELDS]?: ToolFields }

/**
 * Notes that this process listed this build's tools. Codex keeps the tools a server process listed, while the process
 * imports the handler again after an update, so the note lives on `globalThis`, which outlasts the handler.
 */
export function noteToolsListed(): void {
  ;(globalThis as Listed)[LISTED_FIELDS] = TOOL_FIELDS
}

/**
 * The fields of the inbox tools Codex has from this process: those of the build that last answered its `tools/list`,
 * or 0.3.0's when no build that notes them has answered it.
 */
export function listedToolFields(): ToolFields {
  return (globalThis as Listed)[LISTED_FIELDS] ?? V0_3_TOOL_FIELDS
}

/**
 * The session a call belongs to. Codex's own tool calls carry it in their
 * turn metadata, and the tab's calls as the thread id, which is the same id.
 */
export function sessionOf(params: Record<string, unknown> | undefined): string | null {
  const meta = (params?._meta ?? {}) as Record<string, unknown>
  const turn = (meta['x-codex-turn-metadata'] ?? {}) as Record<string, unknown>
  const id = turn.session_id ?? meta.thread_id ?? meta.threadId

  return typeof id === 'string' && id ? id : null
}

const isOtherThread = (turn: Record<string, unknown>): boolean =>
  typeof turn.thread_id === 'string' && turn.thread_id !== turn.session_id

/**
 * Whether a subagent made the call. Its turn metadata names the thread that started it, or a thread other than the
 * session's. A forked chat's own agent can carry the root's session id too, and names the thread it was forked from.
 */
export function isSubagentCall(params: Record<string, unknown> | undefined): boolean {
  const meta = (params?._meta ?? {}) as Record<string, unknown>
  const turn = (meta['x-codex-turn-metadata'] ?? {}) as Record<string, unknown>

  return Boolean(turn.parent_thread_id) || (isOtherThread(turn) && !turn.forked_from_thread_id)
}

/**
 * For a call Codex's model made in the session's own thread, the turn it came
 * in: its turn id, or null when the metadata has none. Undefined for a call that
 * says nothing about the session's prompts: the tab's calls carry no turn
 * metadata, and a subagent's or a forked chat's call can carry the root's
 * session id for a turn whose prompt the root's UserPromptSubmit never saw.
 */
export function turnOf(params: Record<string, unknown> | undefined): string | null | undefined {
  const meta = (params?._meta ?? {}) as Record<string, unknown>
  const turn = meta['x-codex-turn-metadata']
  if (typeof turn !== 'object' || turn === null) return undefined
  const t = turn as Record<string, unknown>
  if (t.parent_thread_id || t.forked_from_thread_id || isOtherThread(t)) return undefined

  return typeof t.turn_id === 'string' && t.turn_id ? t.turn_id : null
}

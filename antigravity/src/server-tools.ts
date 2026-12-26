import { agentTools } from '../../core/runtime/tools'
import { HOLDS_SCHEMA_PROPERTIES, MCP_TAB_ICONS, TAB_ADDRESS } from '../../core/view/mcp-tab'
import { isSessionFile } from '../../core/view/session-files'
import { ANTIGRAVITY, ANTIGRAVITY_DESKTOP, OPEN_TOOL } from './texts'

/** The `_meta` keys that name the conversation on model and `aux_pane` app-only tool calls. */
const ROOT_META = 'antigravity.google/root_conversation_id'
const CONVERSATION_META = 'antigravity.google/conversation_id'

const APP_ONLY = { ui: { visibility: ['app'] } }

/** What a tool's `_meta` says to name Inbox's side pane. */
const SIDE_PANE = { entrypoints: [{ type: 'aux_pane', title: 'Inbox', hideFloatingComposer: true }] }

/** The `_meta` of a tool whose answer has Antigravity.app open Inbox in the side pane. */
export const PANE_META = { ui: { resourceUri: TAB_ADDRESS }, 'com.google.antigravity/ui': SIDE_PANE }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

const isSafeId = (id: string) => id !== '' && !/[\u0000-\u001f]/.test(id) && isSessionFile(`${id}.json`)

/**
 * The tools agy lists in Herdr CLI mode. None is marked always loaded: past agy's customization budget, agy drops
 * always-loaded plugin tools without saying so, and keeps tools it loads on demand.
 */
export const HERDR_TOOLS = agentTools(ANTIGRAVITY)

/**
 * The tools Antigravity desktop lists: the agent tools plus the SEP-1865 MCP App side-pane entrypoint (`aux_pane`) and
 * app-only RPC tools. `inbox_view` hides the floating composer so bottom controls stay usable.
 */
export const DESKTOP_TOOLS = [
  ...agentTools(ANTIGRAVITY_DESKTOP),
  {
    name: OPEN_TOOL,
    description:
      'Opens Inbox in the side pane. Call it once when the `inbox` skill tells you to, and never on your own.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'inbox_view',
    title: 'Inbox',
    description: 'For the Inbox side pane only: what the pane shows for this conversation, or its demo.',
    icons: MCP_TAB_ICONS,
    inputSchema: {
      type: 'object',
      properties: {
        demo: { type: 'boolean' },
        tab: { type: 'string' },
        shownRows: { type: 'object' },
        ...HOLDS_SCHEMA_PROPERTIES,
      },
    },
    _meta: {
      ui: { resourceUri: TAB_ADDRESS, visibility: ['app'] },
      'com.google.antigravity/ui': SIDE_PANE,
    },
  },
  {
    name: 'inbox_press',
    description: 'A press in the Inbox side pane.',
    inputSchema: {
      type: 'object',
      properties: {
        press: { type: 'object' },
        thread: { type: 'string' },
        demo: { type: 'boolean' },
        tab: { type: 'string' },
        when: { type: 'array' },
        pressedAt: { type: 'number' },
        ...HOLDS_SCHEMA_PROPERTIES,
      },
      required: ['press'],
    },
    _meta: APP_ONLY,
  },
  {
    name: 'inbox_delivery',
    description: 'Reports the outcome of a ui/message send from the Inbox side pane.',
    inputSchema: {
      type: 'object',
      properties: {
        deliveryId: { type: 'string' },
        outcome: { type: 'object' },
        demo: { type: 'boolean' },
        tab: { type: 'string' },
        ...HOLDS_SCHEMA_PROPERTIES,
      },
      required: ['deliveryId', 'outcome'],
    },
    _meta: APP_ONLY,
  },
  {
    name: 'inbox_tab_page',
    description: 'The tab page the server serves now.',
    inputSchema: { type: 'object', properties: {} },
    _meta: APP_ONLY,
  },
]

/**
 * The conversation id for an agent tool call (`record`, `close`, `order_prs`).
 * Herdr CLI preserves root-only routing so child calls fall back to the tracked root; desktop falls back to
 * `conversation_id` when `root_conversation_id` is absent.
 */
export function agentSessionOf(params: unknown, mode: 'herdr' | 'desktop'): string | null {
  const meta = isRecord(params) && isRecord(params._meta) ? params._meta : {}
  const root = meta[ROOT_META]
  if (typeof root === 'string' && isSafeId(root)) return root
  if (mode === 'herdr') return null
  const conv = meta[CONVERSATION_META]

  return typeof conv === 'string' && isSafeId(conv) ? conv : null
}

/** The conversation a tool call's answer goes to, which for a subagent's call is not the root one its record is filed under. */
export function conversationOf(params: unknown): string | null {
  const meta = isRecord(params) && isRecord(params._meta) ? params._meta : {}
  const conv = meta[CONVERSATION_META]

  return typeof conv === 'string' ? conv : null
}

/** Whether a tool call carries `root_conversation_id`, which Antigravity attaches to model calls and omits on pane calls. */
export function isModelMeta(params: unknown): boolean {
  const meta = isRecord(params) && isRecord(params._meta) ? params._meta : {}

  return ROOT_META in meta && meta[ROOT_META] !== undefined
}

/**
 * The conversation id for an `aux_pane` RPC call (`inbox_view`, `inbox_press`, `inbox_delivery`).
 * Refuses any call carrying `root_conversation_id` (model-shaped calls), returns `''` only for an explicitly blank new
 * chat before its first message, and `null` when missing or invalid as a session filename.
 */
export function paneSessionOf(params: unknown): string | null {
  if (isModelMeta(params)) return null
  const meta = isRecord(params) && isRecord(params._meta) ? params._meta : {}
  const conv = meta[CONVERSATION_META]
  if (typeof conv === 'string' && isSafeId(conv)) return conv
  if (conv === '') return ''

  return null
}

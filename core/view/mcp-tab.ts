import type { RowNote, Session } from '../../types'
import type { RowPress } from '../domain/presses'
import type { OpenHerdrAsk } from '../remote/herdr-ask'
import type { HooksTrust } from './hooks-trust'
import type { PrPress } from './pr-press'
import type { SessionView } from './session-view'
import type { SyncInputs } from './sync-state'
import { isShownTab } from './tabs'
import type { ShownTab } from './tabs'
import { listInputOf } from '../domain/presence'
import type { Holds, TimeAway } from './timing'

/** JSON Schema properties for the holds arguments every MCP App tab sends on view, press, and delivery calls. */
export const HOLDS_SCHEMA_PROPERTIES = {
  replies: { type: 'object' },
  drafted: { type: 'array' },
  discarded: { type: 'object' },
  shownSince: { type: ['number', 'null'] },
  timesAway: { type: 'array' },
  listInput: { type: ['object', 'null'] },
  undoShown: { type: 'array' },
  undoOut: { type: 'array' },
} as const

/** The picture of what a met goal made, as an MCP App tab reads it. `src` is null when its file is gone or damaged. */
export type ResultPictureReply = { givenAt: number | null; src: string | null }

/** The tool an MCP App tab reads that picture with, apart from the view, which it reads every few seconds. */
export const RESULT_PICTURE_TOOL = {
  name: 'inbox_picture',
  description: 'For the Inbox tab only: the picture under a met goal.',
  inputSchema: { type: 'object', properties: {} },
  _meta: { ui: { visibility: ['app'] } },
}

const hasExactKeys = (obj: Record<string, unknown>, allowed: readonly string[]) => {
  const keys = Object.keys(obj)
  return keys.length === allowed.length && keys.every(k => allowed.includes(k))
}

const isNonEmptyText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''

/** Maximum character length for a typed reply in the Antigravity desktop pane. */
export const MAX_MCP_REPLY_CHARS = 8_000

/** Returns a clear row error when a typed reply exceeds `MAX_MCP_REPLY_CHARS`, or null otherwise. */
export function replyTooLongError(p: RowPress | PrPress): string | null {
  return p.action === 'type' && p.text.length > MAX_MCP_REPLY_CHARS
    ? `Reply is too long (at most ${MAX_MCP_REPLY_CHARS.toLocaleString('en-US')} characters).`
    : null
}

const ROW_PLAIN_ACTIONS = new Set([
  'explain',
  'show-explanation',
  'compare',
  'done',
  'dismiss',
  'address',
  'issue',
  'discuss',
  'undo',
  'discard',
  'previews',
  'remove-goal',
  'restore-goal',
  'resume',
  'open-result',
])
const PR_TAB_ACTIONS = new Set(['pr-rank-again', 'pr-refresh', 'pr-clear-finished'])
const PR_THREAD_ACTIONS = new Set(['thread-address', 'thread-draft', 'thread-discuss', 'thread-open'])
const PR_PLAIN_ACTIONS = new Set([
  'pr-conflicts',
  'pr-ask-review',
  'pr-address-all',
  'pr-merge',
  'pr-fix-all',
  'pr-merge-order',
  'pr-merge-first',
  'pr-open',
  'pr-dismiss',
  'pr-undo',
])
const PR_CHECK_ACTIONS = new Set(['check-fix', 'check-rerun', 'log'])

/** Validates the shape and types of a `RowPress` or `PrPress` received from an MCP App tab before calling `startPress`. */
export function isMcpPress(value: unknown): value is RowPress | PrPress {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const p = value as Record<string, unknown>
  const action = p.action
  if (typeof action !== 'string') return false
  if (PR_TAB_ACTIONS.has(action)) return hasExactKeys(p, ['action'])
  if (PR_THREAD_ACTIONS.has(action))
    return hasExactKeys(p, ['action', 'ref', 'thread']) && isNonEmptyText(p.ref) && isNonEmptyText(p.thread)
  if (PR_PLAIN_ACTIONS.has(action)) return hasExactKeys(p, ['action', 'ref']) && isNonEmptyText(p.ref)
  if (PR_CHECK_ACTIONS.has(action))
    return hasExactKeys(p, ['action', 'ref', 'check']) && isNonEmptyText(p.ref) && isNonEmptyText(p.check)
  if (action === 'answer')
    return hasExactKeys(p, ['action', 'id', 'option']) && isNonEmptyText(p.id) && isNonEmptyText(p.option)
  if (action === 'type' || action === 'start-goal') {
    const { from, ...rest } = p
    const isFromValid = from === undefined || (action === 'type' && isNonEmptyText(from))
    return isFromValid && hasExactKeys(rest, ['action', 'id', 'text']) && isNonEmptyText(p.id) && isNonEmptyText(p.text)
  }
  if (action === 'open-point')
    return hasExactKeys(p, ['action', 'id', 'name']) && isNonEmptyText(p.id) && isNonEmptyText(p.name)
  if (action === 'step')
    return (
      hasExactKeys(p, ['action', 'id', 'step', 'label']) &&
      isNonEmptyText(p.id) &&
      typeof p.step === 'number' &&
      Number.isInteger(p.step) &&
      p.step >= 0 &&
      isNonEmptyText(p.label)
    )
  if (action === 'resume') return hasExactKeys(p, ['action', 'id']) && p.id === 'session'
  if (ROW_PLAIN_ACTIONS.has(action)) return hasExactKeys(p, ['action', 'id']) && isNonEmptyText(p.id)

  return false
}

/**
 * The stable resource address every MCP App host lists for the Inbox tab.
 * A host that removes an open tab when its tool list changes address keeps this constant;
 * an open tab swaps to a newer build's page itself.
 */
export const TAB_ADDRESS = 'ui://inbox/view'
export const TAB_MIME = 'text/html;profile=mcp-app'

/** Monochrome adaptive `i▮` SVG icon for MCP App `serverInfo.icons` and entrypoint tool `icons`. */
export const MCP_TAB_ICONS = [
  {
    src: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyMCIgaGVpZ2h0PSIyMCIgdmlld0JveD0iMCAwIDEyOCAxMjgiIGZpbGw9Im5vbmUiIHJvbGU9ImltZyIgYXJpYS1sYWJlbD0iSW5ib3giPjxzdHlsZT5yZWN0e2ZpbGw6IzExMTExMX1AbWVkaWEocHJlZmVycy1jb2xvci1zY2hlbWU6ZGFyayl7cmVjdHtmaWxsOiNmZmZmZmZ9fTwvc3R5bGU+PHJlY3QgeD0iMzYiIHk9IjIyIiB3aWR0aD0iMTQiIGhlaWdodD0iMTQiLz48cmVjdCB4PSIxNiIgeT0iNDYiIHdpZHRoPSIzNCIgaGVpZ2h0PSIxMiIvPjxyZWN0IHg9IjM2IiB5PSI0NiIgd2lkdGg9IjE0IiBoZWlnaHQ9IjQ4Ii8+PHJlY3QgeD0iMTYiIHk9Ijk0IiB3aWR0aD0iNDQiIGhlaWdodD0iMTIiLz48cmVjdCB4PSI2OCIgeT0iMjIiIHdpZHRoPSI0NCIgaGVpZ2h0PSI4NCIvPjwvc3ZnPg==',
    mimeType: 'image/svg+xml',
    sizes: ['any'],
  },
] as const

/** A message queued by a host server that its MCP App iframe sends via `ui/message`. */
export type PendingMessage = { deliveryId: string; text: string }

/**
 * Whether the session's hooks are running: `none` when no hook ran, `partial` when a hook missed a turn or
 * SessionStart did not run, and `heard` when hooks are running cleanly.
 */
export type HeardState = 'heard' | 'none' | 'partial'

/** The session, holds and sync inputs a view was built from, so the tab can draw optimistic presses. */
type McpTabViewSource<S extends Session = Session> = { session: S; holds: Holds; inputs: SyncInputs }

export type McpTabView<S extends Session = Session> = SessionView & {
  heard: HeardState
  at: number
  source?: McpTabViewSource<S>
  hooksTrust?: HooksTrust
  /** The question before the tab installs the inbox's Herdr mod, while no host has answered it. */
  herdrAsk?: OpenHerdrAsk
  thread: string
  devPage: string
  serverBuild?: string
  serverLoadError?: string
  isPluginFolderGone?: boolean
  /** Whether the part of the server that never reloads is older than the installed build. */
  isRestartNeeded?: boolean
  isNextBuild?: boolean
  isFetchingPrs: boolean
  isGhMissing: boolean
  /** Whether the host can send Resume after an API-error stop. */
  supportsResume?: boolean
  /** Outbound press messages waiting for the MCP App iframe to deliver via `ui/message`. */
  pendingMessages?: PendingMessage[]
}

export type McpPressReply<S extends Session = Session> = {
  view: McpTabView<S>
  copy: { text: string; name: string } | null
  error: string | null
  note: RowNote['note'] | null
  delivery?: 'unconfirmed'
  pendingMessages?: PendingMessage[]
}

/**
 * The tab's replies in progress and discarded holds, each a time by row id, and when the tab began showing its tab.
 * Anything else in the arguments is dropped.
 */
function times(raw: unknown): Record<string, number> {
  return typeof raw !== 'object' || raw === null
    ? {}
    : Object.fromEntries(
        Object.entries(raw).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1])),
      )
}

/** When the tab last had each Status subject row on screen since its last request, by the row's id. */
export function shownRowsOf(args: Record<string, unknown>): Record<string, number> {
  return times(args.shownRows)
}

const strings = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter(x => typeof x === 'string') : [])

const isTime = (raw: unknown): raw is number => typeof raw === 'number' && Number.isFinite(raw)

/** The times away in `raw`, less anything that is not one. */
function timesAwayOf(raw: unknown): TimeAway[] {
  return (Array.isArray(raw) ? raw : []).flatMap((time: Partial<TimeAway> | null) => {
    const { from, to } = time ?? {}
    return isTime(from) && (to === null || isTime(to)) ? [{ from, to }] : []
  })
}

export function holdsOf(args: Record<string, unknown>): Holds {
  const shownSince = typeof args.shownSince === 'number' && Number.isFinite(args.shownSince) ? args.shownSince : null

  return {
    replies: times(args.replies),
    drafted: strings(args.drafted),
    discarded: times(args.discarded),
    shownSince,
    timesAway: timesAwayOf(args.timesAway),
    listInput: listInputOf(args.listInput),
    undoShown: strings(args.undoShown),
    undoOut: strings(args.undoOut),
  }
}

/** The tab the page says it shows, or null for anything that is not a tab. */
export function shownTabOf(raw: unknown): ShownTab | null {
  return isShownTab(raw) ? raw : null
}

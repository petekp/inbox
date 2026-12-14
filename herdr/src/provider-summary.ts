import type { SessionKey, SessionRole, SessionSummary } from '../../core/domain/session-tree'
import type { ReadSession } from '../../core/remote/herdr-read'
import { sessionSummaryOf } from '../../core/remote/summary'
import type { SessionView } from '../../core/view/session-view'
import type { Unreachable } from './reads'

export type Read = Extract<ReadSession, { is: 'read' }>

/** What the provider knows of a session from its terminal, and the last read of its file it could use. */
type SessionFacts = {
  sessionKey: SessionKey
  sessionId: string
  machine: string | null
  name: string
  role: SessionRole | null
  explicitParentKey: SessionKey | null
  nativeParentKey: SessionKey | null
  ended: boolean
  readable: Read | null
  view: SessionView | null
}

/**
 * A session's summary as its last usable read shows it, or an empty one when no read could be used yet. A file in a
 * newer format or a damaged one keeps the last usable read, so its asks stay on screen while `unreadableWhy` marks it.
 */
export function summaryOf(entry: SessionFacts, unreachable: Unreachable | null, now: number): SessionSummary {
  const { readable: read, view } = entry
  const host = entry.machine ?? 'local'
  const state = entry.ended ? 'ended' : unreachable ? 'unreachable' : undefined
  if (read === null || view === null) return emptySummary(entry, host, state ?? 'idle', unreachable, now)

  return sessionSummaryOf({
    sessionKey: entry.sessionKey,
    sessionId: entry.sessionId,
    provider: 'herdr',
    client: read.envelope.host,
    host,
    name: entry.name,
    project: read.projectFolder,
    agent: read.envelope.agent,
    role: entry.role ?? undefined,
    explicitParentKey: entry.explicitParentKey,
    nativeParentKey: entry.nativeParentKey,
    state,
    writtenAt: read.envelope.writtenAt || now,
    session: read.session,
    view,
    openDialog: read.openDialog,
    canFocus: true,
    remoteActions: read.envelope.remoteActions ?? [],
    unreachableSince: unreachable?.since ?? null,
    unreachableWhy: unreachable?.why ?? null,
  })
}

/** Why the session's latest file could not be used, or null when it could, or holds no inbox yet. */
export function unreadableWhy(read: ReadSession | null): string | null {
  if (read?.is === 'newer') return `Its inbox file is in format ${read.format}.`
  if (read?.is === 'refused') return `Its inbox file has ${read.reason}.`
  return null
}

function emptySummary(
  entry: SessionFacts,
  host: string,
  state: SessionSummary['state'],
  unreachable: Unreachable | null,
  now: number,
): SessionSummary {
  return {
    format: 1,
    sessionKey: entry.sessionKey,
    sessionId: entry.sessionId,
    provider: 'herdr',
    client: 'herdr',
    host,
    name: entry.name,
    project: null,
    agent: 'Agent',
    role: entry.role ?? 'standalone',
    explicitParentKey: entry.explicitParentKey,
    nativeParentKey: entry.nativeParentKey,
    state,
    writtenAt: now,
    pid: null,
    goal: null,
    head: null,
    isTurnRunning: false,
    isStopped: false,
    stopReason: null,
    counts: { needsYou: 0, findings: 0, prs: 0 },
    asks: [],
    findings: [],
    prs: [],
    delegates: [],
    unreachableSince: unreachable?.since ?? null,
    unreachableWhy: unreachable?.why ?? null,
    capabilities: { canFocus: true, remoteActions: [] },
  }
}

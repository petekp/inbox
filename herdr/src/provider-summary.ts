import type { SessionKey, SessionRole, SessionSummary } from '../../core/domain/session-tree'
import type { ReadSession } from '../../core/remote/herdr-read'
import { sessionSummaryOf } from '../../core/remote/summary'
import type { SessionView } from '../../core/view/session-view'
import { NO_HOLDS } from '../../core/view/timing'
import type { CachedSession } from './herdr-provider'
import type { Unreachable } from './reads'
import { readView } from './screen'
import { withReadShown } from './shown-press'

export type Read = Extract<ReadSession, { is: 'read' }>

/** The summary of a session no read has reached, or whose last usable read held no session. */
export function emptySummary(entry: {
  sessionKey: SessionKey
  sessionId: string
  machine: string | null
  name: string
  agent: string
  role: SessionRole | null
  explicitParentKey: SessionKey | null
  nativeParentKey: SessionKey | null
  helperRef: string
  ended: boolean
  unreachable: Unreachable | null
  now: number
}): SessionSummary {
  return {
    format: 1,
    sessionKey: entry.sessionKey,
    sessionId: entry.sessionId,
    provider: 'herdr',
    client: 'herdr',
    host: entry.machine ?? 'local',
    name: entry.name,
    project: null,
    agent: entry.agent,
    role: entry.role ?? 'standalone',
    explicitParentKey: entry.explicitParentKey,
    nativeParentKey: entry.nativeParentKey,
    state: entry.ended ? 'ended' : entry.unreachable ? 'unreachable' : 'idle',
    writtenAt: entry.now,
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
    ...(entry.role === 'coordinator' ? { hasCoordinatorLabel: true as const } : {}),
    helperRef: entry.helperRef,
    unreachableSince: entry.unreachable?.since ?? null,
    unreachableWhy: entry.unreachable?.why ?? null,
    capabilities: { canFocus: true, remoteActions: [] },
  }
}

/**
 * The summary the scope draws of `entry` from its last usable read `read`, whose view as its host published it is
 * `view`. The presses its queue draws applied, such as an answer or Done, apply to it as the session's own look applies
 * them, so its row changes at the press. Each row keeps the version its host has, which a press on it carries.
 */
function readSummary(entry: CachedSession, read: Read, view: SessionView, now: number): SessionSummary {
  const presses = entry.queue.shown
  const shown = withReadShown(read, presses)
  const shownView = shown === read ? view : readView(shown, now, NO_HOLDS, {}, entry.machine)
  entry.shown = { read, presses, view: shownView }
  const unreachable = entry.held.unreachable
  return sessionSummaryOf({
    sessionKey: entry.sessionKey,
    sessionId: entry.sessionId,
    provider: 'herdr',
    client: read.envelope.host,
    host: entry.machine ?? 'local',
    name: entry.name,
    project: read.projectFolder,
    agent: read.envelope.agent,
    role: entry.role ?? undefined,
    explicitParentKey: entry.explicitParentKey,
    nativeParentKey: entry.nativeParentKey,
    helperRef: entry.helperRef,
    state: entry.ended ? 'ended' : unreachable ? 'unreachable' : undefined,
    writtenAt: read.envelope.writtenAt || now,
    session: shown.session,
    view: { ...shownView, drawnVersions: view.drawnVersions },
    openDialog: read.openDialog,
    canFocus: true,
    remoteActions: read.envelope.remoteActions ?? [],
    unreachableSince: unreachable?.since ?? null,
    unreachableWhy: unreachable?.why ?? null,
  })
}

/**
 * Sets the summary the scope draws of `entry` from what it holds, with the view it shows: its last usable read, or none yet. A file in a newer format,
 * a damaged one or a torn one keeps the last usable read, so its asks stay on screen while `unreadableOf` marks it.
 */
export function summarize(entry: CachedSession, now: number): void {
  const { readable: read, view } = entry
  if (read === null || view === null) entry.shown = null
  entry.summary =
    read !== null && view !== null
      ? readSummary(entry, read, view, now)
      : emptySummary({ ...entry, unreachable: entry.held.unreachable, now })
}

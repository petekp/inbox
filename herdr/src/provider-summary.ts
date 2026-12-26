import type { SessionKey, SessionRole, SessionSummary } from '../../core/domain/session-tree'
import type { ReadSession } from '../../core/remote/herdr-read'
import { sessionSummaryOf } from '../../core/remote/summary'
import type { SessionView } from '../../core/view/session-view'
import type { ShownPress } from '../../core/view/shown-press'
import { NO_HOLDS } from '../../core/view/timing'
import type { CachedSession } from './cached-session'
import type { Unreachable } from './reads'
import { readView } from './screen'
import { withReadShown } from './shown-press'

export type Read = Extract<ReadSession, { is: 'read' }>

/** What a session's summary takes from its terminals. */
export type SummaryFacts = Pick<CachedSession, 'name' | 'role' | 'explicitParentKey' | 'nativeParentKey' | 'ended'>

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
  ended: boolean
  unreachable: Unreachable | null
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
    // Never written: sessions with nothing read keep one order, by name, however their reads end.
    writtenAt: 0,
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
    unreachableSince: entry.unreachable?.since ?? null,
    unreachableWhy: entry.unreachable?.why ?? null,
    capabilities: { canFocus: true, remoteActions: [] },
  }
}

const isSameFacts = (a: SummaryFacts, b: SummaryFacts): boolean =>
  a.name === b.name &&
  a.role === b.role &&
  a.explicitParentKey === b.explicitParentKey &&
  a.nativeParentKey === b.nativeParentKey &&
  a.ended === b.ended

/** The summary of `entry` from its last usable read `read`, drawn as `shownView`. */
function summaryOf(
  entry: CachedSession,
  read: Read,
  view: SessionView,
  shown: Read,
  shownView: SessionView,
  now: number,
): SessionSummary {
  const { unreachable } = entry.held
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

/** The summary of `entry` with no press drawn applied, made once for all the panes that give the session the same facts. */
function sharedSummary(entry: CachedSession, read: Read, view: SessionView, now: number): SessionSummary {
  const { stored } = entry
  const { unreachable } = stored.held
  const last = stored.summary
  if (last?.view === view && last.unreachable === unreachable && isSameFacts(last.facts, entry)) return last.summary
  const summary = summaryOf(entry, read, view, read, view, now)
  const { name, role, explicitParentKey, nativeParentKey, ended } = entry
  stored.summary = { view, unreachable, facts: { name, role, explicitParentKey, nativeParentKey, ended }, summary }
  return summary
}

/**
 * Sets the summary the scope draws of `entry`: from its last usable read, or none yet. A file in a newer format, a
 * damaged one or a torn one keeps the last usable read, so its asks stay on screen while `unreadableOf` marks it. The
 * presses this pane's queue draws applied, such as an answer or Done, apply to it as the session's own look applies
 * them, so its row changes at the press. Each row keeps the version its host has, which a press on it carries.
 */
export function summarize(entry: CachedSession, now: number): void {
  const { readable: read, view, queue } = entry
  entry.pressed = null
  if (read === null || view === null) entry.summary = emptySummary({ ...entry, unreachable: entry.held.unreachable })
  else if (queue.shown.length === 0) entry.summary = sharedSummary(entry, read, view, now)
  else {
    const presses = queue.shown
    const shown = withReadShown(read, presses)
    const shownView = readView(shown, now, NO_HOLDS, {}, entry.machine)
    entry.pressed = { read, presses, view: shownView }
    entry.summary = summaryOf(entry, read, view, shown, shownView, now)
  }
  entry.summarized = entry.stored.revision
  entry.summarizedPresses = queue.shown
}

/** The view `summarize` built or took of read `read` with `presses` drawn applied, or null when it has none. */
export function builtView(entry: CachedSession, read: Read, presses: readonly ShownPress[]): SessionView | null {
  if (presses.length === 0) return entry.readable === read ? entry.view : null
  const { pressed } = entry
  return pressed?.read === read && pressed.presses === presses ? pressed.view : null
}

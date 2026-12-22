import type { SessionKey, SessionRole, SessionSummary } from '../../core/domain/session-tree'
import type { ReadSession } from '../../core/remote/herdr-read'
import { sessionSummaryOf } from '../../core/remote/summary'
import type { SessionView } from '../../core/view/session-view'
import { NO_HOLDS } from '../../core/view/timing'
import type { CachedSession } from './herdr-provider'
import type { HeldRead, Unreachable } from './reads'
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
function readSummary(
  entry: Omit<CachedSession, 'summary'>,
  read: Read,
  view: SessionView,
  now: number,
): SessionSummary {
  const shown = withReadShown(read, entry.queue.shown)
  const shownView =
    shown === read ? view : { ...readView(shown, now, NO_HOLDS, {}, entry.machine), drawnVersions: view.drawnVersions }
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
    state: entry.ended ? 'ended' : unreachable ? 'unreachable' : undefined,
    writtenAt: read.envelope.writtenAt || now,
    session: shown.session,
    view: shownView,
    openDialog: read.openDialog,
    canFocus: true,
    remoteActions: read.envelope.remoteActions ?? [],
    unreachableSince: unreachable?.since ?? null,
    unreachableWhy: unreachable?.why ?? null,
  })
}

/**
 * The summary the scope draws of `entry` from what it holds: its last usable read, or none yet. A file in a newer format,
 * a damaged one or a torn one keeps the last usable read, so its asks stay on screen while `unreadableWhy` marks it.
 */
export function heldSummary(entry: Omit<CachedSession, 'summary'>, now: number): SessionSummary {
  const read = entry.readable
  if (read !== null && entry.view !== null) return readSummary(entry, read, entry.view, now)
  return emptySummary({ ...entry, unreachable: entry.held.unreachable, now })
}

/**
 * Why the session's latest file could not be used, or null when it could, or holds no inbox yet. `readSessionFile` gives
 * a torn read only after reading the file again, so the file stays torn.
 */
export function unreadableWhy(read: HeldRead | null): string | null {
  if (read?.is === 'unsupported') return read.why
  if (read?.is === 'newer') return `Its inbox file is in format ${read.format}.`
  if (read?.is === 'refused') return `Its inbox file has ${read.reason}.`
  if (read?.is === 'torn') return 'Its inbox file is not valid JSON.'
  return null
}

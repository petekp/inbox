import type { Session } from '../../types'
import { lookReportedOn } from '../runtime/session-status'
import { updateRemoteViewer } from '../runtime/remote-viewers'
import type { RemoteViewerUpdate } from '../runtime/remote-viewers'
import type { HerdrFileHost } from './herdr-app'

/**
 * Applies a viewer's heartbeat to the viewer store, which leaves the saved session alone. When a viewer stops showing
 * the Status, its look is counted as `lookReportedOn` counts it, and that is saved before the lease, so a failed save
 * leaves the heartbeat to be applied again. A viewer on the PRs tab makes the host read the session's PRs if they are due, and one on the Status makes it ask Herdr about the session's delegates if a check is due.
 */
export async function applyViewerUpdate<S extends Session>(
  host: HerdrFileHost<S>,
  file: RemoteViewerUpdate,
): Promise<void> {
  const now = await host.now()
  const leases = await host.viewers.read()
  const next = updateRemoteViewer(leases, file, now)
  const previous = leases[file.id]
  const viewer = next[file.id]
  if (next === leases || !viewer) return
  const isSameLook =
    previous !== undefined &&
    !previous.released &&
    previous.expiresAt > now &&
    previous.generation === file.generation &&
    previous.tab === 'overview' &&
    file.tab === 'overview'
  const endedLook = isSameLook && !file.active ? previous : undefined
  const lookShownSince = endedLook?.shownSince ?? null
  if (endedLook && lookShownSince !== null) {
    const duration = Math.min(file.visibleForMs ?? 0, now - lookShownSince)
    await host.update(s =>
      lookReportedOn(s, {
        startedAt: now - duration,
        endedAt: now,
        drawnWrittenAt: Math.min(now, file.seenAt ?? 0),
        listInput: endedLook.listInput ?? null,
        shown: viewer.released ? endedLook.shownRows : viewer.shownRows,
      }),
    )
  }
  await host.viewers.update(current => updateRemoteViewer(current, file, now))
  if (!viewer.released && viewer.tab === 'prs') await host.refreshPrsIfDue?.()
  if (!viewer.released && viewer.tab === 'overview') {
    host.tellAway?.()
    await host.checkDelegatesIfDue?.()
  }
}

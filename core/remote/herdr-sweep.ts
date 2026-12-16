import type { Run } from '../domain/gh'
import { HERDR_FORMAT, publishedSessionsFolder } from './herdr'
import { terminalList } from './hc-terminals'
import { SESSION_LABEL } from './herdr-labels'
import { isPublishedHere, unpublishSession } from './herdr-app'
import { modTemporaryWrittenAt } from './herdr-install'
import type { PublishFiles } from './herdr-app'
import type { ClientId } from '../domain/client-features'
import { isSessionFile } from '../view/session-files'
import { joinPath } from '../domain/local-paths'

/** How old a published session must be before a sweep may remove it. */
export const SWEEP_AFTER_MS = 24 * 60 * 60 * 1000

/**
 * The sessions that live terminals' `inbox.session` labels name, from `core/remote/hc-terminals.ts:terminalList`. Null
 * when no `hc` answers with a list that holds `ownTerminal` and every terminal's labels.
 */
export async function labelledSessions(
  run: Run,
  hcs: readonly string[],
  ownTerminal: string,
): Promise<Set<string> | null> {
  const listed = await terminalList(run, hcs, ownTerminal)
  if (!listed) return null
  const named = listed.map(t => t.labels[SESSION_LABEL])

  return new Set(named.filter((id): id is string => typeof id === 'string' && id !== ''))
}

/** Where and when a host wrote `text`, a session the inbox published for `sessionId`, or null when it is not one. */
function published(text: string | null, sessionId: string): { terminal: unknown; writtenAt: number } | null {
  try {
    const e = JSON.parse(text ?? '') as {
      format?: unknown
      sessionId?: unknown
      terminal?: unknown
      writtenAt?: unknown
    } | null
    const isEnvelope =
      Number.isInteger(e?.format) &&
      (e!.format as number) >= 1 &&
      (e!.format as number) <= HERDR_FORMAT &&
      e!.sessionId === sessionId

    return isEnvelope && typeof e!.writtenAt === 'number' && Number.isFinite(e!.writtenAt)
      ? { terminal: e!.terminal, writtenAt: e!.writtenAt }
      : null
  } catch {
    return null
  }
}

/** The file calls a sweep needs. `list` gives the names of a folder's files and folders. */
export type SweepFiles = Pick<PublishFiles, 'remove' | 'removeFolder'> & {
  list: (folder: string) => Promise<readonly string[]>
  read: (path: string) => Promise<string>
}

/**
 * Removes each published session that no name in `labelled` names and that was written over `SWEEP_AFTER_MS` before
 * `now`, with its press folder. The Herdr look finds a session only through a terminal's label, so it can no longer
 * show these. A session published from `ownTerminal` stays, since the host starting there may not have labelled it
 * yet. A file that is not a session the inbox published, in a format this build knows, stays. Resolves with the ids
 * it removed.
 */
export async function sweepPublished(
  files: SweepFiles,
  appHome: string,
  labelled: ReadonlySet<string>,
  ownTerminal: string,
  now: number,
): Promise<string[]> {
  const folder = publishedSessionsFolder(appHome)
  const names = (await files.list(folder).catch(() => [])).filter(isSessionFile)
  const removed: string[] = []
  for (const name of names) {
    const id = name.slice(0, -'.json'.length)
    if (labelled.has(id)) continue
    const session = published(await files.read(joinPath(folder, name)).catch(() => null), id)
    if (!session || session.terminal === ownTerminal || now - session.writtenAt < SWEEP_AFTER_MS) continue
    await unpublishSession(files, appHome, id)
    removed.push(id)
  }

  return removed
}

/**
 * Removes each published session of `host` other than `sessionId` whose file names `terminal`, with its press folder,
 * as when `sessionId` starts in a terminal where an earlier session of that host ran. No host then applies a press for
 * those sessions. Resolves with the ids it removed.
 */
export async function unpublishOthersHere(
  files: SweepFiles,
  appHome: string,
  host: ClientId,
  terminal: string,
  sessionId: string,
): Promise<string[]> {
  const names = (await files.list(publishedSessionsFolder(appHome)).catch(() => [])).filter(isSessionFile)
  const others = names.map(name => name.slice(0, -'.json'.length)).filter(id => id !== sessionId)
  const here = await Promise.all(others.map(id => isPublishedHere(files.read, appHome, id, host, terminal)))
  const removed = others.filter((_, i) => here[i])
  await Promise.all(removed.map(id => unpublishSession(files, appHome, id)))

  return removed
}

/**
 * Removes each temporary file or folder an install, update or answer left in `<app home>/inbox/` over
 * `SWEEP_AFTER_MS` before `now`, as when its host stopped mid-write. Resolves with how many it removed.
 */
export async function sweepModTemporaries(files: SweepFiles, appHome: string, now: number): Promise<number> {
  const folder = joinPath(appHome, 'inbox')
  const names = await files.list(folder).catch(() => [])
  const stale = names.filter(name => {
    const at = modTemporaryWrittenAt(name)

    return at !== null && now - at >= SWEEP_AFTER_MS
  })
  for (const name of stale) await files.removeFolder(joinPath(folder, name))

  return stale.length
}

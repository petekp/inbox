import { stat } from 'node:fs/promises'
import { publishedSessionPath } from '../../core/remote/herdr'
import type { ReadSession } from '../../core/remote/herdr-read'
import { summaryAskCount } from '../../core/remote/summary'
import { isMaybeStale, unsentWords } from '../../core/view/band'
import { sessionView, type SessionView } from '../../core/view/session-view'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import type { SessionBinding } from './binding'
import { readInbox } from './read-inbox'

type ReadInbox = Extract<ReadSession, { is: 'read' }>

/**
 * What the session list shows from one session file. It holds until the file changes, since time alone moves none of it.
 * With `NO_HOLDS` a settled row or PR is left out as soon as it settles, and the rest are counted by their presses' turns
 * and outcomes and by what the PRs last read as, never by how long ago that was.
 */
type ListedSession = {
  envelope: Pick<ReadInbox['envelope'], 'sessionId' | 'terminal' | 'host' | 'agent' | 'remoteProtocol'>
  projectFolder: string | null
  isTurnRunning: boolean
  isLedgerCurrent: boolean
  /** Whether the agent could not read its saved inbox, so `counts` says nothing of what waits. */
  isReadFailed: boolean
  counts: { asks: number; findings: number; prs: number }
  /** What waits for the person's next message, as `unsentWords` gives it. */
  unsent: string | null
}

export const viewOfRead = (read: ReadInbox, now: number): SessionView =>
  sessionView(read.session, now, SETTLED_MS, NO_HOLDS, {}, false, {
    isReadFailed: read.isReadFailed,
    isFetchingPrs: read.isFetchingPrs,
    turnReadFailedAt: read.turnReadFailedAt,
    openDialog: read.openDialog?.kind ?? null,
    isDemo: false,
  })

export function listedSession(read: ReadInbox, now: number): ListedSession {
  const { sessionId, terminal, host, agent, remoteProtocol } = read.envelope
  const view = viewOfRead(read, now)

  return {
    envelope: { sessionId, terminal, host, agent, remoteProtocol },
    projectFolder: read.projectFolder,
    isTurnRunning: read.session.presence.isTurnRunning,
    isLedgerCurrent: !isMaybeStale(view.sync.ledger),
    isReadFailed: read.isReadFailed,
    counts: {
      asks: summaryAskCount(read.session, view, read.openDialog, agent),
      findings: view.findings.count,
      prs: view.prs.count,
    },
    unsent: unsentWords(view.lastActions),
  }
}

/**
 * How long a file must have gone unchanged before what it holds is kept. A file system with coarse times can give two
 * writes in a row the same times, so a file changed more recently is read again on the next list.
 */
const SETTLED_FILE_MS = 1000

/** Names the content of the file at `path`, or null while the file is missing or changed too recently to name it. */
async function settledFileKey(path: string): Promise<string | null> {
  const info = await stat(path, { bigint: true }).catch(() => null)
  if (info === null || Date.now() - Number(info.ctimeMs) < SETTLED_FILE_MS) return null

  return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':')
}

const keptById = new Map<string, { fileKey: string; session: ListedSession }>()

/**
 * What the list shows of the session `id` names, from its file. A file on this computer is read again only once it
 * changed. A file on another machine is read each time. Throws as `readInbox` does, and keeps nothing then.
 */
export async function readListedSession(id: string, binding: SessionBinding): Promise<ListedSession> {
  if (binding.machine) {
    const read = await readInbox(binding, { fresh: true, retryTorn: false, verifiedConnected: true })
    return listedSession(read, Date.now())
  }
  const fileKey = await settledFileKey(publishedSessionPath(binding.appHome, binding.session))
  const kept = keptById.get(id)
  if (kept && kept.fileKey === fileKey) return kept.session
  keptById.delete(id)
  const session = listedSession(await readInbox(binding, { retryTorn: false }), Date.now())
  if (fileKey !== null) keptById.set(id, { fileKey, session })

  return session
}

/** Drops what is kept of every session but those `ids` names. */
export function keepOnlyListed(ids: ReadonlySet<string>): void {
  for (const id of keptById.keys()) if (!ids.has(id)) keptById.delete(id)
}

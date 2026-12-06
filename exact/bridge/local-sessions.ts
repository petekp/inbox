import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Precondition } from '../../core/domain/preconditions'
import type { RowPress } from '../../core/domain/presses'
import type { SessionKey, SessionSummary } from '../../core/domain/session-tree'
import { createLocalProvider, localStateFolder, type LocalProviderFiles } from '../../core/remote/local-provider'
import type { PressOutcome, ProviderList, SessionProvider } from '../../core/remote/session-provider'
import type { PrPress } from '../../core/view/pr-press'
import type { Result } from '../app.contract'

type DirectoryEntry = Result<'loadSessions'>['entries'][number]

export function localCatalogId(sessionKey: SessionKey): string {
  return createHash('sha256').update(`local\0${sessionKey}`).digest('hex')
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    return code === 'EPERM'
  }
}

const nodeLocalFiles: LocalProviderFiles = {
  async list(folder: string): Promise<string[]> {
    try {
      return await readdir(folder)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
  },
  async read(path: string): Promise<string | null> {
    try {
      return await readFile(path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  },
  async write(path: string, text: string): Promise<void> {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    await writeFile(path, text, { encoding: 'utf8', mode: 0o600 })
  },
  async move(from: string, to: string): Promise<void> {
    await mkdir(dirname(to), { recursive: true, mode: 0o700 })
    await rename(from, to)
  },
  async remove(path: string): Promise<void> {
    try {
      await unlink(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  },
  async livePids(pids: readonly number[]): Promise<ReadonlySet<number>> {
    return new Set(pids.filter(isPidAlive))
  },
}

type BridgeLocalProvider = {
  readonly stateFolder: string | null
  readonly provider: SessionProvider
  list(): Promise<ProviderList>
  directory(now?: number): Promise<DirectoryEntry[]>
  summaryByCatalogId(id: string): SessionSummary | undefined
  summaryBySessionKey(key: SessionKey): SessionSummary | undefined
  apply(
    sessionKey: SessionKey,
    press: RowPress | PrPress,
    preconditions: readonly Precondition[],
    now?: number,
  ): Promise<PressOutcome>
}

function entryStateOf(s: SessionSummary): DirectoryEntry['state'] {
  if (s.state === 'ended') return 'ended'
  if (s.state === 'unreachable') return 'disconnected'
  if (s.counts.needsYou > 0) return 'waiting'
  if (s.isTurnRunning) return 'working'
  return 'active'
}

function summaryToDirectoryEntry(s: SessionSummary, _duplicateNames?: ReadonlySet<string>): DirectoryEntry {
  const id = localCatalogId(s.sessionKey)
  const attentionParts: string[] = []
  if (s.counts.needsYou > 0) attentionParts.push(`Asks ${s.counts.needsYou}`)
  if (s.counts.findings > 0) attentionParts.push(`Finds ${s.counts.findings}`)
  if (s.counts.prs > 0) attentionParts.push(`PRs ${s.counts.prs}`)
  return {
    id,
    session: s.sessionId,
    name: s.name,
    project: s.project ? (s.project.split('/').filter(Boolean).pop() ?? '') : '',
    location: [s.host, s.head?.title ?? s.goal ?? ''].filter(Boolean).join(' · '),
    host: s.host,
    agent: s.agent,
    state: entryStateOf(s),
    reason: s.unreachableWhy ?? '',
    asks: s.counts.needsYou,
    attention: attentionParts.join(' · '),
    fresh: s.state !== 'unreachable' && s.state !== 'ended',
    readOnly: s.state === 'ended' || s.state === 'unreachable',
  }
}

/**
 * Node/Bun host wrapper around `core/remote/local-provider.ts` so Exact's bridge discovers
 * non-Herdr local sessions (Claude, Codex CLI, omp, OpenCode, or standalone agents) via `$XDG_STATE_HOME/inbox`.
 */
export function createBridgeLocalProvider(opts?: {
  stateFolder?: string | null
  publishedSessionsDir?: string | null
  pressesDir?: string | null
  files?: LocalProviderFiles
}): BridgeLocalProvider {
  const stateFolder = opts?.stateFolder === undefined ? localStateFolder(process.env) : opts.stateFolder
  const byCatalogId = new Map<string, SessionSummary>()
  const bySessionKey = new Map<SessionKey, SessionSummary>()

  const inner: SessionProvider = stateFolder
    ? createLocalProvider({
        files: opts?.files ?? nodeLocalFiles,
        stateFolder,
        publishedSessionsDir: opts?.publishedSessionsDir,
        pressesDir: opts?.pressesDir,
      })
    : {
        id: 'local',
        async list() {
          return { summaries: [], degraded: [] }
        },
        async view() {
          return null
        },
        async apply() {
          return { is: 'not-taken', reason: 'Local Inbox state directory is unavailable.' }
        },
      }

  const syncMaps = (summaries: readonly SessionSummary[]) => {
    byCatalogId.clear()
    bySessionKey.clear()
    for (const s of summaries) {
      byCatalogId.set(localCatalogId(s.sessionKey), s)
      bySessionKey.set(s.sessionKey, s)
    }
  }

  return {
    stateFolder,
    provider: inner,
    async list(): Promise<ProviderList> {
      const result = await inner.list()
      syncMaps(result.summaries)
      return result
    },
    async directory(): Promise<DirectoryEntry[]> {
      const { summaries } = await inner.list()
      syncMaps(summaries)
      const counts = new Map<string, number>()
      for (const s of summaries) counts.set(s.name, (counts.get(s.name) ?? 0) + 1)
      const duplicates = new Set([...counts.entries()].filter(([, n]) => n > 1).map(([name]) => name))
      return summaries.map(s => summaryToDirectoryEntry(s, duplicates))
    },
    summaryByCatalogId(id: string): SessionSummary | undefined {
      return byCatalogId.get(id)
    },
    summaryBySessionKey(key: SessionKey): SessionSummary | undefined {
      return bySessionKey.get(key)
    },
    apply(sessionKey: SessionKey, press: RowPress | PrPress, preconditions: readonly Precondition[], now = Date.now()) {
      return inner.apply(sessionKey, press, preconditions, now)
    },
  }
}

export const bridgeLocalProvider = createBridgeLocalProvider()

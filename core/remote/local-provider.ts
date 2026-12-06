import { withRemoteExpiry, type Precondition } from '../domain/preconditions'
import type { RowPress } from '../domain/presses'
import { inboxStateFolder } from '../domain/question-history'
import { sessionKeyOf, type SessionKey, type SessionSummary } from '../domain/session-tree'
import type { RegistryEntry, RegistryFiles } from '../runtime/session-registry'
import type { PrPress } from '../view/pr-press'
import { NO_HOLDS } from '../view/timing'
import { isSessionFile, sessionFile } from '../view/session-files'
import { HERDR_FORMAT } from './herdr'
import { pressFileText } from './herdr-press-write'
import { readSession } from './herdr-read'
import type { PressOutcome, ProviderList, SessionProvider } from './session-provider'
import type { Session } from '../../types'

export type LocalProviderFiles = Pick<RegistryFiles, 'list' | 'read' | 'write' | 'move' | 'remove' | 'livePids'>

/** Folder containing compact per-session summaries under `$XDG_STATE_HOME/inbox` or `~/.local/state/inbox`. */
export function localSummariesFolder(stateFolder: string): string {
  return `${stateFolder}/summaries`
}

/** Resolves the platform-agnostic local Inbox state directory (`inboxStateFolder(env)`). */
export function localStateFolder(env: Readonly<Record<string, string | undefined>>): string | null {
  return inboxStateFolder(env)
}

function summaryFileName(host: string, sessionId: string): string {
  const safeHost = host.replace(/[^\w.-]/g, '_') || 'local'
  return `${safeHost}-${sessionFile(sessionId)}`
}

function isSummary(raw: unknown): raw is SessionSummary {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  const s = raw as Partial<SessionSummary>
  return (
    s.format === 1 &&
    typeof s.sessionKey === 'string' &&
    typeof s.sessionId === 'string' &&
    s.sessionId.length > 0 &&
    typeof s.host === 'string' &&
    typeof s.writtenAt === 'number' &&
    Array.isArray(s.asks) &&
    Array.isArray(s.findings) &&
    Array.isArray(s.prs)
  )
}

function registryToSummary(entry: RegistryEntry): SessionSummary {
  const sessionKey = sessionKeyOf('local', entry.host, entry.sessionId)
  const state = entry.counts.needsYou > 0 ? 'waiting' : entry.isTurnRunning ? 'running' : 'idle'
  return {
    format: 1,
    sessionKey,
    sessionId: entry.sessionId,
    provider: 'local',
    client: entry.host,
    host: entry.host,
    name: entry.projectFolder ? (entry.projectFolder.split('/').filter(Boolean).pop() ?? entry.agent) : entry.agent,
    project: entry.projectFolder,
    agent: entry.agent,
    role: 'standalone',
    explicitParentKey: null,
    nativeParentKey: null,
    state,
    writtenAt: entry.writtenAt,
    pid: entry.pid,
    goal: null,
    head: null,
    isTurnRunning: entry.isTurnRunning,
    isStopped: false,
    stopReason: null,
    counts: entry.counts,
    asks: [],
    findings: [],
    prs: [],
    delegates: [],
    unreachableSince: null,
    unreachableWhy: null,
    capabilities: { canFocus: false, remoteActions: [] },
  }
}

/**
 * Atomically writes a compact `SessionSummary` to `<stateFolder>/summaries/<host>-<sessionId>.json`.
 * Skips redundant writes when only `writtenAt` changed, keeping steady-state disk traffic near zero.
 */
export async function writeLocalSummary(
  files: Pick<LocalProviderFiles, 'read' | 'write' | 'move'>,
  stateFolder: string,
  summary: SessionSummary,
): Promise<void> {
  const path = `${localSummariesFolder(stateFolder)}/${summaryFileName(summary.client, summary.sessionId)}`
  const existingText = await files.read(path)
  if (existingText !== null) {
    try {
      const existing = JSON.parse(existingText) as SessionSummary
      if (isSummary(existing)) {
        const a = { ...existing, writtenAt: 0 }
        const b = { ...summary, writtenAt: 0 }
        if (JSON.stringify(a) === JSON.stringify(b)) return
      }
    } catch {
      // Overwrite corrupted file
    }
  }
  const tmp = `${path}.${summary.writtenAt}.tmp`
  await files.write(tmp, JSON.stringify(summary))
  await files.move(tmp, path)
}

function registryEntryOf(text: string | null): RegistryEntry | null {
  if (!text) return null
  try {
    const raw = JSON.parse(text) as Partial<RegistryEntry> | null
    return raw?.format === 1 && typeof raw.sessionId === 'string' && Number.isInteger(raw.pid)
      ? (raw as RegistryEntry)
      : null
  } catch {
    return null
  }
}

/**
 * Platform-agnostic `SessionProvider` backed by the local Inbox state directory (`~/.local/state/inbox`):
 * reads `<stateFolder>/summaries/*.json`, falls back to `<stateFolder>/registry/*.json`, prunes ended PIDs,
 * reads full sessions from published paths or optional `appHome`, and writes `PressFile`s to `presses/`.
 */
export function createLocalProvider(opts: {
  files: LocalProviderFiles
  stateFolder: string
  publishedSessionsDir?: string | null
  pressesDir?: string | null
  random?: () => number
  onWake?: (session: SessionSummary, pressId: string) => Promise<void>
}): SessionProvider {
  const { files, stateFolder } = opts
  const random = opts.random ?? Math.random
  const summariesByKey = new Map<SessionKey, SessionSummary>()

  return {
    id: 'local',

    async list(): Promise<ProviderList> {
      const summariesDir = localSummariesFolder(stateFolder)
      const registryDir = `${stateFolder}/registry`
      const [summaryNames, registryNames] = await Promise.all([
        files.list(summariesDir).catch(() => []),
        files.list(registryDir).catch(() => []),
      ])

      const parsedSummaries: { path: string; summary: SessionSummary }[] = []
      const seenKeys = new Set<string>()

      await Promise.all(
        summaryNames
          .filter(name => name.endsWith('.json'))
          .map(async name => {
            const path = `${summariesDir}/${name}`
            const text = await files.read(path)
            if (!text) return
            try {
              const raw: unknown = JSON.parse(text)
              if (isSummary(raw)) {
                parsedSummaries.push({ path, summary: raw })
                seenKeys.add(`${raw.client}\0${raw.sessionId}`)
              }
            } catch {
              // Ignore unreadable summary files
            }
          }),
      )

      const parsedRegistry: { path: string; summary: SessionSummary }[] = []
      await Promise.all(
        registryNames
          .filter(name => name.endsWith('.json'))
          .map(async name => {
            const path = `${registryDir}/${name}`
            const entry = registryEntryOf(await files.read(path))
            if (!entry) return
            if (seenKeys.has(`${entry.host}\0${entry.sessionId}`)) return
            parsedRegistry.push({ path, summary: registryToSummary(entry) })
          }),
      )

      const pids = [
        ...new Set(
          [...parsedSummaries, ...parsedRegistry].map(x => x.summary.pid).filter((p): p is number => p !== null),
        ),
      ]
      const livePids = pids.length > 0 ? await files.livePids(pids) : null

      const liveSummaries: SessionSummary[] = []
      summariesByKey.clear()

      for (const { path, summary } of parsedSummaries) {
        if (livePids && summary.pid !== null && !livePids.has(summary.pid)) {
          await files.remove(path).catch(() => undefined)
          continue
        }
        summariesByKey.set(summary.sessionKey, summary)
        liveSummaries.push(summary)
      }
      for (const { summary } of parsedRegistry) {
        if (livePids && summary.pid !== null && !livePids.has(summary.pid)) continue
        summariesByKey.set(summary.sessionKey, summary)
        liveSummaries.push(summary)
      }

      return { summaries: liveSummaries, degraded: [] }
    },

    async view(sessionKey: SessionKey): Promise<Session | null> {
      const summary = summariesByKey.get(sessionKey)
      if (!summary || !opts.publishedSessionsDir || !isSessionFile(`${summary.sessionId}.json`)) return null
      const path = `${opts.publishedSessionsDir}/${sessionFile(summary.sessionId)}`
      const read = readSession(await files.read(path))
      return read.is === 'read' ? read.session : null
    },

    async apply(
      sessionKey: SessionKey,
      press: RowPress | PrPress,
      preconditions: readonly Precondition[],
      now: number,
    ): Promise<PressOutcome> {
      const summary = summariesByKey.get(sessionKey)
      if (!summary) return { is: 'not-taken', reason: 'Session is not active.' }
      const pressesDir = opts.pressesDir ?? `${stateFolder}/presses`
      if (!isSessionFile(`${summary.sessionId}.json`)) return { is: 'not-taken', reason: 'Invalid session id.' }

      const pressId = `${now}-${Math.floor(random() * 1e9).toString(16)}-${HERDR_FORMAT}`
      const targetPath = `${pressesDir}/${summary.sessionId}/${pressId}.json`
      const tmpPath = `${targetPath}.tmp`
      const when = withRemoteExpiry(preconditions, now)
      const body = pressFileText(pressId, now, press, NO_HOLDS, null, when)

      try {
        await files.write(tmpPath, body)
      } catch (error) {
        return {
          is: 'not-taken',
          reason: error instanceof Error ? error.message : 'Could not stage press file.',
        }
      }
      try {
        await files.move(tmpPath, targetPath)
      } catch (error) {
        return {
          is: 'unknown',
          pressId,
          reason: error instanceof Error ? error.message : 'Could not commit press file.',
        }
      }

      if (opts.onWake) await opts.onWake(summary, pressId).catch(() => undefined)
      return { is: 'taken', pressId }
    },
  }
}

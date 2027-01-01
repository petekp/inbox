import { checksTaken } from './remote-actions'
import { withRemoteExpiry, type Precondition } from '../domain/preconditions'
import type { RowPress } from '../domain/presses'
import { inboxStateFolder } from '../domain/question-history'
import { sessionKeyOf, type SessionKey, type SessionSummary } from '../domain/session-tree'
import { mapFiles } from '../runtime/file-batches'
import type { RegistryEntry, RegistryFiles } from '../runtime/session-registry'
import type { PrPress } from '../view/pr-press'
import { NO_HOLDS } from '../view/timing'
import { isSessionFile, sessionFile } from '../view/session-files'
import { HERDR_FORMAT } from './herdr'
import { pressFileText } from './herdr-press-write'
import { readSession } from './herdr-read'
import type { PressOutcome, ProviderList, SessionProvider } from './session-provider'
import type { Session } from '../../types'

export type LocalProviderFiles = Pick<RegistryFiles, 'list' | 'read' | 'write' | 'move' | 'remove' | 'livePids'> & {
  /**
   * Moves the file at `from` to `to` unless a file is at `to`, checking and placing it in one step. Resolves false,
   * leaving both, when one is.
   */
  moveNoReplace(from: string, to: string): Promise<boolean>
}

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

/** Where `client`'s summary of session `sessionId` lives: `<stateFolder>/summaries/<client>-<sessionId>.json`. */
export function localSummaryPath(stateFolder: string, client: string, sessionId: string): string {
  return `${localSummariesFolder(stateFolder)}/${summaryFileName(client, sessionId)}`
}

/** The folder a scoped inbox writes session `sessionId`'s presses to. Throws for an unsafe id. */
export function localPressFolder(stateFolder: string, sessionId: string): string {
  sessionFile(sessionId)

  return `${stateFolder}/presses/${sessionId}`
}

/** The summary a summary file's text holds, or null when it is missing or not a summary. */
export function readLocalSummary(text: string | null): SessionSummary | null {
  try {
    const raw: unknown = text === null ? null : JSON.parse(text)
    return isSummary(raw) ? raw : null
  } catch {
    return null
  }
}

function isSummary(raw: unknown): raw is SessionSummary {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  const s = raw as Partial<SessionSummary>
  return (
    s.format === 1 &&
    typeof s.sessionKey === 'string' &&
    typeof s.sessionId === 'string' &&
    s.sessionId.length > 0 &&
    typeof s.provider === 'string' &&
    typeof s.client === 'string' &&
    typeof s.host === 'string' &&
    typeof s.name === 'string' &&
    (s.pid === null || (typeof s.pid === 'number' && Number.isInteger(s.pid))) &&
    typeof s.state === 'string' &&
    typeof s.writtenAt === 'number' &&
    Boolean(
      s.counts &&
      typeof s.counts.needsYou === 'number' &&
      typeof s.counts.findings === 'number' &&
      typeof s.counts.prs === 'number',
    ) &&
    Boolean(s.capabilities && Array.isArray(s.capabilities.remoteActions)) &&
    Array.isArray(s.asks) &&
    Array.isArray(s.findings) &&
    Array.isArray(s.prs) &&
    Array.isArray(s.delegates) &&
    (s.pressOutcomes === undefined ||
      (typeof s.pressOutcomes === 'object' &&
        s.pressOutcomes !== null &&
        !Array.isArray(s.pressOutcomes) &&
        Object.values(s.pressOutcomes).every(
          v =>
            v !== null &&
            typeof v === 'object' &&
            !Array.isArray(v) &&
            (v.outcome === 'applied' || v.outcome === 'stale' || v.outcome === 'refused' || v.outcome === 'expired') &&
            typeof v.at === 'number',
        )))
  )
}

function registryToSummary(entry: RegistryEntry, host: string): SessionSummary {
  const sessionKey = sessionKeyOf('local', host, entry.sessionId)
  const state = entry.counts.needsYou > 0 ? 'waiting' : entry.isTurnRunning ? 'running' : 'idle'
  return {
    format: 1,
    sessionKey,
    sessionId: entry.sessionId,
    provider: 'local',
    client: entry.host,
    host,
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
 * Atomically writes a compact `SessionSummary` to `<stateFolder>/summaries/<client>-<sessionId>.json`.
 * Skips redundant writes when only `writtenAt` changed, keeping steady-state disk traffic near zero. Resolves whether it
 * wrote.
 */
export async function writeLocalSummary(
  files: Pick<LocalProviderFiles, 'read' | 'write' | 'move'> & { remove?: LocalProviderFiles['remove'] },
  stateFolder: string,
  summary: SessionSummary,
): Promise<boolean> {
  const path = localSummaryPath(stateFolder, summary.client, summary.sessionId)
  const existingText = await files.read(path).catch(() => null)
  if (existingText !== null) {
    try {
      const existing = JSON.parse(existingText) as SessionSummary
      if (isSummary(existing)) {
        const a = { ...existing, writtenAt: 0 }
        const b = { ...summary, writtenAt: 0 }
        if (JSON.stringify(a) === JSON.stringify(b)) return false
      }
    } catch {
      // Overwrite corrupted file
    }
  }
  const nonce = Math.random().toString(36).slice(2, 10)
  const tmp = `${path}.${summary.writtenAt}.${nonce}.tmp`
  try {
    await files.write(tmp, JSON.stringify(summary))
    await files.move(tmp, path)
  } catch (error) {
    if (files.remove) await files.remove(tmp).catch(() => undefined)
    throw error
  }

  return true
}

/** How many times cleanup takes aside an older summary another cleanup put back, before its last put-back. */
const PUT_BACK_TRIES = 3

/** Whether both texts read as summaries and the first was written before the second. */
function isWrittenBefore(first: string | undefined, second: string | undefined): boolean {
  const [firstAt, secondAt] = [first, second].map(text => readLocalSummary(text ?? null)?.writtenAt)
  return firstAt !== undefined && secondAt !== undefined && firstAt < secondAt
}

/**
 * Removes the summary at `path` only while it still holds `text`, as read when its process had ended. It moves the file
 * aside before checking, so a summary a resumed session wrote since stays: a moved file that changed, or that could not
 * be read, goes back. When another file took its place, that file stays unless both read as summaries and the moved one
 * was written later, since another cleanup may have put back an older one. A file taken aside that cannot be read goes
 * back, since a resumed session may have written it after the read. Each try ends with a put-back, so a file is at
 * `path` when it returns.
 * `now` names the moved files as temporary ones, which `sweepLocalState` removes when left behind.
 */
export async function removeSummaryIfUnchanged(
  files: Pick<LocalProviderFiles, 'read' | 'move' | 'moveNoReplace' | 'remove'>,
  path: string,
  text: string,
  now: number,
): Promise<void> {
  const takeAside = async () => {
    const aside = `${path}.${now}.${Math.random().toString(36).slice(2, 10)}.tmp`
    const isMoved = await files.move(path, aside).then(
      () => true,
      () => false,
    )
    const moved = isMoved ? await files.read(aside).catch(() => undefined) : null
    return moved === null ? null : { aside, moved }
  }
  let held = await takeAside()
  if (!held) return
  if (held.moved === text) return files.remove(held.aside)
  for (let tries = 0; ; tries++) {
    if (await files.moveNoReplace(held.aside, path)) return
    if (tries === PUT_BACK_TRIES) return files.remove(held.aside)
    const current = await files.read(path).catch(() => undefined)
    if (current === null) continue
    if (!isWrittenBefore(current, held.moved)) return files.remove(held.aside)
    const other = await takeAside()
    if (!other) continue
    const isOtherOlder = isWrittenBefore(other.moved, held.moved)
    await files.remove(isOtherOlder ? other.aside : held.aside)
    if (!isOtherOlder) held = other
  }
}

function registryEntryOf(text: string | null): RegistryEntry | null {
  if (!text) return null
  try {
    const raw = JSON.parse(text) as Partial<RegistryEntry> | null
    return raw?.format === 1 &&
      typeof raw.sessionId === 'string' &&
      raw.sessionId.length > 0 &&
      typeof raw.host === 'string' &&
      typeof raw.agent === 'string' &&
      Number.isInteger(raw.pid) &&
      Boolean(
        raw.counts &&
        typeof raw.counts.needsYou === 'number' &&
        typeof raw.counts.findings === 'number' &&
        typeof raw.counts.prs === 'number',
      )
      ? (raw as RegistryEntry)
      : null
  } catch {
    return null
  }
}

export type LocalProvider = Omit<SessionProvider, 'apply'> & {
  /** A durable sender records the press id before the host can see its file. */
  apply(
    ...args: [...Parameters<SessionProvider['apply']>, beforePublish?: (pressId: string) => Promise<void>]
  ): Promise<PressOutcome>
}

/**
 * Platform-agnostic `SessionProvider` backed by the local Inbox state directory (`~/.local/state/inbox`):
 * reads `<stateFolder>/summaries/*.json`, falls back to `<stateFolder>/registry/*.json`, prunes ended PIDs,
 * reads full sessions from published paths or optional `appHome`, and writes `PressFile`s to `presses/`.
 */
export function createLocalProvider(opts: {
  files: LocalProviderFiles
  stateFolder: string
  host?: string
  publishedSessionsDir?: string | null
  pressesDir?: string | null
  random?: () => number
  now?: () => number
  onWake?: (session: SessionSummary, pressId: string) => Promise<void>
}): LocalProvider {
  const { files, stateFolder } = opts
  const host = opts.host ?? 'local'
  const random = opts.random ?? Math.random
  const now = opts.now ?? Date.now
  let summariesByKey = new Map<SessionKey, SessionSummary>()

  const scan = async (): Promise<ProviderList> => {
    const summariesDir = localSummariesFolder(stateFolder)
    const registryDir = `${stateFolder}/registry`
    const [summaryNames, registryNames] = await Promise.all([
      files.list(summariesDir).catch(() => []),
      files.list(registryDir).catch(() => []),
    ])

    const summaries = await mapFiles(
      summaryNames.filter(name => name.endsWith('.json')),
      async name => {
        const path = `${summariesDir}/${name}`
        const text = await files.read(path).catch(() => null)
        if (!text) return null
        try {
          const raw: unknown = JSON.parse(text)
          return isSummary(raw) ? { path, text, summary: raw } : null
        } catch {
          return null
        }
      },
    )
    const parsedSummaries = summaries.filter(s => s !== null)
    const registry = await mapFiles(
      registryNames.filter(name => name.endsWith('.json')),
      async name => {
        const path = `${registryDir}/${name}`
        return registryEntryOf(await files.read(path).catch(() => null))
      },
    )
    const parsedRegistry = registry.filter(r => r !== null)
    const pids = [
      ...new Set(
        [...parsedSummaries.map(x => x.summary.pid), ...parsedRegistry.map(x => x.pid)].filter(
          (p): p is number => p !== null,
        ),
      ),
    ]
    const livePids = pids.length > 0 ? await files.livePids(pids).catch(() => null) : null

    const nextSummariesByKey = new Map<SessionKey, SessionSummary>()
    const liveSummaries: SessionSummary[] = []
    const seenKeys = new Set<string>()
    const stale: { path: string; text: string }[] = []

    for (const { path, text, summary } of parsedSummaries) {
      if (livePids && summary.pid !== null && !livePids.has(summary.pid)) {
        stale.push({ path, text })
        continue
      }
      seenKeys.add(`${summary.client}\0${summary.sessionId}`)
      nextSummariesByKey.set(summary.sessionKey, summary)
      liveSummaries.push(summary)
    }

    for (const entry of parsedRegistry) {
      if (seenKeys.has(`${entry.host}\0${entry.sessionId}`)) continue
      if (livePids && !livePids.has(entry.pid)) continue
      const summary = registryToSummary(entry, host)
      nextSummariesByKey.set(summary.sessionKey, summary)
      liveSummaries.push(summary)
    }

    const at = now()
    await mapFiles(stale, e => removeSummaryIfUnchanged(files, e.path, e.text, at).catch(() => undefined))
    summariesByKey = nextSummariesByKey
    return { summaries: liveSummaries, degraded: [] }
  }

  let listing: Promise<ProviderList> | null = null
  const loadList = () =>
    (listing ??= scan().finally(() => {
      listing = null
    }))

  return {
    id: 'local',

    list: loadList,

    async view(sessionKey: SessionKey): Promise<Session | null> {
      let summary = summariesByKey.get(sessionKey)
      if (!summary) {
        await loadList()
        summary = summariesByKey.get(sessionKey)
      }
      if (!summary || !opts.publishedSessionsDir || !isSessionFile(`${summary.sessionId}.json`)) return null
      const path = `${opts.publishedSessionsDir}/${sessionFile(summary.sessionId)}`
      const read = readSession(await files.read(path).catch(() => null))
      return read.is === 'read' ? read.session : null
    },

    async apply(
      sessionKey: SessionKey,
      press: RowPress | PrPress,
      preconditions: readonly Precondition[],
      now: number,
      beforePublish?: (pressId: string) => Promise<void>,
    ): Promise<PressOutcome> {
      let summary = summariesByKey.get(sessionKey)
      if (!summary) {
        await loadList()
        summary = summariesByKey.get(sessionKey)
      }
      if (!summary) return { is: 'not-taken', reason: 'Session is not active.' }
      if (summary.pid !== null) {
        const live = await files.livePids([summary.pid]).catch(() => null)
        if (live && !live.has(summary.pid)) return { is: 'not-taken', reason: 'This session has ended.' }
      }
      const pressesDir = opts.pressesDir ?? `${stateFolder}/presses`
      if (!isSessionFile(`${summary.sessionId}.json`)) return { is: 'not-taken', reason: 'Invalid session id.' }

      const pressId = `${now}-${Math.floor(random() * 1e9).toString(16)}-${HERDR_FORMAT}`
      const targetPath = `${pressesDir}/${summary.sessionId}/${pressId}.json`
      const tmpPath = `${targetPath}.tmp`
      const when = withRemoteExpiry(checksTaken(summary.capabilities.remoteActions, preconditions), now)
      const body = pressFileText(pressId, now, press, NO_HOLDS, null, when)

      try {
        await files.write(tmpPath, body)
        await beforePublish?.(pressId)
      } catch (error) {
        await files.remove(tmpPath).catch(() => undefined)
        return {
          is: 'not-taken',
          reason: error instanceof Error ? error.message : 'Could not stage press file.',
        }
      }
      try {
        await files.move(tmpPath, targetPath)
      } catch (error) {
        await files.remove(tmpPath).catch(() => undefined)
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

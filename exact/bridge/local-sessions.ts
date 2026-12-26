import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { join } from 'node:path'
import { REMOTE_PRESS_EXPIRY_MS, withRemoteExpiry, type Precondition } from '../../core/domain/preconditions'
import type { RowPress } from '../../core/domain/presses'
import { sessionDisplayName, type SessionKey, type SessionSummary } from '../../core/domain/session-tree'
import {
  createLocalProvider,
  localStateFolder,
  type LocalProvider,
  type LocalProviderFiles,
} from '../../core/remote/local-provider'
import type { PressOutcome, ProviderList, SessionProvider } from '../../core/remote/session-provider'
import type { PrPress } from '../../core/view/pr-press'
import { isPidRunning } from '../../node-host/pid'
import { moveNoReplace } from '../../node-host/summary-files'
import type { Result } from '../app.contract'

type PressReceipt = Result<'press'>

type DirectoryEntry = Result<'loadSessions'>['entries'][number]

export function localCatalogId(sessionKey: SessionKey): string {
  return createHash('sha256').update(`local\0${sessionKey}`).digest('hex')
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
  moveNoReplace,
  async remove(path: string): Promise<void> {
    try {
      await unlink(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  },
  async livePids(pids: readonly number[]): Promise<ReadonlySet<number>> {
    return new Set(pids.filter(isPidRunning))
  },
}

type BridgeLocalProvider = {
  readonly stateFolder: string | null
  readonly provider: SessionProvider
  list(): Promise<ProviderList>
  directory(now?: number): Promise<DirectoryEntry[]>
  summaryByCatalogId(id: string): SessionSummary | undefined
  summaryBySessionKey(key: SessionKey): SessionSummary | undefined
  findByCatalogId(id: string): Promise<SessionSummary | undefined>
  findBySessionKey(key: SessionKey): Promise<SessionSummary | undefined>
  isPressGone(sessionId: string, pressId: string): Promise<boolean>
  apply(
    sessionKey: SessionKey,
    press: RowPress | PrPress,
    preconditions: readonly Precondition[],
    now?: number,
    beforePublish?: (pressId: string) => Promise<void>,
  ): Promise<PressOutcome>
}

function entryStateOf(s: SessionSummary): DirectoryEntry['state'] {
  if (s.state === 'ended') return 'ended'
  if (s.state === 'unreachable') return 'disconnected'
  if (s.counts.needsYou > 0) return 'waiting'
  if (s.isTurnRunning) return 'working'
  return 'active'
}

/** A session list entry's label of what waits in it, from its counts, as the session list draws it. */
export function entryAttention(counts: { asks: number; findings: number; prs: number }): string {
  return [
    ...(counts.asks > 0 ? [`Asks ${counts.asks}`] : []),
    ...(counts.findings > 0 ? [`Finds ${counts.findings}`] : []),
    ...(counts.prs > 0 ? [`PRs ${counts.prs}`] : []),
  ].join(' · ')
}

function summaryToDirectoryEntry(s: SessionSummary, _duplicateNames?: ReadonlySet<string>): DirectoryEntry {
  const id = localCatalogId(s.sessionKey)
  return {
    id,
    session: s.sessionId,
    name: sessionDisplayName(s.name),
    project: s.project ? (s.project.split('/').filter(Boolean).pop() ?? '') : '',
    location: [s.host, s.head?.title ?? s.goal ?? ''].filter(Boolean).join(' · '),
    host: s.host,
    agent: s.agent,
    state: entryStateOf(s),
    reason: s.unreachableWhy ?? '',
    asks: s.counts.needsYou,
    attention: entryAttention({ asks: s.counts.needsYou, findings: s.counts.findings, prs: s.counts.prs }),
    fresh: s.state !== 'unreachable' && s.state !== 'ended',
    readOnly: s.state === 'ended' || s.state === 'unreachable',
    duplicate: false,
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

  const inner: LocalProvider = stateFolder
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
    async findByCatalogId(id: string): Promise<SessionSummary | undefined> {
      const cached = byCatalogId.get(id)
      if (cached) return cached
      await this.list()
      return byCatalogId.get(id)
    },
    async findBySessionKey(key: SessionKey): Promise<SessionSummary | undefined> {
      const cached = bySessionKey.get(key)
      if (cached) return cached
      await this.list()
      return bySessionKey.get(key)
    },
    async isPressGone(sessionId: string, pressId: string): Promise<boolean> {
      const folder = opts?.pressesDir ?? (stateFolder ? join(stateFolder, 'presses') : null)
      if (!folder || !sessionId || !pressId || /[\\/]/.test(sessionId) || /[\\/]/.test(pressId)) return false
      if (sessionId === '.' || sessionId === '..' || pressId === '.' || pressId === '..') return false
      const text = await (opts?.files ?? nodeLocalFiles).read(join(folder, sessionId, `${pressId}.json`))
      return text === null
    },
    apply(sessionKey, press, preconditions, now = Date.now(), beforePublish) {
      return inner.apply(sessionKey, press, preconditions, now, beforePublish)
    },
  }
}

export const bridgeLocalProvider = createBridgeLocalProvider()

type LocalPressSaved = PressReceipt & {
  localSessionKey?: SessionKey
  key: string
  text: string
  session: string
  press: RowPress | PrPress
  submittedAt?: number
  sent?: { pressId: string; rowId: string }
}

export async function applyLocalScopedPress(o: {
  id: string
  requestKey: string
  requestText: string
  sessionKey: SessionKey
  rowId: string
  rowVersion: string | null
  drawnAt?: number
  press: RowPress | PrPress
  now?: number
  provider?: BridgeLocalProvider
  beforePublish?: (saved: LocalPressSaved) => Promise<void>
}): Promise<{ saved: LocalPressSaved } | { refused: string }> {
  const local = o.provider ?? bridgeLocalProvider
  const localTarget = await local.findBySessionKey(o.sessionKey)
  if (!localTarget) return { refused: 'This session is no longer available.' }
  let rowVersion = o.rowVersion
  if (!rowVersion && o.drawnAt !== undefined) {
    await local.list().catch(() => undefined)
    const fresh = local.summaryBySessionKey(o.sessionKey)
    const shown = [...(fresh?.asks ?? []), ...(fresh?.findings ?? [])].find(row => row.id === o.rowId)
    if (shown?.at !== o.drawnAt) return { refused: 'This changed before your press. Refresh and try again.' }
    rowVersion = shown.rowVersion ?? null
  }
  const localNow = o.now ?? Date.now()
  const preconditions: Precondition[] = withRemoteExpiry(
    rowVersion ? [{ kind: 'row-version', row: o.rowId, version: rowVersion }] : [],
    localNow,
  )
  const pending = (pressId: string): LocalPressSaved => ({
    ok: false,
    id: o.id,
    state: 'unconfirmed',
    error: 'Delivery is not confirmed. Your reply is kept.',
    localSessionKey: o.sessionKey,
    key: o.requestKey,
    text: o.requestText,
    session: localTarget.sessionId,
    press: o.press,
    submittedAt: localNow,
    sent: { pressId, rowId: o.rowId },
  })
  const outcome = await local.apply(o.sessionKey, o.press, preconditions, localNow, async pressId => {
    await o.beforePublish?.(pending(pressId))
  })
  if (outcome.is === 'not-taken') return { refused: outcome.reason }
  const receipt = pending(outcome.pressId)
  const saved: LocalPressSaved =
    outcome.is === 'taken'
      ? { ...receipt, ok: true, state: 'submitted', error: '' }
      : { ...receipt, error: outcome.reason }
  return { saved }
}

export async function reconcileLocalPressReceipt(
  receipt: LocalPressSaved,
  now = Date.now(),
  provider: BridgeLocalProvider = bridgeLocalProvider,
): Promise<{ done: true; updated: LocalPressSaved } | { done: false }> {
  if (!receipt.sent) return { done: false }
  if (receipt.localSessionKey) await provider.list().catch(() => undefined)
  const summary = receipt.localSessionKey ? provider.summaryBySessionKey(receipt.localSessionKey) : undefined
  const recorded = summary?.pressOutcomes?.[receipt.sent.pressId]
  if (recorded) {
    if (recorded.outcome === 'applied') {
      return { done: true, updated: { ...receipt, ok: true, state: 'confirmed', error: '' } }
    }
    if (recorded.outcome === 'stale') {
      return {
        done: true,
        updated: {
          ...receipt,
          ok: false,
          state: 'stale',
          error: recorded.reason || 'This item changed before your press.',
        },
      }
    }
    if (recorded.outcome === 'refused') {
      return {
        done: true,
        updated: {
          ...receipt,
          ok: false,
          state: 'refused',
          error: recorded.reason || 'The agent refused this press.',
        },
      }
    }
    return {
      done: true,
      updated: {
        ...receipt,
        ok: false,
        state: 'expired',
        error: recorded.reason || 'This press expired before the agent read it.',
      },
    }
  }
  if (await provider.isPressGone(receipt.session, receipt.sent.pressId)) {
    if (
      !summary ||
      summary.writtenAt > (receipt.submittedAt ?? 0) ||
      (receipt.submittedAt !== undefined && now - receipt.submittedAt > 15_000)
    ) {
      return {
        done: true,
        updated: {
          ...receipt,
          ok: false,
          state: 'unconfirmed',
          error: 'Delivery is not confirmed. Your reply is kept.',
        },
      }
    }
    return { done: false }
  }
  if (receipt.submittedAt !== undefined && now - receipt.submittedAt >= REMOTE_PRESS_EXPIRY_MS) {
    return {
      done: true,
      updated: {
        ...receipt,
        ok: false,
        state: 'expired',
        error: 'Delivery can no longer be checked. Your reply is kept.',
      },
    }
  }
  return { done: false }
}

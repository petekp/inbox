import { withRemoteExpiry, type Precondition } from '../../core/domain/preconditions'
import type { RowPress } from '../../core/domain/presses'
import {
  herdrSessionTitle,
  normalizeSessionRole,
  sessionKeyOf,
  type SessionKey,
  type SessionRole,
  type SessionSummary,
} from '../../core/domain/session-tree'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import type { ReadSession } from '../../core/remote/herdr-read'
import type { PressOutcome } from '../../core/remote/session-provider'
import { sessionSummaryOf } from '../../core/remote/summary'
import { pressRowId, type PrPress } from '../../core/view/pr-press'
import type { DegradedSource } from '../../core/view/scoped-view'
import { isSessionFile } from '../../core/view/session-files'
import { NO_HOLDS, type Holds } from '../../core/view/timing'
import type { SessionView } from '../../core/view/session-view'
import { addressOn, machineOf } from './machine'
import type { QueueIo } from './press-queue'
import { PressQueue } from './press-queue'
import { ReadGate, heldAfter, type Held, type Unreachable } from './reads'
import { readView } from './screen'
import type { Place } from './place'

type Read = Extract<ReadSession, { is: 'read' }>

export type HerdrTerminalRecord = {
  address: string
  parent?: string | null
  tabName?: string | null
  title?: string | null
  name?: string | null
  labels?: Record<string, string | undefined> | null
  program?: { key?: string; name: string; shell: boolean } | null
}

export type CachedSession = {
  sessionKey: SessionKey
  sessionId: string
  terminal: string
  machine: string | null
  appHome: string | null
  name: string
  role: SessionRole | null
  explicitParentKey: SessionKey | null
  nativeParentKey: SessionKey | null
  ended: boolean
  place: Place
  queue: PressQueue
  held: Held
  view: SessionView | null
  summary: SessionSummary
}

type PlaceFactory = (machine: string | null, labelledHome?: string | null) => Place

const MAX_CONCURRENT_READS = 4

function emptySummary(entry: {
  sessionKey: SessionKey
  sessionId: string
  machine: string | null
  name: string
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
    agent: 'Agent',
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
 * Platform-agnostic `Herdr` provider wrapping `Place` + `terminals()` with `REMOTE_SUM` reuse,
 * bounded remote concurrency, last-known offline state retention, and per-session `PressQueue` routing.
 */
export class HerdrProvider {
  private readonly sessions = new Map<SessionKey, CachedSession>()
  private readonly placesByMachine = new Map<string, Place>()
  private readonly queuesByKey = new Map<SessionKey, PressQueue>()
  private readonly reads = new ReadGate()
  private refreshing: Promise<boolean> | null = null
  private pendingRefresh: { isCheck: boolean } | null = null

  constructor(private readonly placeOn: PlaceFactory) {}

  private placeFor(machine: string | null, appHome: string | null): Place {
    const cacheKey = `${machine ?? ''}\0${appHome ?? ''}`
    let place = this.placesByMachine.get(cacheKey)
    if (!place) {
      place = this.placeOn(machine, appHome)
      this.placesByMachine.set(cacheKey, place)
    }
    return place
  }

  private queueFor(key: SessionKey, io: QueueIo): PressQueue {
    let queue = this.queuesByKey.get(key)
    if (!queue) {
      queue = new PressQueue(io)
      this.queuesByKey.set(key, queue)
    }
    return queue
  }

  /** Updates the known session map from Herdr's current `terminals()` snapshot without I/O. */
  syncTerminals(rawTerminals: readonly HerdrTerminalRecord[], now: number): SessionKey[] {
    const labeled = rawTerminals.filter(t => {
      const sid = t.labels?.[SESSION_LABEL]
      return sid !== undefined && isSessionFile(`${sid}.json`)
    })

    const keyByAddress = new Map<string, SessionKey>()
    const keysBySessionId = new Map<string, SessionKey[]>()
    const coordinatorByDomain = new Map<string, SessionKey>()
    const domainCoordinators = new Map<string, SessionKey[]>()
    const tabSessionCounts = new Map<string, number>()
    for (const t of labeled) {
      const tabId = t.labels?.['herdr.tab']
      if (tabId) tabSessionCounts.set(tabId, (tabSessionCounts.get(tabId) ?? 0) + 1)
      const sid = t.labels![SESSION_LABEL]!
      const machine = machineOf(t.address)
      const key = sessionKeyOf('herdr', machine ?? 'local', sid)
      keyByAddress.set(t.address, key)
      const list = keysBySessionId.get(sid)
      if (list) list.push(key)
      else keysBySessionId.set(sid, [key])
      const tRole = normalizeSessionRole(t.labels?.['inbox.role'] ?? t.labels?.['fleet.role'])
      const domain = t.labels?.['fleet.domain']
      if (t.program?.shell !== true && tRole === 'coordinator' && domain) {
        coordinatorByDomain.set(`${machine ?? 'local'}\0${domain}`, key)
        const byDomain = domainCoordinators.get(domain)
        if (byDomain) byDomain.push(key)
        else domainCoordinators.set(domain, [key])
      }
    }

    const resolveRef = (raw: string | null | undefined, defaultMachine: string | null): SessionKey | null => {
      if (!raw) return null
      if (raw.includes(':')) return raw
      if (!raw.includes('/')) {
        if (defaultMachine !== null) {
          const qualified = addressOn(defaultMachine, raw)
          if (keyByAddress.has(qualified)) return keyByAddress.get(qualified)!
        }
        if (keyByAddress.has(raw)) return keyByAddress.get(raw)!
      } else if (keyByAddress.has(raw)) {
        return keyByAddress.get(raw)!
      }
      const sameMachineSid = sessionKeyOf('herdr', defaultMachine ?? 'local', raw)
      const matches = keysBySessionId.get(raw) ?? []
      if (matches.includes(sameMachineSid)) return sameMachineSid
      return matches.length === 1 ? matches[0]! : null
    }

    const activeKeys = new Set<SessionKey>()
    const dirtyKeys: SessionKey[] = []

    for (const t of labeled) {
      const sessionId = t.labels![SESSION_LABEL]!
      const machine = machineOf(t.address)
      const rawHome = t.labels?.[HOME_LABEL]
      const appHome = rawHome?.startsWith('/') ? rawHome : null
      const sessionKey = sessionKeyOf('herdr', machine ?? 'local', sessionId)
      const tabId = t.labels?.['herdr.tab']
      const sharedTab = Boolean(tabId && (tabSessionCounts.get(tabId) ?? 0) > 1)
      const name = herdrSessionTitle({
        explicitTitle: t.labels?.['inbox.title'],
        tabName: t.tabName,
        where: t.labels?.['where'],
        title: t.title,
        name: t.name,
        programName: t.program?.name,
        sharedTab,
        fallback: sessionId,
      })
      const role = normalizeSessionRole(t.labels?.['inbox.role'] ?? t.labels?.['fleet.role'])
      const directParentKey = resolveRef(t.labels?.['inbox.parent'] ?? t.labels?.['fleet.parent'], machine)
      const nativeParentKey = resolveRef(t.parent, machine)
      const domain = t.labels?.['fleet.domain']
      const sameHostCoord = domain ? coordinatorByDomain.get(`${machine ?? 'local'}\0${domain}`) : undefined
      const uniqueDomainCoords = domain ? domainCoordinators.get(domain) : undefined
      const crossHostCoord = uniqueDomainCoords?.length === 1 ? uniqueDomainCoords[0] : undefined
      const domainParentKey =
        role !== 'coordinator' && directParentKey === null && nativeParentKey === null && domain
          ? (sameHostCoord ?? crossHostCoord ?? null)
          : null
      const explicitParentKey =
        directParentKey ?? (domainParentKey !== null && domainParentKey !== sessionKey ? domainParentKey : null)
      const ended = t.program?.shell === true
      const place = this.placeFor(machine, appHome)
      const queue = this.queueFor(sessionKey, place.io)
      const prev = this.sessions.get(sessionKey)
      activeKeys.add(sessionKey)

      if (prev) {
        const metaChanged =
          prev.name !== name ||
          prev.role !== role ||
          prev.explicitParentKey !== explicitParentKey ||
          prev.nativeParentKey !== nativeParentKey ||
          prev.ended !== ended ||
          prev.place !== place
        prev.terminal = t.address
        prev.machine = machine
        prev.appHome = appHome
        prev.name = name
        prev.role = role
        prev.explicitParentKey = explicitParentKey
        prev.nativeParentKey = nativeParentKey
        prev.ended = ended
        prev.place = place
        prev.queue = queue
        if (metaChanged) {
          if (prev.held.read?.is === 'read' && prev.view) {
            prev.summary = this.buildSummary(prev, prev.held.read, prev.view, ended, prev.held.unreachable, now)
          } else {
            prev.summary = {
              ...prev.summary,
              name,
              role: role ?? prev.summary.role,
              explicitParentKey,
              nativeParentKey,
              state: ended ? 'ended' : prev.held.unreachable ? 'unreachable' : prev.summary.state,
            }
          }
          if (!ended) dirtyKeys.push(sessionKey)
        }
      } else {
        this.sessions.set(sessionKey, {
          sessionKey,
          sessionId,
          terminal: t.address,
          machine,
          appHome,
          name,
          role,
          explicitParentKey,
          nativeParentKey,
          ended,
          place,
          queue,
          held: { read: null, unreachable: null },
          view: null,
          summary: emptySummary({
            sessionKey,
            sessionId,
            machine,
            name,
            role,
            explicitParentKey,
            nativeParentKey,
            ended,
            unreachable: null,
            now,
          }),
        })
        if (!ended) dirtyKeys.push(sessionKey)
      }
    }

    for (const [key] of this.sessions) {
      if (!activeKeys.has(key)) {
        this.sessions.delete(key)
        const q = this.queuesByKey.get(key)
        if (q && !q.holdsPresses()) this.queuesByKey.delete(key)
      }
    }
    return dirtyKeys
  }

  private buildSummary(
    entry: Omit<CachedSession, 'summary' | 'view'>,
    read: Read,
    view: SessionView,
    ended: boolean,
    unreachable: Unreachable | null,
    now: number,
  ): SessionSummary {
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
      state: ended ? 'ended' : unreachable ? 'unreachable' : undefined,
      writtenAt: read.envelope.writtenAt || now,
      session: read.session,
      view,
      openDialog: read.openDialog,
      canFocus: true,
      remoteActions: read.envelope.remoteActions ?? [],
      unreachableSince: unreachable?.since ?? null,
      unreachableWhy: unreachable?.why ?? null,
    })
  }

  /** Reads all cached sessions (with `REMOTE_SUM` unchanged skip when `isCheck` is true), bounded to 4 concurrent reads. */
  refresh(sleep: (ms: number) => Promise<unknown>, isCheck = true, _now = Date.now()): Promise<boolean> {
    if (this.refreshing) {
      this.pendingRefresh = { isCheck: (this.pendingRefresh?.isCheck ?? true) && isCheck }
      return this.refreshing.then(firstChanged => {
        if (!this.pendingRefresh) return firstChanged
        const next = this.pendingRefresh
        this.pendingRefresh = null
        return this.refresh(sleep, next.isCheck).then(secondChanged => firstChanged || secondChanged)
      })
    }
    const work = async (): Promise<boolean> => {
      const targets = [...this.sessions.values()].filter(s => s.summary.state !== 'ended')
      let changed = false
      let index = 0

      const worker = async () => {
        while (index < targets.length) {
          const entry = targets[index++]!
          if (!this.reads.ask(entry.sessionKey, isCheck)) continue
          try {
            const got = await entry.place.read(entry.sessionId, sleep, isCheck)
            if (this.sessions.get(entry.sessionKey) !== entry) continue
            const readNow = Date.now()
            const nextHeld = heldAfter(entry.held, got, entry.machine, readNow)
            if (nextHeld !== null) {
              entry.held = nextHeld
              if (nextHeld.read?.is === 'read') {
                entry.view = readView(nextHeld.read, readNow, NO_HOLDS, {}, entry.machine)
                if (nextHeld.unreachable === null) {
                  await entry.queue.settle(entry.view, nextHeld.read.lastPress, nextHeld.read.envelope.agent)
                }
                entry.summary = this.buildSummary(
                  entry,
                  nextHeld.read,
                  entry.view,
                  entry.ended,
                  nextHeld.unreachable,
                  readNow,
                )
              } else {
                entry.summary = emptySummary({
                  sessionKey: entry.sessionKey,
                  sessionId: entry.sessionId,
                  machine: entry.machine,
                  name: entry.name,
                  role: entry.role,
                  explicitParentKey: entry.explicitParentKey,
                  nativeParentKey: entry.nativeParentKey,
                  ended: entry.ended,
                  unreachable: nextHeld.unreachable,
                  now: readNow,
                })
              }
              changed = true
            }
          } finally {
            this.reads.release(entry.sessionKey)
          }
        }
      }

      const workers = Array.from({ length: Math.min(MAX_CONCURRENT_READS, Math.max(1, targets.length)) }, () =>
        worker(),
      )
      await Promise.all(workers)
      return changed
    }

    const promise = work().finally(() => {
      if (this.refreshing === promise) this.refreshing = null
    })
    this.refreshing = promise
    return promise
  }

  list(_now: number): { summaries: SessionSummary[]; degraded: DegradedSource[] } {
    const summaries: SessionSummary[] = []
    const degradedByHost = new Map<string, { since: number; why: string; keys: SessionKey[] }>()

    for (const entry of this.sessions.values()) {
      summaries.push(entry.summary)
      if (entry.held.unreachable) {
        const host = entry.machine ?? 'local'
        const prev = degradedByHost.get(host)
        if (!prev) {
          degradedByHost.set(host, {
            since: entry.held.unreachable.since,
            why: entry.held.unreachable.why,
            keys: [entry.sessionKey],
          })
        } else {
          prev.since = Math.min(prev.since, entry.held.unreachable.since)
          prev.keys.push(entry.sessionKey)
        }
      }
    }

    const degraded: DegradedSource[] = [...degradedByHost.entries()].map(([host, info]) => ({
      provider: 'herdr',
      host,
      why: info.why,
      since: info.since,
      affectedSessionKeys: info.keys,
    }))

    return { summaries, degraded }
  }

  entryOf(key: SessionKey): CachedSession | undefined {
    return this.sessions.get(key)
  }

  sessionKeyForTerminal(address: string | null): SessionKey | null {
    if (!address) return null
    for (const entry of this.sessions.values()) if (entry.terminal === address) return entry.sessionKey
    return null
  }

  /**
   * Dispatches a scoped press directly to the owning session's `Place` + `PressQueue`, clamping preconditions
   * to the 2-minute remote deadline and returning a tri-state `PressOutcome`.
   */
  async apply(
    key: SessionKey,
    press: RowPress | PrPress,
    o: {
      preconditions: readonly Precondition[]
      holds?: Holds
      label: string
      uiPressId: number
      now: number
    },
  ): Promise<PressOutcome> {
    const entry = this.sessions.get(key)
    if (!entry || entry.held.read?.is !== 'read') {
      return { is: 'not-taken', reason: 'Session is not currently readable.' }
    }
    const read = entry.held.read
    const view = entry.view ?? readView(read, o.now, NO_HOLDS, {}, entry.machine)
    const when = withRemoteExpiry(o.preconditions, o.now)
    const sent = entry.queue.send(
      {
        appHome: entry.place.appHome(),
        sessionId: entry.sessionId,
        terminal: read.envelope.terminal,
        view,
        holds: o.holds ?? NO_HOLDS,
        projectFolder: read.projectFolder,
        machine: entry.machine,
        when,
      },
      press,
      {
        effects: [],
        label: o.label,
        kind: press.action === 'answer' || press.action === 'done' || press.action === 'dismiss' ? 'mark' : 'handoff',
        reply: press.action === 'type' ? press.text : undefined,
        uiPressId: o.uiPressId,
      },
    )
    if (sent.is === 'refused')
      return { is: 'not-taken', reason: entry.queue.lines[pressRowId(press)]?.text ?? 'Refused.' }

    await sent.finish(
      async (_effects, pending) => pending,
      () => undefined,
    )
    const match = entry.queue.takeEndedFor(o.uiPressId)
    if (match?.outcome.error) return { is: 'not-taken', reason: match.outcome.error }
    const out = entry.queue.outs.find(x => x.uiPressId === o.uiPressId)
    if (out?.isUnsure) {
      return {
        is: 'unknown',
        pressId: out.pressId,
        reason: 'Remote host did not confirm write.',
      }
    }
    if (out?.isWritten) return { is: 'taken', pressId: out.pressId }
    return {
      is: 'unknown',
      pressId: out?.pressId ?? String(o.uiPressId),
      reason: 'Press state could not be confirmed.',
    }
  }
}

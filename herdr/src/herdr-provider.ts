import { withRemoteExpiry, type Precondition } from '../../core/domain/preconditions'
import type { RowPress } from '../../core/domain/presses'
import {
  herdrSessionTitle,
  sessionKeyOf,
  type SessionKey,
  type SessionRole,
  type SessionSummary,
} from '../../core/domain/session-tree'
import { agentNameOfApp } from '../../core/domain/client-features'
import { agentsPerTab, HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import {
  addressesOf,
  domainCoordinatorFinder,
  isAgentRunning,
  reportedApp,
  parentClaims,
  sessionParent,
  type AgentTerminal,
} from '../../core/remote/session-parent'
import type { PressOutcome } from '../../core/remote/session-provider'
import { pressRowId, type PrPress } from '../../core/view/pr-press'
import type { DegradedSource } from '../../core/view/degraded'
import { isSessionFile } from '../../core/view/session-files'
import { NO_HOLDS, type Holds } from '../../core/view/timing'
import type { SessionView } from '../../core/view/session-view'
import type { ShownPress } from '../../core/view/shown-press'
import { isUnread, keepRead, type ReadHooks } from './entry-reads'
import { appHomeOf, hostOf, machineOf } from './machine'
import type { NoTarget, PressTarget, QueueIo, SendOptions, Sent } from './press-queue'
import { PressQueue, readTarget } from './press-queue'
import { READ_LEASE_MS, ReadGate, endsWithin, type Held, type ReadContext, type ReadLease } from './reads'
import { emptySummary, summarize, type Read } from './provider-summary'
import { unreadableOf } from '../../core/remote/unreadable'
import type { Place, ReadClock } from './place'

export type HerdrTerminalRecord = {
  address: string
  parent?: string | null
  tabName?: string | null
  title?: string | null
  name?: string | null
  labels?: Record<string, string | undefined> | null
  program?: { key?: string; name: string; shell: boolean; agent?: boolean } | null
} & AgentTerminal

export type CachedSession = {
  sessionKey: SessionKey
  sessionId: string
  terminal: string
  machine: string | null
  appHome: string | null
  name: string
  /** The agent the session's terminal reports. Its summary names this agent until a read of its file names one. */
  agent: string
  role: SessionRole | null
  explicitParentKey: SessionKey | null
  nativeParentKey: SessionKey | null
  ended: boolean
  place: Place
  queue: PressQueue
  held: Held
  /** The last read of the session's file that the provider could use, which `view` and `summary` show. */
  readable: Read | null
  view: SessionView | null
  /** When the clock next changes `view`, or null when it has none to change. */
  viewEndsAt: number | null
  /** The view of `readable` with the presses its queue draws applied, which `summary` shows. */
  shown: { read: Read; presses: readonly ShownPress[]; view: SessionView } | null
  summary: SessionSummary
}

type PlaceFactory = (machine: string | null, labelledHome?: string | null) => Place

const MAX_CONCURRENT_READS = 4

/** What a press asks of its session's host besides the press: the rows held in place, and what the host checks first. */
type PressTerms = Pick<PressTarget, 'holds' | 'when'>

/**
 * One terminal for each session the `labeled` terminals name, whatever order Herdr lists them in. The one the pane
 * follows wins, so its page reads and presses that terminal's own app home. Then one where an agent runs wins over one
 * whose agent has not reported yet, and both over one back at its shell, which kept the session's label.
 */
function oneTerminalPerSession(
  labeled: readonly HerdrTerminalRecord[],
  followed: string | null,
): HerdrTerminalRecord[] {
  const rankOf = (t: HerdrTerminalRecord): number => {
    if (t.program?.shell === true) return 0
    if (t.address === followed) return 3
    return isAgentRunning(t) ? 2 : 1
  }
  const byKey = new Map<SessionKey, HerdrTerminalRecord>()
  for (const t of labeled) {
    const key = sessionKeyOf('herdr', hostOf(machineOf(t.address)), t.labels?.[SESSION_LABEL] ?? '')
    const kept = byKey.get(key)
    if (!kept || rankOf(t) > rankOf(kept)) byKey.set(key, t)
  }
  return [...byKey.values()]
}

/**
 * Where a press on `entry` goes, or why it can't be sent. It reads the session as its host published it, without
 * the rows a page holds in place or the presses it draws applied, since its host applies it to that.
 */
function targetOf(entry: CachedSession | undefined, terms: PressTerms): PressTarget | NoTarget {
  if (entry === undefined) return { refusal: 'this session is no longer open.' }
  if (entry.ended) return { refusal: 'this session ended.' }
  const { place, sessionId, machine, view } = entry
  const { read } = entry.held
  if (read?.is !== 'read' || view === null) return { refusal: "this session can't be read now." }

  return { appHome: place.appHome(), sessionId, machine, view, ...readTarget(read), ...terms }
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
  private refreshing: { done: Promise<boolean>; since: number } | null = null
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

  /** Updates the known session map from Herdr's `terminals()` snapshot without I/O. The pane follows `followed`. */
  syncTerminals(
    rawTerminals: readonly HerdrTerminalRecord[],
    now: number,
    followed: string | null = null,
  ): SessionKey[] {
    const labeled = oneTerminalPerSession(
      rawTerminals.filter(t => {
        const sid = t.labels?.[SESSION_LABEL]
        return sid !== undefined && isSessionFile(`${sid}.json`)
      }),
      followed,
    )

    const keyByAddress = new Map<string, SessionKey>()
    const keysBySessionId = new Map<string, SessionKey[]>()
    const coordinators: { key: SessionKey; machine: string; domain: string }[] = []
    const tabSessionCounts = agentsPerTab(rawTerminals, t => t.program?.agent === true)
    for (const t of labeled.filter(isAgentRunning)) {
      const sid = t.labels![SESSION_LABEL]!
      const machine = machineOf(t.address)
      const key = sessionKeyOf('herdr', hostOf(machine), sid)
      keyByAddress.set(t.address, key)
      const list = keysBySessionId.get(sid)
      if (list) list.push(key)
      else keysBySessionId.set(sid, [key])
      const { role, domain } = parentClaims(t)
      if (role === 'coordinator' && domain !== null) coordinators.push({ key, machine: hostOf(machine), domain })
    }
    const domainCoordinator = domainCoordinatorFinder(coordinators)
    const knownKeys = new Set(keyByAddress.values())

    const resolveRef = (
      raw: string | null | undefined,
      defaultMachine: string | null,
      from: 'label' | 'herdr',
      herdrParent: string | null,
    ): SessionKey | null => {
      if (!raw) return null
      if (raw.includes(':')) return knownKeys.has(raw) ? raw : null
      const byAddress = (from === 'label' ? addressesOf(raw, defaultMachine, herdrParent) : [raw])
        .map(a => keyByAddress.get(a))
        .find(key => key !== undefined)
      if (byAddress) return byAddress
      const sameMachineSid = sessionKeyOf('herdr', hostOf(defaultMachine), raw)
      const matches = keysBySessionId.get(raw) ?? []
      if (matches.includes(sameMachineSid)) return sameMachineSid
      return matches.length === 1 ? matches[0]! : null
    }

    const activeKeys = new Set<SessionKey>()
    const dirtyKeys: SessionKey[] = []

    for (const t of labeled) {
      const sessionId = t.labels![SESSION_LABEL]!
      const machine = machineOf(t.address)
      const appHome = appHomeOf(t.labels?.[HOME_LABEL])
      const sessionKey = sessionKeyOf('herdr', hostOf(machine), sessionId)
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
      const claims = parentClaims(t)
      const role = claims.role
      const parent = sessionParent(
        claims,
        (ref, from) => resolveRef(ref, machine, from, claims.herdr),
        domain => domainCoordinator(domain, hostOf(machine)),
        sessionKey,
      )
      const explicitParentKey = parent !== null && parent.from !== 'herdr' ? parent.key : null
      const nativeParentKey = resolveRef(claims.herdr, machine, 'herdr', null)
      const ended = t.program?.shell === true
      const agent = agentNameOfApp(reportedApp(t)) ?? 'Agent'
      const place = this.placeFor(machine, appHome)
      const queue = this.queueFor(sessionKey, place.io)
      const prev = this.sessions.get(sessionKey)
      activeKeys.add(sessionKey)

      if (prev) {
        const metaChanged =
          prev.name !== name ||
          prev.agent !== agent ||
          prev.role !== role ||
          prev.explicitParentKey !== explicitParentKey ||
          prev.nativeParentKey !== nativeParentKey ||
          prev.ended !== ended ||
          prev.place !== place
        const isAnotherHome = prev.appHome !== null && appHome !== null && prev.appHome !== appHome
        if (isAnotherHome) prev.held = { read: null, unreachable: null }
        prev.terminal = t.address
        prev.machine = machine
        prev.appHome = appHome
        prev.name = name
        prev.agent = agent
        prev.role = role
        prev.explicitParentKey = explicitParentKey
        prev.nativeParentKey = nativeParentKey
        prev.ended = ended
        prev.place = place
        prev.queue = queue
        if (metaChanged) {
          summarize(prev, now)
          if (!ended) dirtyKeys.push(sessionKey)
        }
      } else {
        const facts = { sessionKey, sessionId, machine, name, agent, role, explicitParentKey, nativeParentKey, ended }
        const unread = { ...facts, readable: null, view: null, viewEndsAt: null, shown: null }
        this.sessions.set(sessionKey, {
          ...unread,
          terminal: t.address,
          appHome,
          place,
          queue,
          held: { read: null, unreachable: null },
          summary: emptySummary({ ...facts, unreachable: null, now }),
        })
        if (!ended) dirtyKeys.push(sessionKey)
      }
    }

    for (const [key] of this.sessions) if (!activeKeys.has(key)) this.sessions.delete(key)
    for (const [key, q] of this.queuesByKey)
      if (!this.sessions.has(key) && !q.holdsPresses()) this.queuesByKey.delete(key)
    return dirtyKeys
  }

  /**
   * Reads all cached sessions, bounded to 4 concurrent reads. With `isCheck`, a session whose file it holds and
   * that has not changed is left as it is; a session it holds no file of, as one that left the terminal list and came
   * back, is read in full.
   * A refresh asked for while one runs waits for it, until that one has run for `READ_LEASE_MS`, as one Herdr stopped
   * has. A new refresh then starts. A session whose file is being read already is left to that read. Gives whether a
   * read changed what the scope draws.
   */
  refresh(clock: ReadClock, isCheck = true, _now = Date.now(), hooks: ReadHooks = {}): Promise<boolean> {
    const running = this.refreshing
    const leaseLeft = running === null ? 0 : running.since + READ_LEASE_MS - Date.now()
    if (running !== null && leaseLeft > 0) {
      this.pendingRefresh = { isCheck: (this.pendingRefresh?.isCheck ?? true) && isCheck }
      return endsWithin(running.done, leaseLeft, clock.timer).then(hasEnded => {
        if (!hasEnded) return this.refresh(clock, isCheck, Date.now(), hooks)
        return running.done.then(firstChanged => {
          if (!this.pendingRefresh) return firstChanged
          const next = this.pendingRefresh
          this.pendingRefresh = null
          return this.refresh(clock, next.isCheck, Date.now(), hooks).then(
            secondChanged => firstChanged || secondChanged,
          )
        })
      })
    }
    if (running !== null) this.pendingRefresh = null
    const work = async (): Promise<boolean> => {
      const targets = [...this.sessions.values()].filter(s => s.summary.state !== 'ended')
      let hasChanged = false
      let index = 0
      const noted: ReadHooks = {
        ...hooks,
        changed: () => {
          hasChanged = true
          hooks.changed?.()
        },
      }

      const worker = async () => {
        while (index < targets.length) {
          const { sessionKey } = targets[index++]!
          await this.reads.runHere(sessionKey, isCheck, (check, lease) => this.readUnder(lease, check, clock, noted))
        }
      }

      const workers = Array.from({ length: Math.min(MAX_CONCURRENT_READS, Math.max(1, targets.length)) }, () =>
        worker(),
      )
      await Promise.all(workers)
      return hasChanged
    }

    const done = work().finally(() => {
      if (this.refreshing?.done === done) this.refreshing = null
    })
    this.refreshing = { done, since: Date.now() }
    return done
  }

  /** Reads session `key` in a task of its own. With `isCheck`, an unchanged file changes nothing. */
  read<C extends ReadClock>(
    key: SessionKey,
    isCheck: boolean,
    cx: ReadContext<C>,
    hooksOf: (cx: C) => ReadHooks,
  ): void {
    this.reads.run(key, isCheck, cx, (runCx, check, lease) => this.readUnder(lease, check, runCx, hooksOf(runCx)))
  }

  /** Drops what it read when the session left the list or moved meanwhile, or a newer read overtook it. */
  private async readUnder(lease: ReadLease, isCheck: boolean, clock: ReadClock, hooks: ReadHooks): Promise<void> {
    const entry = this.sessions.get(lease.key)
    if (entry === undefined) return
    const { place } = entry
    const got = await place.read(entry.sessionId, clock, isCheck ? entry.held.read : null)
    const isNewest = () => this.sessions.get(lease.key) === entry && entry.place === place && this.reads.holds(lease)
    if (isNewest()) await keepRead(entry, got, clock, hooks, isNewest)
  }

  /**
   * `unread`: the sessions no read has reached yet. One on a machine found unreachable is in `degraded` instead, and so
   * is a live one whose file this build cannot read.
   */
  list(_now: number): { summaries: SessionSummary[]; degraded: DegradedSource[]; unread: SessionKey[] } {
    const summaries: SessionSummary[] = []
    const unread: SessionKey[] = []
    const degradedBySource = new Map<string, DegradedSource>()
    const addDegraded = (d: Omit<DegradedSource, 'provider' | 'affectedSessionKeys'>, key: SessionKey) => {
      const id = `${d.host}\0${d.cause}`
      const prev = degradedBySource.get(id)
      if (!prev) degradedBySource.set(id, { provider: 'herdr', ...d, affectedSessionKeys: [key] })
      else {
        prev.since = Math.min(prev.since, d.since)
        prev.affectedSessionKeys.push(key)
      }
    }

    for (const entry of this.sessions.values()) {
      summaries.push(entry.summary)
      if (isUnread(entry)) unread.push(entry.sessionKey)
      const host = entry.machine ?? 'local'
      const { unreachable } = entry.held
      const unreadable = unreadableOf(entry.held.read)
      if (unreachable)
        addDegraded({ host, cause: 'unreachable', why: unreachable.why, since: unreachable.since }, entry.sessionKey)
      else if (unreadable !== null && !entry.ended) addDegraded({ host, ...unreadable, since: 0 }, entry.sessionKey)
    }

    return { summaries, degraded: [...degradedBySource.values()], unread }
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
   * Sends `press` to the session of `entry` and no other, through its own queue and place. Refused when that session
   * ended, left the list or can't be read now. The summary draws the press from when it is sent and once it is written.
   */
  send(entry: CachedSession, press: RowPress | PrPress, terms: PressTerms, options: SendOptions): Sent {
    const listed = this.sessions.get(entry.sessionKey)
    const { queue } = listed ?? entry
    const sent = queue.send(targetOf(listed, terms), press, options)
    if (sent.is === 'refused' || listed === undefined) return sent
    summarize(listed, Date.now())

    return {
      is: 'sent',
      finish: async (runHere, ran) => {
        await sent.finish(runHere, ran)
        summarize(listed, Date.now())
      },
      drop: why => {
        sent.drop(why)
        summarize(listed, Date.now())
      },
    }
  }

  /**
   * Sends a press from the Group or All page, whose host drops it after the 2-minute remote deadline, and gives whether
   * it was taken, was not, or can't be told.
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
      /** Called once the press is out, so the scope draws it at once. */
      onSent?: () => void
      /** Whether the caller takes how the press ends from the queue, as a sent reply's tracker does. */
      keepsOutcome?: boolean
    },
  ): Promise<PressOutcome> {
    const entry = this.sessions.get(key)
    if (!entry) return { is: 'not-taken', reason: 'Not sent: this session is no longer open.' }
    const { queue } = entry
    const { uiPressId } = o
    const isMark = press.action === 'answer' || press.action === 'done' || press.action === 'dismiss'
    const terms = { holds: o.holds ?? NO_HOLDS, when: withRemoteExpiry(o.preconditions, o.now) }
    const sent = this.send(entry, press, terms, {
      effects: [],
      label: o.label,
      kind: isMark ? 'mark' : 'handoff',
      reply: press.action === 'type' ? press.text : undefined,
      sender: 'scoped',
      uiPressId,
    })
    if (sent.is === 'refused') {
      queue.takeRefusalFor('scoped', uiPressId)
      return { is: 'not-taken', reason: queue.lines[pressRowId(press)]?.text ?? 'Refused.' }
    }
    o.onSent?.()

    await sent.finish(
      async (_effects, pending) => pending,
      () => undefined,
    )
    const refusal = queue.takeRefusalFor('scoped', uiPressId)
    if (refusal !== null) return { is: 'not-taken', reason: refusal }
    if (!o.keepsOutcome) queue.forget('scoped', uiPressId)
    const out = queue.outOf('scoped', uiPressId)
    if (out === undefined) return { is: 'taken', pressId: String(uiPressId) }
    const { pressId } = out
    if (out.isUnsure) return { is: 'unknown', pressId, reason: 'Remote host did not confirm write.' }
    if (out.isWritten) return { is: 'taken', pressId }
    return { is: 'unknown', pressId, reason: 'Press state could not be confirmed.' }
  }
}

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
import { readWakeAt } from '../../core/view/ui-controller-clock'
import { freshUi } from '../../core/view/ui-controller-types'
import { HERDR_LOOK } from './controller'
import { isHeldNotTakingPresses } from './draw-press-reading'
import { appHomeOf, machineOf } from './machine'
import type { QueueIo } from './press-queue'
import { PressQueue, readTarget } from './press-queue'
import { READ_LEASE_MS, ReadGate, endsWithin, heldAfter, type Held } from './reads'
import { readView } from './screen'
import { emptySummary, heldSummary, type Read } from './provider-summary'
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
  summary: SessionSummary
}

type PlaceFactory = (machine: string | null, labelledHome?: string | null) => Place

const MAX_CONCURRENT_READS = 4

/**
 * One terminal for each session the `labeled` terminals name. One where an agent runs wins over one that kept the
 * session's label after it left, as one back at its shell, whatever order Herdr lists them in.
 */
function oneTerminalPerSession(labeled: readonly HerdrTerminalRecord[]): HerdrTerminalRecord[] {
  const byKey = new Map<SessionKey, HerdrTerminalRecord>()
  for (const t of labeled) {
    const key = sessionKeyOf('herdr', machineOf(t.address) ?? 'local', t.labels?.[SESSION_LABEL] ?? '')
    const kept = byKey.get(key)
    if (!kept || (!isAgentRunning(kept) && isAgentRunning(t))) byKey.set(key, t)
  }
  return [...byKey.values()]
}

/**
 * What the scope draws from a session: its summary, whether a read has reached it, why its file cannot be used, whether
 * its host reads presses, and the lines and pending presses of its press queue. It leaves out `writtenAt`, which a
 * summary with no file behind it takes from each read's clock.
 */
function drawnStateOf(entry: CachedSession): string {
  const { lines, outs } = entry.queue
  const pending = outs.map(o => [o.rowId, o.shown, o.pending])
  const facts = [isUnread(entry), unreadableOf(entry.held.read), isHeldNotTakingPresses(entry)]
  return JSON.stringify([{ ...entry.summary, writtenAt: 0 }, facts, lines, pending])
}

/** No read has reached the session yet. One on a machine found unreachable has had its answer. */
function isUnread(entry: CachedSession): boolean {
  return entry.held.read === null && entry.readable === null && entry.held.unreachable === null
}

/** Builds the view of `read` as its host published it, which the clock can still change. */
function buildView(entry: CachedSession, read: Read, now: number): void {
  entry.view = readView(read, now, NO_HOLDS, {}, entry.machine)
  entry.viewEndsAt = readWakeAt(freshUi(HERDR_LOOK), entry.view, now)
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

  /** Updates the known session map from Herdr's current `terminals()` snapshot without I/O. */
  syncTerminals(rawTerminals: readonly HerdrTerminalRecord[], now: number): SessionKey[] {
    const labeled = oneTerminalPerSession(
      rawTerminals.filter(t => {
        const sid = t.labels?.[SESSION_LABEL]
        return sid !== undefined && isSessionFile(`${sid}.json`)
      }),
    )

    const keyByAddress = new Map<string, SessionKey>()
    const keysBySessionId = new Map<string, SessionKey[]>()
    const coordinators: { key: SessionKey; machine: string; domain: string }[] = []
    const tabSessionCounts = agentsPerTab(rawTerminals, t => t.program?.agent === true)
    for (const t of labeled.filter(isAgentRunning)) {
      const sid = t.labels![SESSION_LABEL]!
      const machine = machineOf(t.address)
      const key = sessionKeyOf('herdr', machine ?? 'local', sid)
      keyByAddress.set(t.address, key)
      const list = keysBySessionId.get(sid)
      if (list) list.push(key)
      else keysBySessionId.set(sid, [key])
      const { role, domain } = parentClaims(t)
      if (role === 'coordinator' && domain !== null) coordinators.push({ key, machine: machine ?? 'local', domain })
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
      const appHome = appHomeOf(t.labels?.[HOME_LABEL])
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
      const claims = parentClaims(t)
      const role = claims.role
      const parent = sessionParent(
        claims,
        (ref, from) => resolveRef(ref, machine, from, claims.herdr),
        domain => domainCoordinator(domain, machine ?? 'local'),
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
          prev.summary = heldSummary(prev, now)
          if (!ended) dirtyKeys.push(sessionKey)
        }
      } else {
        const facts = { sessionKey, sessionId, machine, name, agent, role, explicitParentKey, nativeParentKey, ended }
        const unread = { ...facts, readable: null, view: null, viewEndsAt: null }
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
   * has. A new refresh then starts. Gives whether a read changed what the scope draws, and calls `onChange` after each
   * session's read that did.
   */
  refresh(clock: ReadClock, isCheck = true, _now = Date.now(), onChange?: () => void): Promise<boolean> {
    const running = this.refreshing
    const leaseLeft = running === null ? 0 : running.since + READ_LEASE_MS - Date.now()
    if (running !== null && leaseLeft > 0) {
      this.pendingRefresh = { isCheck: (this.pendingRefresh?.isCheck ?? true) && isCheck }
      return endsWithin(running.done, leaseLeft, clock.timer).then(hasEnded => {
        if (!hasEnded) return this.refresh(clock, isCheck, Date.now(), onChange)
        return running.done.then(firstChanged => {
          if (!this.pendingRefresh) return firstChanged
          const next = this.pendingRefresh
          this.pendingRefresh = null
          return this.refresh(clock, next.isCheck, Date.now(), onChange).then(
            secondChanged => firstChanged || secondChanged,
          )
        })
      })
    }
    if (running !== null) this.pendingRefresh = null
    const work = async (): Promise<boolean> => {
      const targets = [...this.sessions.values()].filter(s => s.summary.state !== 'ended')
      let changed = false
      let index = 0

      const worker = async () => {
        while (index < targets.length) {
          const entry = targets[index++]!
          const lease = this.reads.ask(entry.sessionKey, isCheck, Date.now())
          if (lease === null) continue
          const drawnBefore = drawnStateOf(entry)
          try {
            const got = await entry.place.read(entry.sessionId, clock, isCheck ? entry.held.read : null)
            if (this.sessions.get(entry.sessionKey) !== entry || !this.reads.holds(lease)) continue
            const readNow = Date.now()
            const nextHeld = heldAfter(entry.held, got, entry.machine, readNow)
            if (nextHeld !== null) {
              entry.held = nextHeld
              if (nextHeld.read?.is === 'missing') {
                entry.readable = null
                entry.view = null
                entry.viewEndsAt = null
              }
              if (nextHeld.read?.is === 'read') {
                entry.readable = nextHeld.read
                buildView(entry, nextHeld.read, readNow)
              }
            }
            const isViewOver = nextHeld === null && entry.viewEndsAt !== null && entry.viewEndsAt <= readNow
            if (isViewOver && entry.readable !== null) buildView(entry, entry.readable, readNow)
            const read = entry.held.read
            const view = entry.view
            const canSettle = read?.is === 'read' && view !== null && entry.held.unreachable === null
            const isSettling = canSettle && (nextHeld !== null || entry.queue.isAwaiting())
            if (isSettling) {
              await entry.queue.settle(view, read.lastPress, read.envelope.agent, clock.timer)
              if (!this.reads.holds(lease)) continue
            }
            if (nextHeld !== null || isViewOver || isSettling) entry.summary = heldSummary(entry, readNow)
            if (drawnStateOf(entry) !== drawnBefore) {
              changed = true
              onChange?.()
            }
          } finally {
            this.reads.release(lease)
          }
        }
      }

      const workers = Array.from({ length: Math.min(MAX_CONCURRENT_READS, Math.max(1, targets.length)) }, () =>
        worker(),
      )
      await Promise.all(workers)
      return changed
    }

    const done = work().finally(() => {
      if (this.refreshing?.done === done) this.refreshing = null
    })
    this.refreshing = { done, since: Date.now() }
    return done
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
      /** Called once the press is out, so the scope draws it at once. */
      onSent?: () => void
      /** Whether the caller takes how the press ends from the queue, as a sent reply's tracker does. */
      keepsOutcome?: boolean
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
        ...readTarget(read),
        view,
        holds: o.holds ?? NO_HOLDS,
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
    if (sent.is === 'refused') {
      entry.queue.takeRefusalFor(o.uiPressId)
      return { is: 'not-taken', reason: entry.queue.lines[pressRowId(press)]?.text ?? 'Refused.' }
    }
    entry.summary = heldSummary(entry, o.now)
    o.onSent?.()

    await sent.finish(
      async (_effects, pending) => pending,
      () => undefined,
    )
    const refusal = entry.queue.takeRefusalFor(o.uiPressId)
    if (refusal !== null) return { is: 'not-taken', reason: refusal }
    if (!o.keepsOutcome) entry.queue.forget(o.uiPressId)
    const out = entry.queue.outs.find(x => x.uiPressId === o.uiPressId)
    if (out?.isUnsure) {
      return {
        is: 'unknown',
        pressId: out.pressId,
        reason: 'Remote host did not confirm write.',
      }
    }
    if (out?.isWritten) return { is: 'taken', pressId: out.pressId }
    if (out === undefined) return { is: 'taken', pressId: String(o.uiPressId) }
    return {
      is: 'unknown',
      pressId: out?.pressId ?? String(o.uiPressId),
      reason: 'Press state could not be confirmed.',
    }
  }
}

import { withRemoteExpiry, type Precondition } from '../../core/domain/preconditions'
import type { RowPress } from '../../core/domain/presses'
import {
  herdrSessionTitle,
  sessionKeyOf,
  untitledSessionName,
  type SessionKey,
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
import type { LiveTerminal } from '../../core/view/scoped-view'
import { CachedSession } from './cached-session'
import { hearStored, isUnread, readTyped, type ReadHooks } from './entry-reads'
import { appHomeOf, hostOf, machineOf } from './machine'
import { liveTerminalOf } from './terminal-records'
import type { SendOptions, Sent } from './press-queue'
import { readTarget, type NoTarget, type PressTarget } from './press-target'
import { partOf } from './sent-words'
import { READ_LEASE_MS, ReadGate, endsWithin, type ReadContext, type ReadLease } from './reads'
import { SessionHomes, type HomeKey, type PlaceFactory } from './session-homes'
import { summarize } from './provider-summary'
import { fileKeyOf, SessionStore } from './session-store'
import { unreadableOf } from '../../core/remote/unreadable'
import type { ReadClock } from './place'

export type HerdrTerminalRecord = {
  address: string
  parent?: string | null
  tabName?: string | null
  title?: string | null
  name?: string | null
  cwd?: string | null
  labels?: Record<string, string | undefined> | null
  program?: { key?: string; name: string; shell: boolean; agent?: boolean } | null
  statusSince?: number | null
} & AgentTerminal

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
  private terminals: readonly LiveTerminal[] = []
  private readonly homes: SessionHomes
  private readonly reads = new ReadGate()
  private refreshing: { done: Promise<boolean>; since: number } | null = null
  private pendingRefresh: { isCheck: boolean } | null = null

  /**
   * `hasPage` is whether the pane keeps a page for the session under that app home. `store` holds what every pane's
   * reads gave.
   */
  constructor(
    placeOn: PlaceFactory,
    hasPage: (homeKey: HomeKey) => boolean = () => false,
    readonly store = new SessionStore(),
  ) {
    this.homes = new SessionHomes(placeOn, hasPage)
  }

  get every(): CachedSession[] {
    return [...this.sessions.values()]
  }

  /** The sessions a refresh reads. */
  get live(): CachedSession[] {
    return this.every.filter(s => s.summary.state !== 'ended')
  }

  /** Updates the known session map from Herdr's `terminals()` snapshot without I/O. The pane follows `followed`. */
  syncTerminals(
    rawTerminals: readonly HerdrTerminalRecord[],
    now: number,
    followed: string | null = null,
  ): SessionKey[] {
    this.terminals = rawTerminals.map(liveTerminalOf)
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
      const agent = agentNameOfApp(reportedApp(t)) ?? this.sessions.get(sessionKey)?.agent ?? 'Agent'
      const name = herdrSessionTitle({
        explicitTitle: t.labels?.['inbox.title'],
        tabName: t.tabName,
        where: t.labels?.['where'],
        title: t.title,
        name: t.name,
        programName: t.program?.name,
        sharedTab,
        fallback: untitledSessionName(t.cwd, agent),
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
      const { homeKey, labelledHome, place, queue } = this.homes.of(sessionKey, machine, appHome)
      const fileKey = fileKeyOf(machine, labelledHome, sessionId)
      const listed = this.sessions.get(sessionKey)
      const prev = listed?.homeKey === homeKey ? listed : undefined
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
        prev.name = name
        prev.agent = agent
        prev.role = role
        prev.explicitParentKey = explicitParentKey
        prev.nativeParentKey = nativeParentKey
        prev.ended = ended
        if (prev.place !== place) {
          prev.stored = this.store.at(fileKey, machine, prev.stored)
          prev.heard = { ...prev.heard, heldChanges: 0 }
        }
        prev.place = place
        prev.queue = queue
        if (metaChanged) {
          summarize(prev, now)
          if (!ended) dirtyKeys.push(sessionKey)
        }
      } else {
        const facts = { sessionKey, sessionId, machine, name, agent, role, explicitParentKey, nativeParentKey, ended }
        const listedHere = { ...facts, terminal: t.address, homeKey, place, queue }
        this.sessions.set(sessionKey, new CachedSession(listedHere, this.store.at(fileKey, machine), now))
        if (!ended) dirtyKeys.push(sessionKey)
      }
    }

    for (const [key] of this.sessions) if (!activeKeys.has(key)) this.sessions.delete(key)
    this.homes.dropClosed(new Set([...this.sessions.values()].map(s => s.homeKey)))
    return dirtyKeys
  }

  /** Overlapping refreshes share a read until its lease ends. A superseded worker starts no more reads. */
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
      const targets = this.live
      let hasChanged = false
      let index = 0
      const noted: ReadHooks = {
        ...hooks,
        changed: () => {
          hasChanged = true
          hooks.changed?.()
        },
      }

      const failed: { error?: unknown } = {}
      const worker = async () => {
        while (index < targets.length) {
          const entry = targets[index++]
          if (!entry) break
          try {
            await this.reads.runHere(entry.sessionKey, isCheck, (check, lease) =>
              this.readUnder(lease, check, clock, noted),
            )
          } catch (error) {
            failed.error ??= error
          }
          if (this.refreshing?.done !== done) break
        }
      }

      const workers = Array.from({ length: Math.min(MAX_CONCURRENT_READS, Math.max(1, targets.length)) }, () =>
        worker(),
      )
      await Promise.all(workers)
      if ('error' in failed) throw failed.error
      return hasChanged
    }

    const done: Promise<boolean> = work().finally(() => {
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
    const begunAt = Date.now()
    if (entry !== undefined)
      await this.readEntry(entry, lease, isCheck, clock, hooks).finally(() => hooks.ended?.(lease.key, begunAt))
  }

  private async readEntry(
    entry: CachedSession,
    lease: ReadLease,
    isCheck: boolean,
    clock: ReadClock,
    hooks: ReadHooks,
  ): Promise<void> {
    const { place, stored } = entry
    const number = stored.startRead()
    const held = () => (isCheck ? stored.held.read : null)
    const got = await place.read(entry.sessionId, clock, held, stored.tries)
    await readTyped(this.store, entry)
    const isNewest = () => this.sessions.get(lease.key) === entry && entry.place === place && this.reads.holds(lease)
    if (!isNewest()) return
    await stored.endRead(number, got, clock, held, isNewest)
    if (isNewest()) await hearStored(entry, clock, hooks, isNewest)
  }

  /**
   * `unread`: the sessions no read has reached yet. One on a machine found unreachable is in `degraded` instead, and so
   * is a live one whose file this build cannot read.
   */
  list(_now: number): {
    summaries: SessionSummary[]
    degraded: DegradedSource[]
    unread: SessionKey[]
    terminals: readonly LiveTerminal[]
  } {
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

    return { summaries, degraded: [...degradedBySource.values()], unread, terminals: this.terminals }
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
   * ended, left the list, is listed under another app home or can't be read now. `summarizePressed` puts the press in
   * the summary later, so nothing here keeps the caller from starting the press's task.
   */
  send(entry: CachedSession, press: RowPress | PrPress, terms: PressTerms, options: SendOptions): Sent {
    const found = this.sessions.get(entry.sessionKey)
    const listed = found?.homeKey === entry.homeKey ? found : undefined

    return (listed ?? entry).queue.send(targetOf(listed, terms), press, options)
  }

  /**
   * Builds the summary of one session whose presses drawn applied changed since its last. Gives whether there was one.
   * After Herdr cuts one off, the next read that is due builds it.
   */
  summarizePressed(): boolean {
    const entry = [...this.sessions.values()].find(e => e.isPressedSince && !e.tries.isCut)
    if (entry === undefined) return false
    entry.tries.cutOff(entry.stored.revision, Date.now())
    summarize(entry, Date.now())
    entry.tries.finished()

    return true
  }

  /**
   * Sends a press on a row of All or of a coordinator's page, whose host drops it after the 2-minute remote deadline, and gives whether
   * it was taken, was not, or can't be told.
   */
  async apply(
    key: SessionKey,
    press: RowPress | PrPress,
    o: {
      homeKey: HomeKey | undefined
      preconditions: readonly Precondition[]
      holds?: Holds
      label: string
      uiPressId: number
      now: number
      /** Called once the press is out, so the scope draws it at once. The press file waits for what it gives. */
      onSent?: () => unknown
      /** Called as soon as the queue took the press or refused it, or the session is no longer open. */
      onTaken?: () => void
      /** Whether the caller takes how the press ends from the queue, as a sent reply's tracker does. */
      keepsOutcome?: boolean
    },
  ): Promise<PressOutcome> {
    const entry = this.sessions.get(key)
    if (!entry || entry.homeKey !== o.homeKey) {
      o.onTaken?.()
      return { is: 'not-taken', reason: 'Not sent: this session is no longer open.' }
    }
    const { queue } = entry
    const { uiPressId } = o
    const isMark = press.action === 'answer' || press.action === 'done' || press.action === 'dismiss'
    const terms = { holds: o.holds ?? NO_HOLDS, when: withRemoteExpiry(o.preconditions, o.now) }
    const sent = this.send(entry, press, terms, {
      effects: [],
      label: o.label,
      kind: isMark ? 'mark' : 'handoff',
      reply: partOf(press) ?? undefined,
      sender: 'scoped',
      uiPressId,
      onTaken: o.onTaken,
    })
    if (sent.is === 'refused') {
      queue.takeRefusalFor('scoped', uiPressId)
      return { is: 'not-taken', reason: queue.lines[pressRowId(press)]?.text ?? 'Refused.' }
    }
    await o.onSent?.()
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

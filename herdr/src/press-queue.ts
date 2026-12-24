import type { Effect } from '../../core/view/press-reducer'
import { isPrPress, pressRowId } from '../../core/view/pr-press'
import { savesLastAction } from '../../core/view/pressed'
import type { PrPress } from '../../core/view/pr-press'
import type { RowPress } from '../../core/domain/presses'
import type { SessionView } from '../../core/view/session-view'
import { SETTLED_MS } from '../../core/view/timing'
import { PRESS_LIFETIME_MS } from '../../core/domain/preconditions'
import type { LocalResult, PressKind } from '../../types'
import type { LastPress } from '../../core/remote/herdr-read'
import {
  againKeyOf,
  GIVE_UP_MS,
  isButtonOut,
  needsSamePress,
  NEVER_STARTED,
  nextOutCheckAt,
  notAppliedLine,
  notAppliedText,
  notSentLine,
  outAction,
  resultLine,
  rowSignature,
  settleOuts,
} from './out'
import type { Ended, Out, PressSender, RowLine } from './out'
import { newPressId, pressPath } from './press-file'
import type { ReadClock } from './place'
import type { LatePress } from './press-start'
import type { QueueIo } from './queue-io'
import { READ_LEASE_MS, endsWithin } from './reads'
import { pressFileText } from '../../core/remote/herdr-press-write'
import { firstError, isRunHere, ranParts } from './run-here'
import type { HereEffect } from './run-here'
import { isShownAtPress } from '../../core/view/shown-press'
import { unshownPressFeedback } from '../../core/view/unshown-press'
import type { ShownPress } from '../../core/view/shown-press'
import { notTakingPressesReason } from '../../core/view/press-reading'
import type { NoTarget, PressTarget } from './press-target'
import { CommandCopies } from './draw-press-reading'

/** Runs the opens and copies of a press the look does itself, from the result its row reads meanwhile. */
type RunHere = (effects: readonly HereEffect[], pending: LocalResult) => Promise<LocalResult>

/** `finish` takes what runs the look's own opens, and what draws the row again once they ran. */
export type Sent =
  | { is: 'refused' }
  | { is: 'sent'; finish: (runHere: RunHere, ran: () => void) => Promise<void>; drop: (why: string) => void }

/**
 * What a press carries besides its press: what it opens or copies, its button's label and kind, the text a reply
 * sends, and which part of the look sent it, under the id that part gave it.
 */
export type SendOptions = {
  effects: readonly Effect[]
  label: string
  kind: PressKind | null
  reply?: string
  sender: PressSender
  uiPressId: number
  /** Runs as soon as the press is out or refused. */
  onTaken?: () => void
}

/** How a press ended that had `START_BY_MS` to start. The later press of one `made-again` shows its own end. */
export type UnstartedEnd = 'went-out' | 'not-sent' | 'made-again'

const refusedOutcome = (error: string | null, isMadeAgain: boolean) => ({
  error,
  note: null,
  isUnconfirmed: false,
  ...(isMadeAgain ? { isMadeAgain } : {}),
})

const endKey = (sender: PressSender, uiPressId: number) => `${sender} ${uiPressId}`

/**
 * The presses the look has out for one session, from its own page and from Group and All, and the lines the ended ones
 * leave on their rows. `lines` is a new record each time one changes. `ended` holds how each press ended, refused ones too, until its sender takes it. `shown` holds the presses
 * out that the look draws applied, oldest first, and is a new list each time they change.
 */
export class PressQueue {
  outs: readonly Out[] = []
  shown: readonly ShownPress[] = []
  lines: Readonly<Record<string, RowLine>> = {}
  /** How the Copy command on the session's not-taking-presses banner ended, which the look runs itself. */
  readonly copies = new CommandCopies()
  private ended: Ended[] = []
  /** When the last press sent stops being good. */
  private lastExpiresAt = 0
  /** The presses still out whose ends no one will take, so they are not kept. */
  private readonly unread = new Set<string>()
  /** When each line of opens the look ran with no host to tell leaves its row. */
  private readonly fadesAtOf = new Map<RowLine, number>()
  private claimingSince = new Map<Out, number>()
  /** The last press taken under each `againKeyOf`, as `endKey` names it. */
  private readonly newest = new Map<string, string>()
  private settling: Promise<void> = Promise.resolve()
  /** The settle that runs now and since when, or null when none runs. */
  private settlingNow: { since: number } | null = null

  constructor(private readonly io: QueueIo) {}

  /**
   * The presses whose files the queue is claiming. A claim that has run for `READ_LEASE_MS` no longer counts: Herdr
   * stops a task whose step runs past 500 ms and skips its `finally`, so a stopped claim is never removed.
   */
  private claiming(): Out[] {
    const now = this.io.now()
    return [...this.claimingSince].filter(([, since]) => now - since < READ_LEASE_MS).map(([out]) => out)
  }

  /** Keeps `outs` as the presses out, and `shown` as the ones among them the look draws applied. */
  private keep(outs: readonly Out[]): void {
    this.outs = outs
    const shown = outs.flatMap(o => (o.shown ? [o.shown] : []))
    const isSame = shown.length === this.shown.length && shown.every((s, i) => s === this.shown[i])
    if (!isSame) this.shown = shown
  }

  private setLine(rowId: string, line: RowLine | null): void {
    const { [rowId]: was, ...others } = this.lines
    if (line !== null) this.lines = { ...others, [rowId]: line }
    else if (was !== undefined) this.lines = others
  }

  /**
   * Starts a press: draws it out at once, or applied when `isShownAtPress` says so, and gives `finish`, which runs
   * what the look runs itself, writes the press file and wakes the host. While its host is not taking presses, the press
   * ends once the look ran it, and writes no file. Refused, with the reason on its row, when
   * the press has no target, its host is not taking presses and the look does not run the press itself, or its
   * button draws out, as `isButtonOut` says. A press on a row with another press out waits `behind` the newest one,
   * since its host applies them in order.
   */
  send(target: PressTarget | NoTarget, press: RowPress | PrPress, o: SendOptions): Sent {
    const { effects, label, kind, reply, sender, uiPressId } = o
    const rowId = pressRowId(press)
    const refuse = (reason: string): Sent => {
      this.endUntaken(sender, uiPressId, rowId, reason)
      o.onTaken?.()
      return { is: 'refused' }
    }
    if ('refusal' in target) return refuse(target.refusal)
    const isRunHereOnly = kind === 'local' && isRunHere(effects, target.projectFolder, target.machine, target.appHome)
    if (target.isNotTakingPresses && !isRunHereOnly) return refuse(notTakingPressesReason(target.agent))
    const onRow = this.outs.filter(o => o.rowId === rowId)
    if (isButtonOut([...this.outs, ...this.claiming()], press))
      return refuse('the last press of this button has not finished.')
    const now = this.io.now()
    const pressId = newPressId(now, this.io.random())
    const pending = unshownPressFeedback(kind, effects, now)
    const deadlines = target.when.flatMap(c => (c.kind === 'expires-at' ? [c.at] : []))
    const expiresAt = Math.min(now + PRESS_LIFETIME_MS, ...deadlines)
    this.lastExpiresAt = Math.max(this.lastExpiresAt, expiresAt)
    const out: Out = {
      pressId,
      sender,
      uiPressId,
      rowId,
      path: pressPath(target.appHome, target.sessionId, pressId),
      action: outAction(press),
      kind,
      label,
      ...(reply !== undefined ? { reply } : {}),
      pending,
      result: null,
      machine: target.machine,
      before: rowSignature(target.view, rowId),
      isStarted: false,
      isWritten: false,
      expiresAt,
      waitingSince: null,
      isTaken: false,
      shown: isShownAtPress(press, kind) ? { press, at: now } : null,
      behind: onRow.at(-1)?.pressId ?? null,
      ...(!isPrPress(press) && savesLastAction(press)
        ? { lastAtPress: target.view.lastActions[rowId]?.at ?? null }
        : {}),
    }
    this.keep([...this.outs, out])
    for (const key of [rowId, againKeyOf(press)]) this.newest.set(key, endKey(sender, uiPressId))
    o.onTaken?.()
    this.setLine(rowId, null)

    return {
      is: 'sent',
      finish: (runHere, ran) => this.finish(out, now, target, press, effects, runHere, ran),
      drop: why => this.drop(out, why),
    }
  }

  private async finish(
    out: Out,
    pressedAt: number,
    target: PressTarget,
    press: RowPress | PrPress,
    effects: readonly Effect[],
    runHere: RunHere,
    ran: () => void,
  ): Promise<void> {
    if (!this.outs.includes(out)) return
    const pending = out.pending?.is === 'local' ? out.pending.result : null
    let failed: Awaited<ReturnType<QueueIo['write']>>
    try {
      if (pending && isRunHere(effects, target.projectFolder, target.machine, target.appHome)) {
        out.isStarted = true
        out.waitingSince = this.io.now()
        out.result = await runHere(effects, pending)
        ran()
        if (!this.outs.includes(out)) return
      }
      if (target.isNotTakingPresses) {
        const line = out.result
          ? resultLine(out.result, out.machine)
          : notSentLine(notTakingPressesReason(target.agent))
        const isEnded = this.end(out, line)
        if (isEnded && out.result && firstError(out.result) === null)
          this.fadesAtOf.set(line, this.io.now() + SETTLED_MS)
        return
      }
      const local = out.result ? { error: firstError(out.result), parts: ranParts(out.result) } : null
      const text = pressFileText(out.pressId, pressedAt, press, target.holds, local, target.when)
      out.isStarted = true
      failed = await this.io.write(out.path, text)
    } catch (e) {
      failed = String(e)
    }
    if (typeof failed === 'string') {
      this.drop(out, failed)
      return
    }
    if (failed !== null) out.isUnsure = true
    out.isWritten = true
    out.waitingSince = this.io.now()
    await this.io.wake(target.terminal, out.pressId)
  }

  /** Names the last press taken that was `press` or made it again. */
  newestLike(press: RowPress | PrPress): string | undefined {
    return this.newest.get(againKeyOf(press))
  }

  /**
   * Ends a press when nothing of it ran, and gives how. A task that starts later does nothing. One the person made again
   * leaves the row to the later one.
   */
  endUnstarted({ sender, uiPressId, press, isTaken, newestBefore }: LatePress): UnstartedEnd {
    const out = this.outOf(sender, uiPressId)
    if (out ? out.isStarted : isTaken) return 'went-out'
    const isMadeAgain = ![newestBefore, endKey(sender, uiPressId)].includes(this.newestLike(press))
    const { lines } = this
    const rowId = pressRowId(press)
    if (out) this.end(out, notSentLine(NEVER_STARTED), isMadeAgain)
    else this.endUntaken(sender, uiPressId, rowId, NEVER_STARTED, isMadeAgain)
    if (isMadeAgain) this.lines = lines
    else if (needsSamePress(press)) this.setLine(rowId, { ...notSentLine(NEVER_STARTED), staysAsOthersEnd: true })
    return isMadeAgain ? 'made-again' : 'not-sent'
  }

  private endUntaken(sender: PressSender, uiPressId: number, rowId: string, error: string, isMadeAgain = false): void {
    this.setLine(rowId, notSentLine(error))
    this.pushEnded([{ sender, uiPressId, outcome: refusedOutcome(error, isMadeAgain) }])
  }

  /** Takes back `out`, whose file was never written, and ends it as refused for `why`. */
  private drop(out: Out, why: string): void {
    this.end(out, notAppliedText(why))
  }

  /**
   * Ends `out`, which no host applied, with `line` on its row unless a newer press on that row is still out, and gives
   * whether it ended. A press ends once: one no longer out, as one a read already ended, ends nothing more. A line
   * that says the press was not sent ends it refused. One that says how the look's own opens went ends it with the
   * error of an open that failed, and with none when they all ran.
   */
  private end(out: Out, line: RowLine, isMadeAgain = false): boolean {
    if (!this.outs.includes(out)) return false
    this.keep(this.outs.filter(o => o !== out))
    if (!this.outs.some(o => o.rowId === out.rowId)) this.setLine(out.rowId, line)
    const { source } = line
    const error =
      source.is === 'notSent' ? source.reason : source.is === 'local' ? firstError(source.result) : line.text
    const { sender, uiPressId } = out
    this.pushEnded([{ sender, uiPressId, outcome: refusedOutcome(error, isMadeAgain) }])
    return true
  }

  /** When the next line of opens that ran with no host to tell leaves its row, or null when none waits. */
  fadesAt(): number | null {
    const times = [...this.fadesAtOf].flatMap(([line, at]) => (Object.values(this.lines).includes(line) ? [at] : []))
    return times.length ? Math.min(...times) : null
  }

  /** Takes away each line of opens that ran with no host to tell once its time on its row ended. */
  fade(): void {
    const now = this.io.now()
    for (const [rowId, line] of Object.entries(this.lines))
      if ((this.fadesAtOf.get(line) ?? Infinity) <= now) this.setLine(rowId, null)
    const shown = new Set(Object.values(this.lines))
    for (const line of this.fadesAtOf.keys()) if (!shown.has(line)) this.fadesAtOf.delete(line)
  }

  /** Whether a read can still end a press. */
  isAwaiting(): boolean {
    return this.outs.length > 0 || this.claiming().length > 0
  }

  /** Whether a press, or one `sender` sent, is still out, or ended and its sender has not heard of it. */
  holdsPresses(sender: PressSender | null = null): boolean {
    return [...this.outs, ...this.claiming(), ...this.ended].some(p => sender === null || p.sender === sender)
  }

  /**
   * Whether a host could still apply a press that is out, or a press ended and its sender has not heard of it. An
   * unheard end counts until the last press sent expires, so a session that never comes back is let go.
   */
  holdsLivePress(): boolean {
    const now = this.io.now()
    return this.outs.some(o => o.expiresAt > now) || (this.ended.length > 0 && this.lastExpiresAt > now)
  }

  holdsEnded(sender: PressSender): boolean {
    return this.ended.some(e => e.sender === sender)
  }

  /** How the presses `sender` sent ended since the last call, oldest first. */
  takeEnded(sender: PressSender): Ended[] {
    const taken = this.ended.filter(e => e.sender === sender)
    this.ended = this.ended.filter(e => e.sender !== sender)
    return taken
  }

  /** Why the press `uiPressId` of `sender` was refused, or null when it was not. Its end stays to be taken. */
  refusalOf(sender: PressSender, uiPressId: number): string | null {
    return this.ended.find(e => e.sender === sender && e.uiPressId === uiPressId)?.outcome.error ?? null
  }

  /** Takes how the press `uiPressId` of `sender` ended when it was refused, and gives the reason. */
  takeRefusalFor(sender: PressSender, uiPressId: number): string | null {
    const error = this.refusalOf(sender, uiPressId)
    if (error !== null) this.takeEndedFor(sender, uiPressId)
    return error
  }

  /** Drops how the press `uiPressId` of `sender` ended, now or once it ends. */
  forget(sender: PressSender, uiPressId: number): void {
    const isOut = this.outOf(sender, uiPressId) !== undefined
    if (this.takeEndedFor(sender, uiPressId) === undefined && isOut) this.unread.add(endKey(sender, uiPressId))
  }

  /** The press `uiPressId` of `sender` while it is out. */
  outOf(sender: PressSender, uiPressId: number): Out | undefined {
    return this.outs.find(o => o.sender === sender && o.uiPressId === uiPressId)
  }

  private pushEnded(ended: readonly Ended[]): void {
    for (const e of ended) if (!this.unread.delete(endKey(e.sender, e.uiPressId))) this.ended.push(e)
  }

  /** Takes how the press `uiPressId` of `sender` ended, and leaves the other ends. */
  takeEndedFor(sender: PressSender, uiPressId: number): Ended | undefined {
    const idx = this.ended.findIndex(e => e.sender === sender && e.uiPressId === uiPressId)
    if (idx === -1) return undefined
    return this.ended.splice(idx, 1)[0]
  }

  /**
   * Ends the presses a read of the session answers, as `settleOuts` says, after checking which written files a host
   * took. A press past its give-up time that no host took is taken back first, so it cannot apply later. When a host
   * took it in the meantime, it waits again as taken. A refusal its row got meanwhile goes when the press ends, since
   * the press it waited on is no longer out. `takeEnded` then gives how each ended press went. A settle waits for the
   * one before it, until that one has run for `READ_LEASE_MS`, as one in a task Herdr stopped has. The one overtaken
   * then changes nothing.
   */
  async settle(
    view: SessionView,
    lastPress: LastPress | null,
    agent: string,
    timer: ReadClock['timer'],
  ): Promise<void> {
    const running = this.settlingNow
    const leaseLeft = running === null ? 0 : running.since + READ_LEASE_MS - this.io.now()
    const before = leaseLeft > 0 ? endsWithin(this.settling, leaseLeft, timer) : Promise.resolve()
    const run = before.then(() => this.runSettle(view, lastPress, agent))
    this.settling = run.catch(() => undefined)
    return run
  }

  private async runSettle(view: SessionView, lastPress: LastPress | null, agent: string): Promise<void> {
    const own = { since: this.io.now() }
    this.settlingNow = own
    try {
      const isRunningHere = (o: Out) =>
        o.pending?.is === 'local' && o.result === null && !o.isWritten && own.since - (o.waitingSince ?? 0) < GIVE_UP_MS
      const checked = new Set(this.outs.filter(o => !isRunningHere(o)))
      for (const out of checked) {
        const isGone = out.isWritten ? await this.io.isGone(out.path) : null
        if (isGone !== null) out.isTaken = isGone
      }
      if (this.settlingNow !== own) return
      for (const out of checked) if (!this.outs.includes(out)) checked.delete(out)
      const now = this.io.now()
      const settled = settleOuts([...checked], view, lastPress, now)
      const keptIds = new Set([...settled.outs, ...settled.toClaim].map(o => o.pressId))
      const remaining = this.outs.filter(o => !checked.has(o) || keptIds.has(o.pressId))
      const remainingRows = new Set(remaining.map(o => o.rowId))
      for (const { rowId } of checked)
        if (!remainingRows.has(rowId) && !this.lines[rowId]?.staysAsOthersEnd) this.setLine(rowId, null)
      const remainingIds = new Set(remaining.map(o => o.pressId))
      for (const out of remaining) {
        if (out.behind === null || remainingIds.has(out.behind)) continue
        out.behind = null
        out.before = rowSignature(view, out.rowId)
      }
      for (const out of settled.toClaim) this.claimingSince.set(out, this.io.now())
      this.keep(remaining)
      this.lines = { ...this.lines, ...settled.lines }
      this.pushEnded(settled.ended)
      for (const out of settled.toClaim) {
        try {
          const isClaimed = await this.io.claim(out.path)
          if (!this.outs.includes(out)) continue
          if (isClaimed) {
            for (const o of this.outs) {
              if (o.behind !== out.pressId) continue
              o.behind = null
              o.before = rowSignature(view, o.rowId)
            }
            this.end(out, notAppliedLine(out, agent))
            continue
          }
          out.isTaken = true
          out.waitingSince = this.io.now()
        } finally {
          this.claimingSince.delete(out)
        }
      }
    } finally {
      if (this.settlingNow === own) this.settlingNow = null
    }
  }

  /** Gives each written press its full wait again, from now: its machine answers after it could not be reached. */
  restartWaits(): void {
    const now = this.io.now()
    for (const out of this.outs) if (out.isWritten) out.waitingSince = now
  }

  nextCheckAt(): number | null {
    return nextOutCheckAt(this.outs, this.io.now())
  }
}

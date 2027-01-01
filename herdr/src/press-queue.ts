import type { Effect } from '../../core/view/press-reducer'
import { pressRowId } from '../../core/view/pr-press'
import type { PrPress } from '../../core/view/pr-press'
import type { RowPress } from '../../core/domain/presses'
import type { SessionView } from '../../core/view/session-view'
import type { ListInput } from '../../core/view/timing'
import { PRESS_LIFETIME_MS } from '../../core/domain/preconditions'
import type { LocalResult, PressKind } from '../../types'
import type { LastPress } from '../../core/remote/herdr-read'
import {
  againKeyOf,
  GIVE_UP_MS,
  isButtonOut,
  NEVER_STARTED,
  newOut,
  notAppliedLine,
  notAppliedText,
  notSentLine,
  refusedOutcome,
  resultLine,
  rowSignature,
  untoldLine,
} from './out'
import type { Ended, Out, PressSender, RowLine } from './out'
import { nextOutCheckAt, settleOuts } from './settle-outs'
import { newPressId } from './press-file'
import type { ReadClock } from './place'
import type { LatePress, UnstartedEnd } from './press-start'
import type { QueueIo } from './queue-io'
import { RowLines } from './row-lines'
import type { TypedFile } from './typed-files'
import { READ_LEASE_MS, endsWithin } from './reads'
import { pressFileText } from '../../core/remote/herdr-press-write'
import { firstError, isRunHere, ranParts } from './run-here'
import type { RunHere } from './run-here'
import { unshownPressFeedback } from '../../core/view/unshown-press'
import type { ShownPress } from '../../core/view/shown-press'
import { notTakingPressesReason } from '../../core/view/press-reading'
import type { NoTarget, PressTarget } from './press-target'
import { CommandCopies } from './draw-press-reading'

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
  reply?: Out['reply']
  sender: PressSender
  uiPressId: number
  /** Runs as soon as the press is out or refused. */
  onTaken?: () => void
}

const endKey = (sender: PressSender, uiPressId: number) => `${sender} ${uiPressId}`

/**
 * The presses the look has out for one session, from its own page, All and its coordinator's page, and the lines the
 * ended ones leave on their rows. `ended` holds how each ended until its sender takes it. `shown` holds the presses out
 * that the look draws applied, oldest first, and is a new list each time they change.
 */
export class PressQueue {
  outs: readonly Out[] = []
  shown: readonly ShownPress[] = []
  readonly rowLines = new RowLines()
  /** How the Copy command on the session's not-taking-presses banner ended, which the look runs itself. */
  readonly copies = new CommandCopies()
  private ended: Ended[] = []
  /** How many presses reads have answered. */
  answered = 0
  /** When the last press sent stops being good. */
  private lastExpiresAt = 0
  /** The presses still out whose ends no one will take, so they are not kept. */
  private readonly unread = new Set<string>()
  /** The last press taken under each `againKeyOf`, as `endKey` names it. */
  private readonly newest = new Map<string, string>()
  /** Each row's last open, here or on a list. */
  readonly opens = new Map<string, string>()
  private settling: Promise<void> = Promise.resolve()
  /** The settle that runs now and since when, or null when none runs. */
  private settlingNow: { since: number } | null = null

  constructor(private readonly io: QueueIo) {}

  /** Keeps `outs` as the presses out, and `shown` as the ones among them the look draws applied. */
  private keep(outs: readonly Out[]): void {
    this.outs = outs
    const shown = outs.flatMap(o => (o.shown ? [o.shown] : []))
    const isSame = shown.length === this.shown.length && shown.every((s, i) => s === this.shown[i])
    if (!isSame) this.shown = shown
  }

  restoreReplies(view: SessionView, waiting: TypedFile['recovered'], last: LastPress | null, now: number) {
    this.rowLines.syncRestored(view, waiting, last, now)
  }

  isRepeated(press: RowPress | PrPress) {
    return this.rowLines.isRepeated(press, this.io.now())
  }

  sendStateChanged(id: string, before: string | undefined, after: string) {
    const pending = this.lines[id]?.pendingReply
    return pending !== undefined && (before?.trim() === pending) !== (after.trim() === pending)
  }

  get lines(): Readonly<Record<string, RowLine>> {
    return this.rowLines.all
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
      this.endUntaken(sender, uiPressId, rowId, reason, false, kind)
      o.onTaken?.()
      return { is: 'refused' }
    }
    if ('refusal' in target) return refuse(target.refusal)
    const isRunHereOnly = kind === 'local' && isRunHere(effects, target.projectFolder, target.machine, target.appHome)
    if (target.isNotTakingPresses && !isRunHereOnly) return refuse(notTakingPressesReason(target.agent))
    const onRow = this.outs.filter(o => o.rowId === rowId)
    if (isButtonOut(this.outs, press)) return refuse('the last press of this button has not finished.')
    const now = this.io.now()
    const pressId = newPressId(now, this.io.random())
    const pending = unshownPressFeedback(kind, effects, now)
    const deadlines = target.when.flatMap(c => (c.kind === 'expires-at' ? [c.at] : []))
    const expiresAt = Math.min(now + PRESS_LIFETIME_MS, ...deadlines)
    this.lastExpiresAt = Math.max(this.lastExpiresAt, expiresAt)
    const behind = onRow.at(-1)?.pressId ?? null
    const out = newOut(
      target,
      press,
      {
        pressId,
        sender,
        uiPressId,
        kind,
        label,
        ...(reply !== undefined ? { reply } : {}),
        pending,
        expiresAt,
        behind,
      },
      now,
    )
    this.keep([...this.outs, out])
    const key = endKey(sender, uiPressId)
    if (kind === 'local') this.opens.set(rowId, key)
    else for (const k of [rowId, againKeyOf(press)]) this.newest.set(k, key)
    o.onTaken?.()
    this.rowLines.pressed(rowId, kind)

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
        const stillRunning = (withinMs: number) => {
          if (out.result) return
          out.opensUntil = Math.max(out.opensUntil ?? 0, this.io.now() + withinMs + GIVE_UP_MS)
        }
        stillRunning(0)
        out.result = await runHere(effects, pending, stillRunning)
        out.opensUntil = null
        ran()
        if (!this.outs.includes(out)) return this.endLate(out, out.result)
      }
      if (target.isNotTakingPresses) return this.endUntold(out, target.agent)
      const local = out.result ? { error: firstError(out.result), parts: ranParts(out.result) } : null
      const madeAt = out.result ? this.io.now() : pressedAt
      const text = pressFileText(out.pressId, madeAt, press, target.holds, local, target.when)
      out.isStarted = true
      out.waitingSince = this.io.now()
      out.isUnsure = true
      failed = await this.io.write(out.path, text)
    } catch (e) {
      failed = String(e)
    }
    if (!this.outs.includes(out)) return
    if (typeof failed === 'string') return this.drop(out, failed)
    if (failed && out.result) return this.endUntold(out, target.agent)
    out.isUnsure = failed !== null
    out.isWritten = true
    out.waitingSince = this.io.now()
    await this.io.wake(target.terminal, out.pressId)
  }

  /** Ends `out`, which its host can't be told of. */
  private endUntold(out: Out, agent: string): void {
    const line = untoldLine(out, agent)
    if (this.end(out, line) && out.result) this.fadeDone(out.rowId, line, out.result)
  }

  /** Puts how the opens of `out` went on its row, if that still says they did not finish in time. */
  private endLate({ rowId, machine }: Out, result: LocalResult): void {
    const shown = this.lines[rowId]?.source
    if (shown?.is !== 'local' || shown.result.at !== result.at) return
    const line = resultLine(result, machine)
    this.rowLines.set(rowId, line)
    this.fadeDone(rowId, line, result)
  }

  private fadeDone(rowId: string, line: RowLine, result: LocalResult): void {
    if (firstError(result) === null) this.rowLines.fadeFrom(rowId, line, this.io.now())
  }

  /** Names the last press taken that was `press` or made it again. */
  newestLike(press: RowPress | PrPress): string | undefined {
    return this.newest.get(againKeyOf(press))
  }

  /**
   * Ends a press when nothing of it ran, and gives how. A task that starts later does nothing. One the person made again
   * leaves the row to the later one.
   */
  endUnstarted({ sender, uiPressId, press, kind, isTaken, newestBefore }: LatePress): UnstartedEnd {
    const out = this.outOf(sender, uiPressId)
    if (out ? out.isStarted : isTaken) return 'went-out'
    const isMadeAgain = ![newestBefore, endKey(sender, uiPressId)].includes(this.newestLike(press))
    const { lines } = this
    if (out) this.end(out, notSentLine(NEVER_STARTED), isMadeAgain)
    else this.endUntaken(sender, uiPressId, pressRowId(press), NEVER_STARTED, isMadeAgain, kind)
    this.rowLines.unstarted(press, lines, isMadeAgain)
    return isMadeAgain ? 'made-again' : 'not-sent'
  }

  private endUntaken(
    sender: PressSender,
    uiPressId: number,
    rowId: string,
    error: string,
    isMadeAgain: boolean,
    kind: PressKind | null,
  ): void {
    this.rowLines.set(rowId, notSentLine(error), kind)
    this.pushEnded([{ sender, uiPressId, outcome: refusedOutcome(error, isMadeAgain) }])
  }

  /** Takes back `out`, whose file was never written, and ends it as refused for `why`. */
  private drop(out: Out, why: string): void {
    this.end(out, notAppliedText(why))
  }

  /**
   * Ends `out`, which no host applied, with `line` on its row, and gives whether it ended. The row keeps what it shows
   * while another of its presses is out, unless that one is older and never went out, as when Herdr stopped it. A press
   * ends once: one no longer out, as one a read already ended, ends nothing more. A line that says the press was not
   * sent ends it refused. One that says how the look's own opens went ends it with the error of an open that failed,
   * and with none when they all ran.
   */
  private end(out: Out, line: RowLine, isMadeAgain = false): boolean {
    if (!this.outs.includes(out)) return false
    const older = new Set(this.outs.slice(0, this.outs.indexOf(out)))
    this.keep(this.outs.filter(o => o !== out))
    const isRowBusy = this.outs.some(o => o.rowId === out.rowId && (o.isStarted || !older.has(o)))
    if (!isRowBusy) this.rowLines.set(out.rowId, line, out.kind)
    const { source } = line
    const error =
      source.is === 'notSent' ? source.reason : source.is === 'local' ? firstError(source.result) : line.text
    const { sender, uiPressId } = out
    this.pushEnded([{ sender, uiPressId, outcome: refusedOutcome(error, isMadeAgain) }])
    return true
  }

  /** When the next line of opens that ran with no host to tell leaves its row, or null when none waits. */
  fadesAt(listInput: ListInput | null): number | null {
    return this.rowLines.nextFadeAt(listInput, this.io.now())
  }

  /** When the tint of such a line next takes a step, or null when none fades. */
  tintStepAt(): number | null {
    return this.rowLines.nextTintStepAt(this.io.now())
  }

  /** Takes away each such line once its time ended. */
  fade(listInput: ListInput | null): void {
    this.rowLines.fade(listInput, this.io.now())
  }

  /** Whether a read can still end a press. */
  isAwaiting(): boolean {
    return this.outs.length > 0
  }

  /** Whether a press, or one `sender` sent, is still out, or ended and its sender has not heard of it. */
  holdsPresses(sender: PressSender | null = null): boolean {
    return [...this.outs, ...this.ended].some(p => sender === null || p.sender === sender)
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
   * then ignores later reads. A successful claim still took its file back, even if it finished late.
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
      const checked = new Set(this.outs)
      for (const out of checked) {
        if (!out.isWritten && !out.isUnsure) continue
        const isGone = await this.io.isGone(out.path)
        if (this.settlingNow !== own) return
        if (!this.outs.includes(out)) continue
        if (isGone === false) out.isWritten = true
        if (isGone !== null) out.isTaken = isGone
      }
      if (this.settlingNow !== own) return
      for (const out of checked) if (!this.outs.includes(out)) checked.delete(out)
      const now = this.io.now()
      const settled = settleOuts([...checked], view, lastPress, now)
      const keptIds = new Set([...settled.outs, ...settled.toClaim].map(o => o.pressId))
      const remaining = this.outs.filter(o => !checked.has(o) || keptIds.has(o.pressId))
      const remainingRows = new Set(remaining.map(o => o.rowId))
      for (const { rowId } of checked) if (!remainingRows.has(rowId)) this.rowLines.set(rowId, null)
      const remainingIds = new Set(remaining.map(o => o.pressId))
      for (const out of remaining) {
        const isFirst = out.behind === null || !remainingIds.has(out.behind)
        const isBeforeHost = out.behind !== null || out.opensUntil !== null
        if (!isFirst || !isBeforeHost) continue
        out.behind = null
        out.before = rowSignature(view, out.rowId)
      }
      this.keep(remaining)
      for (const [rowId, line] of Object.entries(settled.lines)) this.rowLines.set(rowId, line)
      this.pushEnded(settled.ended)
      this.answered += settled.ended.length
      for (const out of settled.toClaim) {
        if (this.settlingNow !== own) return
        if (!this.outs.includes(out)) continue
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
        if (this.settlingNow !== own) return
        out.isTaken = true
        out.waitingSince = this.io.now()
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

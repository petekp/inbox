import type { RowPress } from '../../core/domain/presses'
import { pressRowId, type PrPress } from '../../core/view/pr-press'
import { pendingResult } from '../../core/view/pressed'
import { messageEndsAt } from '../../core/view/message-ends'
import type { ListInput } from '../../core/view/timing'
import type { LocalResult } from '../../types'
import type { CachedSession } from './cached-session'
import { GIVE_UP_MS, outAction } from './out'
import { PressStart } from './press-start'
import { failedResult, runHere, unfinished, type HereEffect, type HereIo } from './run-here'
import type { ScopeContext } from './scope-context'

type RowSession = Pick<CachedSession, 'queue' | 'view'>

/** How a row's opens went. `isPassed` says whether its session has had news of the row since they ended. */
type HereResult = LocalResult & { isPassed?: () => boolean }

/** Whether the opens and copies of the button with action id `action` still run, as `result` of its row says. */
export const isRunningHere = (result: LocalResult | undefined, action: string): boolean =>
  result?.state === 'pending' && result.action === action

/** The rows whose result stays past its time, while the person uses the list as `listInput` says. */
export const resultsInUse = (
  results: ReadonlyMap<string, LocalResult>,
  listInput: ListInput | null,
  now: number,
): ReadonlySet<string> =>
  new Set([...results].flatMap(([id, { at }]) => (messageEndsAt(at, listInput, now) === null ? [] : [id])))

/** What session `entry` says of the presses on the row of `press`. */
function newsOf(entry: RowSession | undefined, press: RowPress | PrPress) {
  const rowId = pressRowId(press)
  const last = entry?.view?.lastActions[rowId]
  return {
    newest: entry?.queue.newestLike(press),
    opened: entry?.queue.opens.get(rowId),
    line: entry?.queue.lines[rowId],
    lastAt: Math.max(last?.at ?? 0, last?.result?.at ?? 0),
    isFailed: last?.delivery?.state === 'failed',
  }
}

/** `result` as its opens end now: passed once a later press is made on its row, or an earlier one is told to have failed. */
function endedNow(result: LocalResult, entry: RowSession | undefined, press: RowPress | PrPress): HereResult {
  const was = newsOf(entry, press)
  const isPassed = () => {
    const { newest, opened, line, lastAt, isFailed } = newsOf(entry, press)
    const hasLaterPress = newest !== was.newest || opened !== was.opened || lastAt > Math.max(was.lastAt, result.at)
    const hasNewLine = line !== undefined && line !== was.line
    return hasLaterPress || hasNewLine || (isFailed && !was.isFailed)
  }

  return { ...result, isPassed }
}

/** Drops each result that hides newer news of its row. */
export function dropPassed(results: Map<string, HereResult>): void {
  for (const [key, result] of results) if (result.isPassed?.()) results.delete(key)
}

/**
 * Runs the opens and copies of `press` on this computer, without sending it to its host. `results` holds how they
 * went under `key`, from "Opening x…" to "✓ Opened x" or why one could not run, and the row draws it until
 * `messageEndsAt`. A press of a button starts nothing while its last one runs. `start` starts the task that runs
 * them, and gives false when Herdr refused to start it. Opens whose task has not begun by `START_BY_MS` end as failed.
 * So do those with no result by `GIVE_UP_MS`, since Herdr can stop their task midway with no error. A fetch from another
 * machine has until `GIVE_UP_MS` after the time its step may take. A result that comes after that takes the failure's place.
 */
export function openHere(
  results: Map<string, HereResult>,
  key: string,
  press: RowPress | PrPress,
  opens: HereEffect[],
  on: {
    entry: RowSession | undefined
    cx: ScopeContext
    ioOf: (cx: ScopeContext) => HereIo
    start: (body: (cx: ScopeContext) => Promise<void>) => boolean
    /** The person's use of the list now. */
    listInput: () => ListInput | null
  },
): boolean {
  const action = outAction(press)
  if (isRunningHere(results.get(key), action)) return false
  const pending = { ...pendingResult(opens, Date.now()), action }
  let shown: HereResult = pending
  let waitsMs = GIVE_UP_MS
  const end = (result: LocalResult, cx: ScopeContext): boolean => {
    if (results.get(key) !== shown) return false
    if (result.state === 'done') {
      on.entry?.queue.opens.set(pressRowId(press), `list ${pending.at}`)
      on.entry?.queue.rowLines.openWorked(pressRowId(press))
    }
    shown = endedNow(result, on.entry, press)
    results.set(key, shown)
    cx.notify()
    return true
  }
  const begun = new PressStart<ScopeContext>(null, on.cx, (later, how) => {
    if (how === 'not-sent') end(failedResult(pending, 'Herdr was too busy'), later)
  })
  const isStarted = on.start(async runCx => {
    if (begun.isOver) return
    begun.taken()
    const stillRunning = (withinMs: number) => {
      waitsMs = Math.max(waitsMs, Date.now() - pending.at + withinMs + GIVE_UP_MS)
    }
    const result = await runHere(opens, pending, { ...on.ioOf(runCx), stillRunning }).catch((e: unknown) =>
      failedResult(pending, String(e)),
    )
    if (!end(result, runCx)) return
    try {
      const endsAt = () => messageEndsAt(result.at, on.listInput(), Date.now())
      let sleptTo = 0
      for (let next = endsAt(); next !== null && next > sleptTo; next = endsAt()) {
        await runCx.sleep(Math.max(0, next - Date.now()))
        sleptTo = next
      }
    } catch {
      return
    }
    runCx.notify()
  })
  if (!isStarted) return false
  results.set(key, pending)
  const giveUpWhenDue = (cx: ScopeContext, waitedMs: number) => {
    const dueMs = waitsMs
    cx.timer.after(dueMs - waitedMs, later => {
      if (shown !== pending) return
      if (waitsMs > dueMs) giveUpWhenDue(later, dueMs)
      else end(unfinished(pending, pending.at + dueMs), later)
    })
  }
  try {
    giveUpWhenDue(on.cx, 0)
  } catch {
    // Herdr refuses a timer once too many calls wait. The opens then end only with their task.
  }
  return true
}

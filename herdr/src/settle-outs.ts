import type { LastPress } from '../../core/remote/herdr-read'
import type { SessionView } from '../../core/view/session-view'
import type { SettledOutcome } from '../../core/view/ui-controller-types'
import { GIVE_UP_MS, lineOfKind, refusedLine, resultLine, rowSignature, unconfirmedLine } from './out'
import type { Ended, Out, RowLine } from './out'
import { firstError, unfinished } from './run-here'

/** A press with no reread of the session file yet reads the file again then, in case a file watch was missed. */
const REREAD_AFTER_MS = 5_000

type Settled = {
  outs: Out[]
  lines: Record<string, RowLine>
  ended: Ended[]
  toClaim: Out[]
}

const UNCONFIRMED: SettledOutcome = { error: null, note: null, isUnconfirmed: true }
const STALE: SettledOutcome = { error: null, note: 'stale', isUnconfirmed: false }
const APPLIED: SettledOutcome = { error: null, note: null, isUnconfirmed: false }

/** A press a host applied, as its row's delivery reads now: sent, refused, or not confirmed. */
function appliedOutcome(view: SessionView, rowId: string): SettledOutcome {
  const delivery = view.lastActions[rowId]?.delivery

  return {
    error: delivery?.state === 'failed' ? delivery.reason : null,
    note: null,
    isUnconfirmed: delivery?.state === 'unconfirmed',
  }
}

/** Whether `out`'s row holds what applying it saves: for a press that saves a last action, a new one named for it. */
function isSavedOnRow(out: Out, view: SessionView): boolean {
  if (out.lastAtPress === undefined) return true
  const last = view.lastActions[out.rowId]

  return last !== undefined && last.action === out.action && last.at !== out.lastAtPress
}

/**
 * The presses still out after a read of the session, and how the others ended. A press ends only once a host has
 * handled it. The host's `lastPress` ends the press it names: applied, stale when its row had already changed, or
 * refused, with why on its row. A started press ends applied when `lastPress` applied a press that waited behind it,
 * since that press's condition reads its row as the press before it leaves it. A host applies presses oldest first and
 * press ids sort by time, so a press older than `lastPress` whose file a host took was handled too, unreported. It ends
 * applied when its row changed, it waits `behind` no other press, and a press that saves a last action finds a new one
 * on its row named for it. It reads as not confirmed otherwise, since the host may have refused it. By `GIVE_UP_MS`
 * after its write, a taken press ends the same way. A press still in its folder by then goes to `toClaim` for the look to take
 * back. A row that changed while the press's file still waits ends nothing, since another look or the agent can change
 * it first and the host can still refuse the press. A press whose opens still run here waits until `opensUntil`, however
 * its row changes. It then ends as failed, and its file is never written.
 */
export function settleOuts(outs: readonly Out[], view: SessionView, lastPress: LastPress | null, now: number): Settled {
  const settled: Settled = { outs: [], lines: {}, ended: [], toClaim: [] }
  const end = (out: Out, outcome: SettledOutcome) =>
    settled.ended.push({ sender: out.sender, uiPressId: out.uiPressId, outcome })
  for (const out of outs) {
    if (out.opensUntil !== null && now < out.opensUntil) {
      settled.outs.push(out)
      continue
    }
    if (out.opensUntil !== null && out.pending?.is === 'local') {
      const result = unfinished(out.pending.result, out.opensUntil)
      settled.lines[out.rowId] = resultLine(result, out.machine)
      end(out, { error: firstError(result), note: null, isUnconfirmed: false })
      continue
    }
    if (lastPress?.id === out.pressId && lastPress.outcome === 'refused') {
      settled.lines[out.rowId] = lineOfKind(refusedLine(lastPress.why), out.kind)
      end(out, { error: lastPress.why, note: null, isUnconfirmed: false })
      continue
    }
    if (lastPress?.id === out.pressId) {
      end(out, lastPress.outcome === 'stale' ? STALE : appliedOutcome(view, out.rowId))
      continue
    }
    const isAppliedAfter =
      out.isStarted &&
      lastPress?.outcome === 'applied' &&
      outs.some(o => o.pressId === lastPress.id && o.behind === out.pressId)
    if (isAppliedAfter) {
      end(out, APPLIED)
      continue
    }
    const isPassed = lastPress !== null && lastPress.id > out.pressId
    const isGivenUp = out.waitingSince !== null && now - out.waitingSince >= GIVE_UP_MS
    if (!out.isWritten && out.isUnsure && isGivenUp) {
      settled.lines[out.rowId] = unconfirmedLine(out, now)
      end(out, UNCONFIRMED)
      continue
    }
    const isHandled = out.isWritten && out.isTaken && (isPassed || isGivenUp)
    if (!isHandled) {
      if (!out.isWritten || !isGivenUp) settled.outs.push(out)
      else settled.toClaim.push(out)
      continue
    }
    const isRowChanged = out.behind === null && rowSignature(view, out.rowId) !== out.before
    if (isRowChanged && isSavedOnRow(out, view)) {
      end(out, appliedOutcome(view, out.rowId))
      continue
    }
    settled.lines[out.rowId] = unconfirmedLine(out, now)
    end(out, UNCONFIRMED)
  }

  return settled
}

/** When the look next needs to read for its presses: a reread, or giving up. */
export function nextOutCheckAt(outs: readonly Out[], now: number): number | null {
  const times = outs.flatMap(({ waitingSince, opensUntil }) => [
    ...(opensUntil === null ? [] : [opensUntil]),
    ...(waitingSince === null ? [] : [waitingSince + REREAD_AFTER_MS, waitingSince + GIVE_UP_MS]),
  ])
  const later = times.filter(at => at > now)

  return later.length ? Math.min(...later) : null
}

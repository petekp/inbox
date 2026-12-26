import type { ClientId } from '../domain/client-features'
import { withRemoteExpiry } from '../domain/preconditions'
import type { Precondition } from '../domain/preconditions'
import type { LocalPressOutcome } from '../domain/session-tree'
import { startPress, type StartedPress } from '../runtime/host-press'
import type { PressHost, PressOutcome } from '../runtime/host-press'
import type { Session } from '../../types'
import type { PrPress } from '../view/pr-press'
import type { RowPress } from '../domain/presses'
import { missingCheck, pressRefusal, rowUnchanged } from '../view/press-preconditions'
import { pressDrainer } from './herdr-app'
import type { ApplyPress, PressFiles, PressFound } from './herdr-app'
import { isPressFile } from './herdr-press-file'
import type { HerdrFile } from './herdr-press-file'
import { localSummaryPath, readLocalSummary } from './local-provider'
import { remotePressProblem } from './remote-commands'
import type { StartedCommand } from './remote-commands'

/** Whether `client`'s summary of session `sessionId` names process `pid`, which then applies its presses. */
export async function isSummaryHere(
  read: (path: string) => Promise<string | null>,
  stateFolder: string,
  client: ClientId,
  sessionId: string,
  pid: number | null,
): Promise<boolean> {
  if (pid === null) return false
  const kept = readLocalSummary(await read(localSummaryPath(stateFolder, client, sessionId)).catch(() => null))

  return kept?.client === client && kept.pid === pid
}

/** How the first of `when` that no longer holds on `s` at `now` ends press `p`, or null when it may run. */
function failedCheck(
  s: Session,
  p: RowPress | PrPress,
  when: readonly Precondition[],
  now: number,
): LocalPressOutcome | null {
  const reason = pressRefusal(s, p, when, now)
  if (reason === null) return null
  const isExpired = when.some(c => c.kind === 'expires-at' && now >= c.at)

  return { outcome: isExpired ? 'expired' : 'stale', at: now, reason }
}

/** The outcome a scoped inbox reads for a press that ran: null when its message may or may not have reached the agent. */
async function ranOutcome<S extends Session>(
  host: PressHost<S>,
  outcome: PressOutcome,
  started: Pick<StartedPress, 'effects' | 'unread'>,
  p: RowPress | PrPress,
  when: readonly Precondition[],
): Promise<LocalPressOutcome | null> {
  const at = await host.now()
  if (outcome.note === 'stale') return { outcome: 'stale', at, reason: outcome.error }
  if (outcome.isUnconfirmed) return null
  const why = outcome.error ?? started.unread
  if (!why) return { outcome: 'applied', at }
  const isApplied = started.effects !== null

  return (isApplied ? null : failedCheck(await host.read(), p, when, at)) ?? { outcome: 'refused', at, reason: why }
}

const done = (outcome: PressOutcome): StartedCommand => ({ is: 'done', outcome })

const refusedOutcome = (error: string): PressOutcome => ({
  copy: null,
  error,
  note: null,
  isUnconfirmed: false,
  isRowFailed: false,
  wakesAfterSettle: false,
})

/**
 * Applies a press a scoped inbox wrote to the session's local press folder, and passes its outcome to `record`, by
 * the file's id. Only a press the look has not run is admitted, and only one `missingCheck` and `remotePressProblem`
 * allow. It runs only within `REMOTE_PRESS_EXPIRY_MS` of when it was made and while its `when` holds. A press whose
 * message the host holds until the agent's turn ends is recorded applied once saved, and returns `waiting`. A message
 * that may or may not have reached the agent records nothing, which the scoped inbox reads as unconfirmed.
 */
export async function startLocalPress<S extends Session>(
  host: PressHost<S>,
  file: HerdrFile,
  record: (id: string, outcome: LocalPressOutcome) => void,
): Promise<StartedCommand> {
  const refuse = async (reason: string) => {
    record(file.id, { outcome: 'refused', at: await host.now(), reason })
    return done(refusedOutcome(reason))
  }
  if (!isPressFile(file) || file.result !== undefined) return refuse('Only a press can come from another inbox.')
  const missing = missingCheck(file.press, file.when ?? [])
  if (missing !== null) return refuse(missing)
  const when = withRemoteExpiry(file.when ?? [], file.pressedAt)
  const [s, now] = await Promise.all([host.read(), host.now()])
  const expired = failedCheck(
    s,
    file.press,
    when.filter(c => c.kind === 'expires-at'),
    now,
  )
  if (expired) {
    record(file.id, expired)
    return done(refusedOutcome(expired.reason ?? ''))
  }
  const problem = remotePressProblem(s, file.press, now, host)
  if (problem) return refuse(problem)
  const failed = failedCheck(s, file.press, when, now)
  if (failed) {
    record(file.id, failed)
    return done({ ...refusedOutcome(failed.reason ?? ''), note: 'stale' })
  }
  const checked = [...when, ...rowUnchanged(s, file.press)]
  const started = await startPress(host, file.press, false, file.holds, undefined, checked, file.pressedAt)
  const isQueued = host.isDeliveryHeldUntilRun === true && (started.effects?.some(e => e.kind === 'send') ?? false)
  if (isQueued) {
    record(file.id, { outcome: 'applied', at: await host.now() })
    return { is: 'waiting', finish: () => started.finish() }
  }
  const outcome = await started.finish()
  const ran = await ranOutcome(host, outcome, started, file.press, checked)
  if (ran) record(file.id, ran)

  return done(outcome)
}

/**
 * Returns a drain of a session's local press folder: `pressDrainer`'s, which applies each press with `apply`, and
 * records `refused` for each file it cannot read. `settled` writes the session's summary. It runs after each press is
 * applied and before its taken file is removed, so no other process's summary write can find the press gone with no
 * outcome. It runs again after a drain that took a file, for the files whose outcome no earlier write carried.
 */
export function localPressDrainer(
  files: PressFiles,
  owns: (sessionId: string) => Promise<boolean>,
  apply: ApplyPress,
  record: (sessionId: string, id: string, outcome: LocalPressOutcome) => void,
  settled: (sessionId: string) => Promise<unknown>,
  log: (text: string) => void,
  now = Date.now,
): (folder: string, sessionId: string, found?: PressFound) => Promise<void> {
  const taken = new Set<string>()
  const drain = pressDrainer(
    files,
    owns,
    async (sessionId, file) => {
      taken.add(sessionId)
      return apply(sessionId, file)
    },
    log,
    now,
    (sessionId, id, reason) => {
      taken.add(sessionId)
      record(sessionId, id, { outcome: 'refused', at: now(), reason })
    },
    settled,
  )

  return async (folder, sessionId, found) => {
    await drain(folder, sessionId, found)
    if (!taken.delete(sessionId)) return
    await settled(sessionId)
  }
}

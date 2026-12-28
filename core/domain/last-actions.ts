import type { Closed, LastAction, Session, TurnEnd, Turns } from '../../types'
import { isPrRowId } from './presses'

export function isAwaitingReply(
  last: Pick<LastAction, 'turnsStarted' | 'delivery'> | undefined,
  turns: Turns,
): boolean {
  const pressed = last?.delivery?.state !== 'failed' ? last?.turnsStarted : undefined

  return pressed !== undefined && pressed <= turns.turnsStarted && turns.turnsApplied <= pressed
}

/**
 * `lastActions` with `repliedAt` on each PR hand-off press that a turn started after it, as that turn ends at
 * `endedAt`. The turn ended whether or not it answered, so a press whose turn was interrupted or failed stops waiting
 * too. `repliedAt` never precedes the press. `how` is how the turn ended, when the host can tell.
 */
export function repliedAtTurnEnd(
  lastActions: Record<string, LastAction>,
  turns: Turns,
  endedAt: number,
  how?: TurnEnd['how'],
): Record<string, LastAction> {
  const cutOff = how === 'cancelled' || how === 'failed' ? { isTurnCutOff: true as const } : {}

  return Object.fromEntries(
    Object.entries(lastActions).map(([id, last]) => {
      const isAnswered =
        last.kind === 'handoff' &&
        isPrRowId(id) &&
        last.repliedAt === undefined &&
        last.turnsStarted !== undefined &&
        last.turnsStarted < turns.turnsStarted &&
        isAwaitingReply(last, turns)

      return [id, isAnswered ? { ...last, repliedAt: Math.max(last.at, endedAt), ...cutOff } : last]
    }),
  )
}

export function isHandedOff(
  last: Pick<LastAction, 'kind' | 'turnsStarted' | 'delivery'> | undefined,
  turns: Turns,
): boolean {
  return last?.kind === 'handoff' && isAwaitingReply(last, turns)
}

/**
 * The ids of the closes the person answered in the inbox whose message is still held for Cancel or queued. Nothing the
 * agent reads names their answers until that message arrives, so the agent reads each answer first as the person's own
 * words, which Claude Code's auto mode accepts as their approval and a plugin's note is not. Cancel can still take a held
 * answer back.
 */
export function unsentAnswers(
  closed: readonly Closed[],
  lastActions: Readonly<Record<string, LastAction>>,
): ReadonlySet<string> {
  const isUnsent = (c: Closed) => {
    const last = lastActions[c.id]
    const state = last?.at === c.at ? last.delivery?.state : undefined
    return c.how === 'answered' && (state === 'held' || state === 'queued')
  }

  return new Set(closed.filter(isUnsent).map(c => c.id))
}

/** Whether `last`'s message reads unconfirmed only because its send is still running, on a host that sends at once. */
export function isUnconfirmedSendRunning(last: LastAction, sent: Session['sent']): boolean {
  const { delivery } = last

  return delivery?.state === 'unconfirmed' && sent.some(x => x.deliveryId === delivery.id && x.phase === 'attempting')
}

/**
 * Whether the agent may not have `last`'s message yet. A message that is queued or was not confirmed counts until the
 * inbox has read a later turn, since it may never arrive. A queued one also counts while a turn runs, which it can wait
 * behind.
 */
export function isMessageOnItsWay(last: LastAction, { sent, presence }: Pick<Session, 'sent' | 'presence'>): boolean {
  const state = last.delivery?.state
  if (state === 'queued') return presence.isTurnRunning || isAwaitingReply(last, presence)
  if (state === 'unconfirmed') return isUnconfirmedSendRunning(last, sent) || isAwaitingReply(last, presence)

  return state === 'held'
}

/**
 * The ids of `unsentAnswers`, and of the answers whose send is still running, which the shared question history and a
 * fork leave out. A host that sends at once marks an answer unconfirmed while its send runs. A stop marks an answer
 * Claude Code held unconfirmed too, and the inbox note then lists it, so only the history and a fork wait for that send.
 */
export function answersInFlight(
  closed: readonly Closed[],
  sends: Pick<Session, 'lastActions' | 'sent'>,
): ReadonlySet<string> {
  const unsent = unsentAnswers(closed, sends.lastActions)
  const isSending = (c: Closed) => {
    const last = sends.lastActions[c.id]
    return c.how === 'answered' && last?.at === c.at && isUnconfirmedSendRunning(last, sends.sent)
  }

  return new Set([...unsent, ...closed.filter(isSending).map(c => c.id)])
}

/**
 * When the person last asked again for a review on a PR row whose last press is `last`, or null. A press whose send
 * failed, or whose turn was cut off, does not count. The agent looks for an earlier comment before it posts another.
 */
export function reviewAskedAt(last: LastAction | undefined): number | null {
  const isAsk = last?.action === 'pr-ask-review' && last.kind !== 'local'
  const hasReachedAgent = isAsk && last.delivery?.state !== 'failed' && last.isTurnCutOff !== true

  return hasReachedAgent ? last.at : (last?.reviewAskedAt ?? null)
}

export function isFoldingPress(id: string, last: Pick<LastAction, 'kind' | 'action'> | undefined): boolean {
  return !id.startsWith('pr:') && last?.kind === 'handoff' && last.action !== 'address'
}

/**
 * Whether the row's Fix took its finding off the list. A Fix that failed, or whose message may never have reached the
 * agent, keeps the finding listed, so the person can press it again.
 */
export function isFixSent(last: LastAction | undefined, sent: Session['sent']): last is LastAction {
  if (last?.action !== 'address' || last.isKept || last.delivery?.state === 'failed') return false

  return last.delivery?.state !== 'unconfirmed' || isUnconfirmedSendRunning(last, sent)
}

/** Old stored actions that hand work off, for a last action saved before it said so. */
const HANDOFF_IDS = /^(address|type|step-\d+|thread-address|pr-conflicts|pr-address-all)$/

type Rename = [RegExp, string | ((old: string) => string)]

const PR_RENAMES: Rename[] = [
  [/^address-all-/, 'pr-address-all'],
  [/^resolve-/, 'pr-conflicts'],
]

const THREAD_RENAMES: Rename[] = [
  [/^address-/, 'thread-address'],
  [/^draft-/, 'thread-draft'],
  [/^discuss-/, 'thread-discuss'],
]

const ROW_RENAMES: Rename[] = [
  [/^explain(-|$)/, 'explain'],
  [/^(help-.+-|step-)\d+$/, old => `step-${old.split('-').pop()}`],
  [/^typed$/, 'type'],
  [/^address(-|$)/, 'address'],
  [/^discuss(-|$)/, 'discuss'],
]

/**
 * A last action saved by an earlier build in today's shape, or null when its
 * action no longer records one. The row's key says which table its old action
 * is read with, since `address-` and `discuss-` named both finding and thread actions.
 */
function upgradedLastAction(key: string, old: Omit<LastAction, 'kind'> & { isHandoff?: boolean }): LastAction | null {
  const renames = key.startsWith('pr:') ? PR_RENAMES : key.includes(' thread ') ? THREAD_RENAMES : ROW_RENAMES
  const found = renames.find(([pattern]) => pattern.test(old.action))
  const action = found ? (typeof found[1] === 'function' ? found[1](old.action) : found[1]) : null
  if (action === null) return null
  const { isHandoff, ...kept } = old
  const isHandedOff = isHandoff ?? HANDOFF_IDS.test(action)

  return {
    ...kept,
    kind: isHandedOff ? 'handoff' : 'talk',
    action,
    // Earlier builds saved "Explain sent" or "Sent to Claude to fix"; a last action is now the label pressed.
    text: /^Sent to (Claude|Codex) to /.test(old.text) ? 'Address' : old.text.replace(/ sent$/, ''),
  }
}

/**
 * Converts the last actions an earlier build saved, which have no `kind`, and
 * drops those whose action records nothing now. One that has a `kind` stays as
 * it is, so converting twice changes nothing.
 */
export function upgradeLastActions(saved: Record<string, LastAction>): Record<string, LastAction> {
  return Object.fromEntries(
    Object.entries(saved).flatMap(([key, entry]) => {
      // Earlier builds kept where a removed row stood, and its title, so it showed in place. Nothing reads them now.
      const {
        tab: _tab,
        title: _title,
        index: _index,
        ...last
      } = entry as LastAction & Partial<Record<'tab' | 'title' | 'index', unknown>>
      if ('kind' in last && last.kind) return [[key, last]]
      const upgraded = upgradedLastAction(key, last)
      return upgraded ? [[key, upgraded]] : []
    }),
  )
}

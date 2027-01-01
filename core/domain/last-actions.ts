import type { LastAction, Session, TurnEnd, Turns } from '../../types'
import { GOAL_RESULT_ID } from './goal-result'
import { messagePressOf, withEachPress } from './kept-presses'
import { isPrRowId } from './presses'

export function isAwaitingReply(
  last: Pick<LastAction, 'turnsStarted' | 'delivery'> | undefined,
  turns: Turns,
): boolean {
  const pressed = last?.delivery?.state !== 'failed' ? last?.turnsStarted : undefined

  return pressed !== undefined && pressed <= turns.turnsStarted && turns.turnsApplied <= pressed
}

/**
 * `lastActions` with `repliedAt` on each PR hand-off press, and each press that asked for a stopped server, that a turn
 * started after it, as that turn ends at `endedAt`. The turn ended whether or not it answered, so a press whose turn was interrupted or failed stops waiting
 * too. `repliedAt` never precedes the press. `how` is how the turn ended, when the host can tell.
 */
export function repliedAtTurnEnd(
  lastActions: Record<string, LastAction>,
  turns: Turns,
  endedAt: number,
  how?: TurnEnd['how'],
): Record<string, LastAction> {
  const cutOff = how === 'cancelled' || how === 'failed' ? { isTurnCutOff: true as const } : {}

  const answered = (press: LastAction): LastAction => {
    const isAnswered =
      (press.kind === 'handoff' || press.action === 'start-result') &&
      press.repliedAt === undefined &&
      press.turnsStarted !== undefined &&
      press.turnsStarted < turns.turnsStarted &&
      isAwaitingReply(press, turns)

    return isAnswered ? { ...press, repliedAt: Math.max(press.at, endedAt), ...cutOff } : press
  }

  return Object.fromEntries(
    Object.entries(lastActions).map(([id, last]) => {
      const canWait = isPrRowId(id) || id === GOAL_RESULT_ID
      return [id, canWait ? withEachPress(last, answered) : last]
    }),
  )
}

/** Whether a turn that began after `last` was pressed has ended, whatever became of its message. */
export const isTurnDoneSince = ({ turnsStarted }: Pick<LastAction, 'turnsStarted'>, { turnsApplied }: Turns): boolean =>
  turnsStarted === undefined || turnsApplied > turnsStarted

export function isHandedOff(
  last: Pick<LastAction, 'kind' | 'turnsStarted' | 'delivery'> | undefined,
  turns: Turns,
): boolean {
  return last?.kind === 'handoff' && isAwaitingReply(last, turns)
}

/** Whether `last`'s message reads unconfirmed only because its send is still running, on a host that sends at once. */
export function isUnconfirmedSendRunning(last: LastAction, sent: Session['sent']): boolean {
  const { delivery } = last

  return delivery?.state === 'unconfirmed' && sent.some(x => x.deliveryId === delivery.id && x.phase === 'attempting')
}

/** Whether `last`'s message was refused, or its send ended and nothing says the agent got it. */
export function isSendLost(last: LastAction, sent: Session['sent']): boolean {
  const state = last.delivery?.state

  return state === 'failed' || (state === 'unconfirmed' && !isUnconfirmedSendRunning(last, sent))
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
 * When the person last asked again for a review on a PR row whose last press is `last`, or null. A press whose send
 * failed, or whose turn was cut off, does not count, also when a later press copied its time before it failed. The agent
 * looks for an earlier comment before it posts another.
 */
export function reviewAskedAt(last: LastAction | undefined): number | null {
  const ask = messagePressOf(last, 'pr-ask-review')
  const hasReachedAgent = ask !== undefined && ask.delivery?.state !== 'failed' && ask.isTurnCutOff !== true
  if (hasReachedAgent) return ask.at
  const copied = last?.reviewAskedAt ?? null

  return copied === ask?.at ? null : copied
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

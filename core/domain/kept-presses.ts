import type { LastAction, LocalResult } from '../../types'
import { isReplyAction } from './presses'

/**
 * Each press a row's last action holds, newest first and each by itself: the open, copy or re-run over its message, the
 * message, and the earlier presses it keeps. `earlierPresses` says which those are.
 */
export function pressesOf(last: LastAction | undefined): LastAction[] {
  if (last === undefined) return []
  const { earlierPresses = [], result, ...own } = last
  const local: LastAction[] = result
    ? [{ kind: 'local', action: result.action ?? own.action, text: own.text, at: result.at, result }]
    : []
  const message = own.kind === 'local' ? [] : [own]
  const startedOrEndedAt = (press: LastAction) => press.result?.at ?? press.at

  return [...local, ...message, ...earlierPresses.toReversed()].toSorted(
    (a, b) => startedOrEndedAt(b) - startedOrEndedAt(a),
  )
}

export const isMessagePress = (press: LastAction): boolean => press.kind !== 'local'

/** The row's latest press of `action` that sent the agent a message or holds one. */
export const messagePressOf = (last: LastAction | undefined, action: string): LastAction | undefined =>
  pressesOf(last).find(press => press.action === action && isMessagePress(press))

/** The row's latest press that handed work off. */
export const handOffPressOf = (last: LastAction | undefined): LastAction | undefined =>
  pressesOf(last).find(press => press.kind === 'handoff')

export const isFailedPress = ({ delivery, result }: LastAction): boolean =>
  delivery?.state === 'failed' || result?.state === 'failed'

/** `press` without what a row keeps once, whichever press is its last. */
function byItself(press: LastAction): LastAction {
  const { explanation: _shown, reviewAskedAt: _asked, earlierSends: _sends, priorReply: _reply, ...own } = press

  return own
}

/**
 * What a new press of `action` keeps of the presses on its row, oldest first. The new press replaces the earlier one of
 * its action, and an open, copy or re-run replaces only another of those. A press that failed goes with the next message
 * the person sends, since its row said so. A Mark and a reply never stay: `earlierSends` and `priorReply` follow a reply.
 */
export function pressesToKeep(
  previous: LastAction | undefined,
  { kind, action }: Pick<LastAction, 'kind' | 'action'>,
): LastAction[] {
  const isNewLocal = kind === 'local'
  const isReplaced = (press: LastAction) => press.action === action && (!isNewLocal || press.kind === 'local')
  const isOver = (press: LastAction) => isFailedPress(press) && (!isNewLocal || press.kind === 'local')
  const canStay = (press: LastAction) => press.kind !== 'mark' && !isReplyAction(press.action)

  return pressesOf(previous)
    .filter(press => canStay(press) && !isReplaced(press) && !isOver(press))
    .map(byItself)
    .toReversed()
}

export const keptOn = (presses: LastAction[]): Pick<LastAction, 'earlierPresses'> =>
  presses.length > 0 ? { earlierPresses: presses } : {}

/** `last` without a press that sent its row with the rest of the pull request, whose own row says how that press went. */
export const withoutPrSends = (last: LastAction | undefined): LastAction | undefined =>
  pressesOf(last).some(press => press.isWithPr)
    ? lastOfKept(
        pressesOf(last)
          .filter(press => !press.isWithPr)
          .toReversed(),
      )
    : last

/** The row's last action once its latest press is taken back: the newest message among `presses`, over the others. */
export function lastOfKept(presses: LastAction[] = []): LastAction | undefined {
  const newest = presses.findLast(isMessagePress) ?? presses.at(-1)

  return newest && { ...newest, ...keptOn(presses.filter(press => press !== newest)) }
}

/** `last` without the open, copy, re-run or read of each result `isGone` picks, or `last` itself when it picks none. */
export function withoutResults(last: LastAction, isGone: (result: LocalResult) => boolean): LastAction {
  const { result, earlierPresses = [], ...own } = last
  const isTopGone = result !== undefined && isGone(result)
  const kept = earlierPresses.filter(press => press.result === undefined || !isGone(press.result))
  if (!isTopGone && kept.length === earlierPresses.length) return last

  return { ...own, ...(result && !isTopGone ? { result } : {}), ...keptOn(kept) }
}

/** `last` with `change` made to it and to each earlier press it keeps, or `last` itself when nothing changed. */
export function withEachPress(last: LastAction, change: (press: LastAction) => LastAction): LastAction {
  const own = change(last)
  const earlier = last.earlierPresses?.map(change)
  const isKeptSame = !earlier?.some((press, n) => press !== last.earlierPresses?.[n])

  return isKeptSame ? own : { ...own, earlierPresses: earlier }
}

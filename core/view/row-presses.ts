import type { LastAction } from '../../types'
import { isFailedPress, isMessagePress, pressesOf } from '../domain/kept-presses'
import { isReplyAction } from '../domain/presses'
import { isPressOut, pressStatus } from './feedback'
import type { Feedback, PressState } from './feedback'
import { PR_READ_WAIT_MS } from './timing'

/**
 * What a row's buttons read of its presses, each by its action's id as `actionId` makes it. `pressing` are the actions
 * whose press is out. `out` are those whose button draws dim and ignores another press: a press that reads Not
 * confirmed does not, since pressing again is how the person resends a message that may be lost, and a reply never does,
 * since each one sends new words. `again` are the actions whose button reads "… again". `sent` is the message a retry
 * repeats: the latest that failed, else the latest.
 */
export type RowPresses = {
  last: LastAction | undefined
  sent: LastAction | undefined
  pressing: readonly string[]
  out: readonly string[]
  again: readonly string[]
}

export const NO_PRESSES: RowPresses = { last: undefined, sent: undefined, pressing: [], out: [], again: [] }

/** When a fetch last read the PR the row belongs to, and when the agent last recorded the row's question. */
type RowRead = { fetchedAt?: number; reportedAt?: number }

/**
 * Whether the PR view predates the end of the turn that followed a hand-off press on the row: no fetch has read the PR
 * since the agent worked on it. A PR view saved before the inbox kept `fetchedAt` has no time to compare, so it counts
 * as read.
 */
export function isViewBeforeReply(last: LastAction | undefined, fetchedAt: number | undefined): boolean {
  return pressesOf(last).some(
    ({ repliedAt }) => repliedAt !== undefined && fetchedAt !== undefined && fetchedAt <= repliedAt,
  )
}

/**
 * A hand-off press whose turn ended, whose PR no fetch has read since: the PR may still show the problem the agent
 * fixed. Its button stays out, without "again", until that fetch, or until `PR_READ_WAIT_MS` after the turn ended,
 * since a host with no PRs tab open fetches none.
 */
const isAwaitingFreshRead = (press: LastAction, fetchedAt: number | undefined, now: number): boolean =>
  press.repliedAt !== undefined && isViewBeforeReply(press, fetchedAt) && now - press.repliedAt < PR_READ_WAIT_MS

/**
 * Each press on the row stays out until its own work ends, whatever was pressed after it. A first press gains "again"
 * only once it settles, so its button keeps its width while the press is out. A repeat press keeps "again" throughout.
 * An answer's button names what it sends, so it never reads "again".
 */
export function rowPresses(
  id: string,
  last: LastAction | undefined,
  { turns, now }: Pick<PressState, 'turns' | 'now'>,
  { fetchedAt, reportedAt }: RowRead = {},
): RowPresses {
  const presses = pressesOf(last).map(press => {
    const f = pressStatus(id, press, turns, now, reportedAt)
    const isPressing = isPressOut(f) || isAwaitingFreshRead(press, fetchedAt, now)
    const isRepeatable = f?.is === 'unconfirmed' || isReplyAction(press.action)

    return { press, isPressing, isOut: isPressing && !isRepeatable }
  })
  const messages = presses.filter(({ press }) => isMessagePress(press))
  const actionsOf = (some: typeof presses) => some.map(({ press }) => press.action)

  return {
    last,
    sent: (messages.find(({ press }) => isFailedPress(press)) ?? messages[0])?.press,
    pressing: actionsOf(presses.filter(p => p.isPressing)),
    out: actionsOf(presses.filter(p => p.isOut)),
    again: actionsOf(
      messages.filter(
        ({ press, isPressing }) =>
          press.action !== 'answer' && !isFailedPress(press) && (!isPressing || press.isRepeat === true),
      ),
    ),
  }
}

/**
 * What the row's press of `action` says, whatever was pressed after it: its read or open while that runs or since it
 * failed, else its message. A read of the PR since then clears a failed read or open.
 */
export function actionStatus(
  id: string,
  last: LastAction | undefined,
  action: string,
  { turns, now }: Pick<PressState, 'turns' | 'now'>,
  fetchedAt = 0,
): Feedback | null {
  const isPast = ({ result }: LastAction) =>
    result?.state === 'done' || (result?.state === 'failed' && fetchedAt > result.at)
  const press = pressesOf(last).find(p => p.action === action && !isPast(p))

  return press ? pressStatus(id, press, turns, now) : null
}

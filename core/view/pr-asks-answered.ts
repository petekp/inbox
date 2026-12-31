// The questions about a pull request that the person answered: one whose answer is still on its way, and what a No to one
// stands for.

import type { Closed, Item, Ledger, Session } from '../../types'
import { closedAnswers } from '../domain/closed-answers'
import { pressesOf } from '../domain/kept-presses'
import { isMessageOnItsWay } from '../domain/last-actions'
import { sessionPrs } from '../domain/pr-fetch'
import { isAboutPr, mayStillStand, needsAskedIn } from '../domain/pr-ask'
import { isReplyAction } from '../domain/presses'

type AskSession = Pick<Session, 'ledger' | 'lastActions' | 'sent' | 'presence' | 'prViews' | 'place'>

const isAgentQuestion = ({ item }: Closed): boolean => item?.kind === 'question' && item.prAsk === undefined

/** The questions whose answer or reply the agent may not have yet, so it still waits to act on them. */
export function questionsOnTheirWay(s: AskSession): Item[] {
  const isOnItsWay = ({ id }: Closed) =>
    pressesOf(s.lastActions[id]).some(
      press => (press.action === 'answer' || isReplyAction(press.action)) && isMessageOnItsWay(press, s),
    )

  return s.ledger.closed.flatMap(c => (c.item && isAgentQuestion(c) && isOnItsWay(c) ? [c.item] : []))
}

const NO =
  /^\W*(?:no|nope|not|don['’]?t|do not|leave|skip|ignore|later|never)\b(?! (?:problem|worries|objection|preference))/i

/** `ledger` with what each No to a question about a pull request stands for, as far as it may still stand. */
export function withDeclinedNeeds(s: AskSession): Ledger {
  const { ledger, prViews } = s
  const views = Object.values(prViews.views)
  if (views.length === 0 || !ledger.closed.some(isAgentQuestion)) return ledger
  const { repo } = sessionPrs(s)
  const { replies } = closedAnswers(ledger.closed, s.lastActions)
  const isNo = (c: Closed) => c.how === 'dismissed' || (c.how === 'answered' && NO.test(replies.get(c.id) ?? c.outcome))
  let isChanged = false
  const closed = ledger.closed.map(c => {
    const { item, declinedNeeds: before, ...rest } = c
    if (!item || !isAgentQuestion(c) || (before === undefined && !isNo(c))) return c
    if (!isNo(c)) {
      isChanged = true

      return { ...rest, item }
    }
    const added = views.flatMap(pr => {
      const had = before?.[pr.ref]
      const needs = had?.filter(need => mayStillStand(pr, need))
      if (had && needs?.length === had.length) return []
      if (needs) return [[pr.ref, needs] as const]
      const isReadSince = (pr.fetchedAt ?? 0) > (item.at ?? 0)
      const isAbout = isReadSince && isAboutPr(item, pr.ref, repo, ledger.overview)

      return isAbout ? [[pr.ref, needsAskedIn(item, pr)] as const] : []
    })
    if (added.length === 0) return c
    isChanged = true

    return { ...c, declinedNeeds: { ...before, ...Object.fromEntries(added) } }
  })

  return isChanged ? { ...ledger, closed } : ledger
}

/** What the person said No to of the pull request `ref` since `since`, when they last handed it all to the agent. */
export const declinedOf = ({ closed }: Pick<Ledger, 'closed'>, ref: string, since: number): string[] =>
  closed.flatMap(c => (c.at > since ? (c.declinedNeeds?.[ref] ?? []) : []))

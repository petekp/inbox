import { isQuestionBack, repeatedBelow, sameAsk } from '../domain/ask-match'
import type { AskBelow } from '../domain/ask-match'
import type { AnswerDoc } from '../domain/earlier-answers'
import { agentClosedAsk, answerAgentClose, closeByAgent, reopenItem } from '../domain/ledger-close'
import type { DelegateSession } from '../remote/hc-terminals'
import type { Host } from '../domain/model-text'
import { delegateRoute, openLines } from '../domain/inbox-text'
import { plainAsk } from '../domain/plain-text'
import { withPointsTold } from '../domain/point-sends'
import { missingText } from '../domain/question-checks'
import { CLOSE_LIMITS, tooLongText } from '../domain/field-limits'
import { orderDescription, orderPrs } from './order-prs-tool'
import { milestonesDescription, setMilestones } from './set-milestones-tool'
import { type ToolAnswer, trimmed, unchanged } from './tool-answer'
import { CLOSE_SCHEMA, MILESTONES_SCHEMA, ORDER_SCHEMA, RECORD_SCHEMA } from '../domain/tool-schemas'
import { recordById, reopenClosedItem } from './record-by-id'
import type { ByIdCall } from './record-by-id'
import { closeIdText, closedHow, recordItem, repeatedBelowRefusal } from './record-tool'
import { closedAnswers } from '../domain/closed-answers'
import type { ClosedAnswers } from '../domain/closed-answers'
import { NO_TOOL_FILES } from '../domain/tool-files'
import type { ToolFiles } from '../domain/tool-files'
import type { Closed, ClosedFinding, Item, LastAction, Ledger, PrViews, Session, ToolFields } from '../../types'

const NAME_BY_CONTENT = 'Name it by what it says, never by its id.'

function recordDescription(host: Host): string {
  return `Record something the user must see in ${host.surface}. Ask a question or task in your reply as well. Use it in the turn you raise it, once for each thing. When the "inbox:" text says this is a delegate session, record only findings, and send questions and tasks where it says.
- question: a decision, approval or piece of information only the user has, which you need before you go on. Give the likely answers as options the user can pick in one press, and rec with why when you recommend one. This includes an act you hold until they say so, such as "say when you want this merged". When they must judge several things of one kind one by one, such as design rules, give each as one of its points instead of options. An act you hold, such as a merge, is never a point, nor is a choice between answers or another subject: ask each as its own question. Ask about a whole plan once, with options. A question you can offer no answers to, such as what they saw, goes in your reply only.
- task: a step only the user can do, such as signing in or running a command with their password. Put the commands, files and links in steps. When it is a check whose outcome you need, such as whether a fix works on their screen, give the outcomes they can report as options, with no rec. A task you only need done, such as a sign-in, gets none: the user marks it done. A step your own tools can take is not a task: take it, or, when it needs their OK, ask for it as a question.
- finding: something outside the current task that deserves their attention. It waits in ${host.findingsIn} until it is closed, and the user can ask you to address it or discuss it. Record what a careful senior engineer would flag to a teammate, once you have checked it. Unless it is a workaround or a part of your change you could not check, name it in your reply in one sentence of 20 words or fewer, such as "Also noted: log rotation never deletes old files.", and say nothing else about it in your reply. In detail, say why it matters, then what you would do and where, in at most 25 words. The user reads it under the title. When they ask for the fix, you may have only the title, these words and path to go on. Leave out style nits, a PR's checks, conflicts, review threads or readiness, which ${host.prsIn} shows, anything the user already decided, todos or ideas the user mentioned, problems in your own change, progress, and anything only the user can do or decide: handle those in your reply, or record them as a question or task.
Do not record rhetorical questions, offers to continue when continuing is the default, FYIs, or invitations to look at finished work that need no answer. When you finish something the user can open, give it to ${host.milestonesTool} instead.`
}

const CLOSE_DESCRIPTION = `Close an open item or finding by its id, such as i35 or f12, as listed in the latest "inbox:" text beside the user's prompt. Pass the user's answer when their message answered it, and a reason otherwise.`

const AGENT_TOOLS = ['record', 'close', 'order_prs', 'set_milestones'] as const

export type AgentTool = (typeof AGENT_TOOLS)[number]

/** The tools the agent calls. A host registers these through its own API and answers each call with `toolAnswer`. */
export function agentTools(
  host: Host,
): { name: AgentTool; description: string; inputSchema: Record<string, unknown> }[] {
  return [
    { name: 'record', description: recordDescription(host), inputSchema: RECORD_SCHEMA },
    { name: 'close', description: CLOSE_DESCRIPTION, inputSchema: CLOSE_SCHEMA },
    { name: 'order_prs', description: orderDescription(host), inputSchema: ORDER_SCHEMA },
    { name: 'set_milestones', description: milestonesDescription(host), inputSchema: MILESTONES_SCHEMA },
  ]
}

export function isAgentTool(name: string): name is AgentTool {
  return (AGENT_TOOLS as readonly string[]).includes(name)
}

/**
 * The person's latest press on each row, the messages sent, and when the running turn started, or null when the host did
 * not say. Without `sent`, no message counts as under way.
 */
type Presses = { lastActions: Record<string, LastAction>; sent?: Session['sent']; turnStartedAt: number | null }

/**
 * Why a delegate session's question or task is not recorded, and where it goes instead: where its brief says, else to
 * the session that started it, which asks the person.
 */
function delegateRefusal(delegate: DelegateSession): string {
  const route = delegate.brief
    ? `Put this one where your brief, ${delegate.brief}, says.`
    : `Send this one to ${delegateRoute(delegate)}. That session asks the user what only they can decide.`

  return `Not recorded: this is a delegate session, so the user's inbox does not take its questions or tasks. ${route} Findings are still recorded.`
}

/**
 * The answer to a call of one of `agentTools`. `fields` are the input fields of the tools the agent has, which can be
 * an older build's, so the answer never asks for a field the agent cannot send. In a delegate session, `record` refuses
 * a question or a task as `delegateRefusal` says. `earlier` are the person's earlier answers most like the question a
 * `record` call asks, as `core/runtime/history-store.ts:recordMatches` finds them, which the answer lists after a new question.
 * `below` are the open asks of the sessions under this one, as `core/remote/asks-below.ts:asksBelowReader` reads them. `record`
 * refuses a question or task that repeats one of them, as `repeatedBelowRefusal` says. `files` are what
 * the host found on this computer for a `record` or `set_milestones` call.
 */
export function toolAnswer(
  host: Host,
  ledger: Ledger,
  prViews: Pick<PrViews, 'views' | 'branchRef'>,
  tool: AgentTool,
  input: Record<string, unknown>,
  now: number,
  presses: Presses,
  fields: ToolFields,
  delegate: DelegateSession | null,
  earlier: readonly AnswerDoc[] = [],
  below: readonly AskBelow[] = [],
  files: ToolFiles = NO_TOOL_FILES,
): ToolAnswer {
  const answers = closedAnswers(ledger.closed, presses.lastActions)
  switch (tool) {
    case 'record': {
      const isAsk = isAskRecord(input, ledger)
      if (delegate && isAsk) return unchanged(ledger, delegateRefusal(delegate))
      if (trimmed(input.id) !== '') {
        const call = { host, raw: input, now, fields, files, below, answers }
        const left = delegate ? null : recordPointsLeft(ledger, call, presses)
        return left ?? recordById(host, ledger, input, now, fields, files, below, answers)
      }
      const repeated = isAsk ? repeatedBelow(below, plainAsk(trimmed(input.ask))) : undefined
      if (repeated) return unchanged(ledger, repeatedBelowRefusal(repeated))

      return (
        recordAfterCompare(host, ledger, input, now, presses, fields, files, answers) ??
        recordAfterOwnClose(host, ledger, input, now, presses, fields, files, answers) ??
        recordItem(host, ledger, input, now, fields, earlier, undefined, files, answers)
      )
    }
    case 'close':
      return recordClose(host, ledger, input, now, presses)
    case 'order_prs':
      return orderPrs(host, ledger, input, now, presses.lastActions, prViews)
    case 'set_milestones':
      return setMilestones(host, ledger, input, now, prViews, files)
  }
}

/** The id a call names, without the brackets some agents put around it. */
const idOf = (input: Record<string, unknown>) => trimmed(input.id).replace(/^\[|\]$/g, '')

/**
 * Whether a `record` call asks a question or task: by its kind, by the id of an open one, whatever kind it gives, or by
 * the id of one the user dismissed, which it opens again unless it notes a finding in its place. By the id of a finding,
 * only a dismissed one can be asked as a question or task.
 */
function isAskRecord(input: Record<string, unknown>, ledger: Ledger): boolean {
  const id = idOf(input)
  const isAskKind = input.kind === 'question' || input.kind === 'task'
  if (id === '') return isAskKind
  const isDismissed = (c: Closed | ClosedFinding) => c.id === id && c.how === 'dismissed'
  const isReopenedAsk = input.kind !== 'finding' && ledger.closed.some(isDismissed)
  const isAskById = ledger.items.some(i => i.id === id) || isReopenedAsk

  return isAskById || (isAskKind && ledger.closedFindings.some(isDismissed))
}

/**
 * Why a change the user sees now was not saved: the store was full, another process held its lock through every
 * retry, or the conversation's saved copy could not be read.
 */
export type SaveFailure = 'full' | 'locked' | 'unreadable'

/** What follows an answer whose change the user sees now, when it was not saved. */
export const NOT_SAVED: Record<SaveFailure, string> = {
  full: "Not saved: the inbox's store is full, so this change is lost if this session restarts.",
  locked: "Not saved: another process held the inbox's store, so this change is lost if this session restarts.",
  unreadable: "Not saved: the inbox could not read this conversation's saved copy, so this change may be lost.",
}

/** Whether `at` falls in the running turn, after the person's Compare press on `id`. */
function isAfterCompareThisTurn(id: string, at: number, presses: Presses): boolean {
  const last = presses.lastActions[id]

  return last?.action === 'compare' && at >= Math.max(last.at, presses.turnStartedAt ?? last.at)
}

/**
 * Whether the agent recorded `id` again this turn, after the person pressed Compare on it. That record updated the open
 * question, so a close with a reason would only replace it with a copy.
 */
function isRecordedAfterCompare(ledger: Ledger, id: string, presses: Presses): boolean {
  const item = ledger.items.find(i => i.id === id)
  if (item?.kind !== 'question' || item.reportedAt === undefined) return false

  return isAfterCompareThisTurn(id, item.reportedAt, presses)
}

function recordReopened(
  host: Host,
  ledger: Ledger,
  closedId: string,
  input: Record<string, unknown>,
  now: number,
  fields: ToolFields,
  files: ToolFiles,
  answers: ClosedAnswers,
  reopenResult?: (id: string, item: Item, leftOut: string, changes: string[]) => string,
): ToolAnswer | null {
  const r = recordItem(host, reopenItem(ledger, closedId), input, now, fields, [], reopenResult, files, answers)
  const reopened = r.ledger.items.find(i => i.id === closedId && i.reportedAt === now)

  return reopened ? r : null
}

/**
 * A record of a question the agent closed with a reason this turn, after the person pressed Compare on it. The question
 * reopens and the record updates it, as when the close comes after the record. Null when no such question matches.
 */
function recordAfterCompare(
  host: Host,
  ledger: Ledger,
  input: Record<string, unknown>,
  now: number,
  presses: Presses,
  fields: ToolFields,
  files: ToolFiles,
  answers: ClosedAnswers,
): ToolAnswer | null {
  const isClosedAfterCompare = (c: Closed) =>
    c.how === 'claude' && c.kind === 'question' && isAfterCompareThisTurn(c.id, c.at, presses)
  const closed = ledger.closed.findLast(isClosedAfterCompare)

  return closed ? recordReopened(host, ledger, closed.id, input, now, fields, files, answers) : null
}

/**
 * A record that repeats a question or task the agent closed with an answer during the running turn. The row reopens
 * and the record updates it, so the agent can take back a close it made by mistake. The record must ask it in the same
 * words and kind, as an answered question repeats in `repeatsSettled`: a new question about the same subject, such as "Where is
 * the product API code?" after "Which cache should the product API use?", is a new row. A row the person answered, or
 * the agent closed before this turn, stays closed. Null when no such row matches.
 */
function recordAfterOwnClose(
  host: Host,
  ledger: Ledger,
  input: Record<string, unknown>,
  now: number,
  presses: Presses,
  fields: ToolFields,
  files: ToolFiles,
  answers: ClosedAnswers,
): ToolAnswer | null {
  const { turnStartedAt } = presses
  if (turnStartedAt === null) return null
  const ask = plainAsk(trimmed(input.ask))
  const isRepeatOfOwnCloseThisTurn = (c: Closed) =>
    c.closedBy === 'agent' &&
    c.how === 'answered' &&
    c.at >= turnStartedAt &&
    c.kind === input.kind &&
    sameAsk(c.ask, ask)
  for (const closed of ledger.closed.filter(isRepeatOfOwnCloseThisTurn).toReversed()) {
    const r = recordReopened(
      host,
      ledger,
      closed.id,
      input,
      now,
      fields,
      files,
      answers,
      (id, reopened, leftOut, changes) =>
        `Reopened: you closed it earlier in this turn. The user sees it in ${host.surface} again. This record ${changes.length > 0 ? changes.join(' and ') : 'changed none of its fields'}.` +
        closeIdText(id) +
        leftOut +
        missingText(reopened, fields.record),
    )
    if (r) return r
  }

  return null
}

/**
 * A record by id that gives what is left of a question with points, after the agent closed that question earlier in the
 * running turn. The guidance has the agent close what a message answers before other work, and it can take answers to
 * some points for the whole answer. The question opens again with the record's fields. Null when the record names no such
 * question, or the person answered it since.
 */
function recordPointsLeft(ledger: Ledger, call: ByIdCall, { turnStartedAt }: Presses): ToolAnswer | null {
  const { raw, answers } = call
  const id = idOf(raw)
  const closed = ledger.closed.findLast(c => c.id === id)
  const hasSome = (field: unknown) => Array.isArray(field) && field.length > 0
  const givesWhatIsLeft = raw.kind !== 'finding' && (hasSome(raw.points) || hasSome(raw.options))
  const isAnsweredSince = answers.replies.has(id) || answers.unsent.has(id)
  if (!closed?.item?.points || !givesWhatIsLeft || isAnsweredSince) return null
  const isClosedByAgent = closed.how === 'claude' || (closed.how === 'answered' && closed.closedBy === 'agent')
  const isClosedThisTurn = turnStartedAt !== null && closed.at >= turnStartedAt

  return isClosedByAgent && isClosedThisTurn ? reopenClosedItem(ledger, closed, call) : null
}

export function recordClose(
  host: Host,
  ledger: Ledger,
  input: Record<string, unknown>,
  now: number,
  presses: Presses,
): ToolAnswer {
  const id = idOf(input)
  const answer = trimmed(input.answer)
  const reason = trimmed(input.reason)
  if (id === '' || (answer === '' && reason === ''))
    return unchanged(ledger, "Not closed: give the id, and the user's answer or a reason.")
  const tooLong = tooLongText(input, CLOSE_LIMITS, [answer ? 'answer' : 'reason'])
  if (tooLong) return unchanged(ledger, `Not closed: ${tooLong}`)
  if (answer === '' && isRecordedAfterCompare(ledger, id, presses))
    return unchanged(ledger, 'Not closed: your record updated this question, and it stays open for the user.')
  const item = ledger.items.find(i => i.id === id)
  const lateAsk = item || answer === '' ? null : agentClosedAsk(ledger, id)
  const askedBackItem = item ?? lateAsk
  const isAskedBack = askedBackItem != null && answer !== '' && isQuestionBack(answer)
  if (isAskedBack) {
    const isTask = askedBackItem.kind === 'task'
    const askedBack = isTask ? 'asked a question back about this task' : 'asked a question back'
    const outcome = lateAsk ? 'it keeps your earlier reason' : 'it stays open'
    const next = isTask ? 'close the task once they do it' : 'close it when they decide'

    return unchanged(
      ledger,
      `Not closed: the user ${askedBack}, so ${outcome}. Answer them in your reply, and ${next}.`,
    )
  }
  const asked = [(item ?? lateAsk)?.ask ?? '', ...((item ?? lateAsk?.item)?.options ?? [])].join(' ')
  const isDecisionToKeepOpen = answer !== '' && ABOUT_OPEN_OR_CLOSE.test(asked)
  if (!isDecisionToKeepOpen && STAYS_OPEN.test(answer || reason))
    return unchanged(
      ledger,
      `Not closed: the ${answer ? 'answer' : 'reason'} says it stays open. To keep it open, make no close call.`,
    )
  const r = closeByAgent(host, ledger, id, answer ? { answer } : { reason }, now)
  if (r.closed && 'item' in r.closed)
    return {
      ledger: r.ledger,
      result: `Closed "${r.closed.item.ask}". The user sees it in ${host.surface} with its outcome. ${NAME_BY_CONTENT}`,
      personLine: `Closed: ${r.closed.item.ask}`,
    }
  if (r.closed)
    return {
      ledger: r.ledger,
      result: `Closed the finding "${r.closed.finding.title}". ${NAME_BY_CONTENT}`,
      personLine: `Closed: ${r.closed.finding.title}`,
    }
  const answeredLater = answer ? answerAgentClose(ledger, id, answer, now) : null
  if (answeredLater)
    return {
      ledger: answeredLater.ledger,
      result: `Closed "${answeredLater.closed.ask}" with the user's answer, in place of your earlier reason. ${NAME_BY_CONTENT}`,
      personLine: `Closed: ${answeredLater.closed.ask}`,
    }
  const earlier = [...ledger.closed, ...ledger.closedFindings].findLast(c => c.id === id)
  if (earlier)
    return unchanged(
      ledger,
      `Already closed: ${closedHow(earlier, closedAnswers(ledger.closed, presses.lastActions))}.`,
    )

  return unchanged(
    ledger,
    [
      `Not closed: no open item or finding has the id ${id}.`,
      ...openLines(withPointsTold(ledger, { lastActions: presses.lastActions, sent: presses.sent ?? [] })),
    ].join('\n'),
  )
}

/**
 * A close answer or reason that says the row stays open, such as "kept open", which would close it by mistake. An answer
 * to an ask about opening or closing something, such as "Keep it open for now" to "Close GitHub issue 12?", is the
 * person's decision.
 */
const STAYS_OPEN =
  /^\W*(?:(?:it|this|that|i|we|the (?:question|task|finding|row))(?:['’](?:s|ll|m|ve)|\s+(?:is|was|has|will|am))?\s+)?(?:kept|keep(?:ing)?|leav(?:e|ing)|left|stays?|still|remains?|been\s+(?:kept|left))(?:\s+(?:it|this|that))?\s+open(?:\s+(?:for now|until\b[^;.]*))?\W*$/i

/** An ask, or one of its options, about opening or closing something. */
const ABOUT_OPEN_OR_CLOSE = /\b(?:re)?open(?:s|ed|ing)?\b|\bclos(?:e|es|ed|ing)\b/i

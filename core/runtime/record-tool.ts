// The answer to a `record` call that names no id: a new question, task or finding, or one already open.

import { rewordedQuestion } from '../domain/ask-match'
import type { AskBelow } from '../domain/ask-match'
import { NO_CLOSED_ANSWERS } from '../domain/closed-answers'
import type { ClosedAnswers } from '../domain/closed-answers'
import type { AnswerDoc } from '../domain/earlier-answers'
import { CLOSE_ID_RULE } from '../domain/inbox-text'
import { findingsPastCap, recordedPastCap } from '../domain/ledger-expiry'
import { addAgentItem, addFinding } from '../domain/ledger-update'
import type { Host } from '../domain/model-text'
import { previewsLeftOutText } from '../domain/option-previews'
import { bodyChanges, commandStepProblem, missingText, questionBody, withBody } from '../domain/question-checks'
import { picturesLeftOutText } from '../domain/point-pictures'
import { choicesOf } from '../domain/question-points'
import { NO_RECORD_FILES } from '../domain/record-files'
import type { RecordFiles } from '../domain/record-files'
import {
  fieldList,
  ignoredText,
  instructionsText,
  readRecordInput,
  refusalText,
  stepsLeftOutText,
} from '../domain/record-input'
import { earlierAnswersText } from '../domain/record-matches'
import { updatedFinding, withInstructions, withPoints } from '../domain/record-update'
import { withRecordedHelps } from '../domain/reply-parse'
import { type ToolAnswer, trimmed, unchanged } from './tool-answer'
import type { Closed, ClosedFinding, Item, Ledger, Point, ToolFields } from '../../types'

/** What the record answer adds when more recorded items are open than `recordedPastCap` allows, since none expire. */
function pastCapText(count: number | null): string {
  return count === null
    ? ''
    : ` You have ${count} recorded questions and tasks open. Close each one the work has settled, with a reason.`
}

/** What the record answer adds when more findings are open than `findingsPastCap` allows, since none expire. */
function findingsPastCapText(count: number | null): string {
  return count === null
    ? ''
    : ` You have ${count} findings open. Close each one that is fixed or no longer matters, with a reason.`
}

/** The id to close a new row by, which the inbox text beside the user's prompt lists only from the next turn. */
export function closeIdText(id: string): string {
  return ` Its close id is ${id}. ${CLOSE_ID_RULE}`
}

/**
 * How `c` closed, as the agent may read it. An answer in `answers.unsent` is not named: the agent reads it first as the
 * person's own message, if it arrives. A reply in `answers.replies` takes the place of the outcome.
 */
export function closedHow(c: Pick<Closed, 'id' | 'how' | 'outcome'>, answers: ClosedAnswers): string {
  switch (answers.unsent.get(c.id)) {
    case 'coming':
      return 'the user is answering it in the inbox, and their answer reaches you as their own message'
    case 'refused':
      return "the user's latest reply did not reach you"
    case 'unconfirmed':
      return "the user's latest reply may not have reached you"
  }
  const reply = answers.replies.get(c.id)
  if (reply !== undefined) return `the user answered it (${reply})`
  switch (c.how) {
    case 'answered':
      return `the user answered it (${c.outcome})`
    case 'done':
      return 'the user marked it done'
    case 'dismissed':
      return 'the user dismissed it'
    case 'expired':
      return 'it expired'
    case 'claude':
      return 'you closed it earlier'
    case 'update':
      return `the inbox closed it (${c.outcome})`
  }
}

/** Why a question or task that a session under this one already has open is not recorded again. */
export function repeatedBelowRefusal(open: AskBelow): string {
  return `Not recorded: ${open.tab} (${open.terminal}) already has this open: "${open.ask}". Name that tab in your reply.`
}

/** What `record` answers for an item the user answered or did, which it refuses to record again. */
export const ASK_SETTLED_IN_REPLY = 'Do not record it again. If they bring it up, ask it in your reply.'

/**
 * Why a record that raises a question, task or finding the user dismissed is refused, and how to bring that one back.
 * `fields` are the ones the agent can send: an older session's `record` takes no id.
 */
function dismissedRefusal(id: string, fields: ToolFields): string {
  const refusal = 'Not recorded: the user dismissed it.'

  return fields.record.includes('id')
    ? `${refusal} If they ask for it back, record it again with id ${id}.`
    : `${refusal} ${ASK_SETTLED_IN_REPLY}`
}

/** Why a question or task that repeats a closed item, or raises a finding the user dismissed, is not recorded. */
export function settledRefusal(record: Closed | ClosedFinding, answers: ClosedAnswers, fields: ToolFields): string {
  return record.how === 'dismissed'
    ? dismissedRefusal(record.id, fields)
    : `Not recorded: ${closedHow(record, answers)}. ${ASK_SETTLED_IN_REPLY}`
}

/** What an answer says when `rec` named its option some other way than by its text. */
export function readRecText(option: string | null): string {
  return option === null ? '' : ` Its recommendation is "${option}".`
}

/** Whether a record that names no id may give `item` points: a dialog's question is answered in the dialog, and a task has none. */
function takesPoints(item: Item): boolean {
  return item.kind === 'question' && !item.dialog
}

/**
 * What an "Already open" answer says when the open item did not take the record's points, or keeps other options or
 * points than the options it gave, since only a record by id replaces them.
 */
function keptChoicesText(open: Item, input: Record<string, unknown>, fields: ToolFields): string {
  if (Array.isArray(input.points) && !takesPoints(open))
    return ` It did not take your points, since it ${open.kind === 'task' ? 'is a task' : 'copies a question in your open dialog'}.`
  const given = input.options
  const kept = open.options
  const hasPoints = open.points !== undefined
  const key = (options: readonly unknown[]) =>
    options
      .map(o => String(o).trim().toLowerCase())
      .toSorted()
      .join('\n')
  const isOtherOptions = Array.isArray(given) && (hasPoints || kept.length > 0) && key(given) !== key(kept)

  return isOtherOptions && fields.record.includes('id')
    ? ` It kept its own ${hasPoints ? 'points' : 'options'}. To replace them, record it again with id ${open.id}.`
    : ''
}

export function recordItem(
  host: Host,
  ledger: Ledger,
  raw: Record<string, unknown>,
  now: number,
  fields: ToolFields,
  earlier: readonly AnswerDoc[] = [],
  reopenResult?: (id: string, item: Item, leftOut: string, changes: string[]) => string,
  files: RecordFiles = NO_RECORD_FILES,
  answers: ClosedAnswers = NO_CLOSED_ANSWERS,
): ToolAnswer {
  const read = readRecordInput(raw, null, files.paths, fields)
  const ignored = ignoredText(read.ignored)
  if (read.problems.length > 0) return unchanged(ledger, refusalText(read.problems) + ignored)
  const { input } = read
  if (input.kind === 'finding') return recordFinding(host, ledger, input, now, fields, ignored)
  const kind: 'question' | 'task' = input.kind === 'question' ? 'question' : 'task'
  const ask = trimmed(input.ask)
  const options = Array.isArray(input.options) ? (input.options as string[]) : []
  const rec = typeof input.rec === 'string' ? input.rec : null
  const recReason = rec ? trimmed(input.why).replace(/^because\s+/i, '') : ''
  const helps = withRecordedHelps(read.steps.helps, read.links)
  const points = Array.isArray(input.points) ? (input.points as Point[]) : undefined

  const isDesignChoice = kind === 'question' && input.design_choice === true
  const entry = {
    kind,
    ask,
    options,
    rec,
    helps,
    isDesignChoice,
    ...(recReason ? { recReason } : {}),
    ...(points ? { points } : {}),
    ...(kind === 'question' && typeof input.stops_work === 'boolean' ? { stopsWork: input.stops_work } : {}),
  }
  const body = kind === 'question' ? questionBody(input, options) : {}
  const instructions = kind === 'task' ? instructionsText(read.steps) : ''
  const reworded = body.context ? rewordedQuestion(ledger.items, ledger.turn, entry) : undefined
  const r = addAgentItem(ledger, reworded ? { ...entry, ask: reworded.ask } : entry, now)
  if (r.is === 'closed') return unchanged(ledger, settledRefusal(r.record, answers, fields))
  const before = r.ledger.items.find(i => i.id === r.id)
  const bodied = before && withInstructions(withBody(before, body), instructions)
  const after = bodied && (takesPoints(bodied) ? withPoints(bodied, input, files.pictures) : bodied)
  const leftOut =
    stepsLeftOutText(kind, read.steps) +
    (kind === 'question' ? previewsLeftOutText(input, choicesOf({ options, points })) : '') +
    picturesLeftOutText(input, after?.points) +
    ignored
  const noCommand = after ? commandStepProblem({ ...after, ask: trimmed(raw.ask) }, fields.record) : ''
  if (noCommand) return unchanged(ledger, refusalText([noCommand]) + ignored)
  const rewordedAsk = reworded && r.is === 'open' && r.id === reworded.id ? { ask } : {}
  const recorded = {
    ...r.ledger,
    items: r.ledger.items.map(i => (i === before && after ? { ...after, ...rewordedAsk } : i)),
  }
  const personLine = `${kind === 'question' ? 'Question' : 'Task'}: ${ask}`
  if (r.is === 'open') {
    const previewSteps = before && after ? before.helps.length - after.helps.length : 0
    const changes = [
      ...(r.addedSteps - previewSteps > 0 ? ['added its new steps'] : []),
      ...(r.isNewOptions ? ['gave it your options'] : []),
      ...(r.isNewlyMarked && !after?.points ? ['marked it as a design choice'] : []),
      ...(r.isNewStopsWork ? ['changed its stops_work'] : []),
      ...(r.newRec ? [`changed its recommendation to ${r.newRec}`] : []),
      ...(r.isNewReason ? ['gave its recommendation your reason'] : []),
      ...(before && after ? bodyChanges(before, after) : []),
      ...(before && after && after.instructions !== before.instructions ? ['gave it your plain steps'] : []),
    ]
    if (reopenResult && after)
      return { ledger: recorded, result: reopenResult(r.id, after, leftOut, changes), personLine }
    const updated = changes.length > 0 ? ` and ${changes.join(' and ')}` : ''
    const openAsk = recorded.items.find(i => i.id === r.id)?.ask ?? ask
    const kept = after ? keptChoicesText(after, input, fields) : ''

    return unchanged(
      recorded,
      `Already open as ${r.id}, "${openAsk}", so this record updated it${updated}.${kept}${leftOut}`,
    )
  }

  return {
    ledger: recorded,
    result:
      `Recorded. The user sees it in ${host.surface}.` +
      closeIdText(r.id) +
      readRecText(read.readRec) +
      leftOut +
      missingText(after, fields.record) +
      pastCapText(recordedPastCap(recorded.items)) +
      earlierAnswersText(r.id, earlier, now),
    personLine,
  }
}

function recordFinding(
  host: Host,
  ledger: Ledger,
  input: Record<string, unknown>,
  now: number,
  fields: ToolFields,
  ignored: string,
): ToolAnswer {
  const title = trimmed(input.title)
  const path = trimmed(input.path)
  const kind = input.finding_kind === 'opportunity' ? 'opportunity' : 'issue'
  const r = addFinding(ledger, { kind, title, detail: trimmed(input.detail), path: path || null, at: now })

  if (r.dismissed) return unchanged(ledger, dismissedRefusal(r.dismissed.id, fields))
  if (!r.isAdded) {
    const open = ledger.findings.find(f => f.id === r.id)
    const item = ledger.items.find(i => i.id === r.id)
    if (!open)
      return unchanged(
        ledger,
        `Not recorded: the open ${item?.kind ?? 'item'} ${r.id}, "${item?.ask}", asks this.${ignored}`,
      )
    const u = updatedFinding(open, input)
    const findings = ledger.findings.map(f => (f === open ? u.value : f))
    const updated =
      u.changed.length > 0
        ? `, so this record updated its ${fieldList(u.changed)}`
        : ', and this record changed nothing'

    return unchanged({ ...ledger, findings }, `Already open as ${r.id}, "${u.value.title}"${updated}.${ignored}`)
  }

  return {
    ledger: r.ledger,
    result:
      `Recorded. The user sees it in ${host.findingsIn}.` +
      closeIdText(r.id) +
      ' Unless it is a workaround or a part of your change you could not check, name it in your reply in one sentence of 20 words or fewer, such as "Also noted: log rotation never deletes old files.", and say nothing else about it, not even that you left it alone. Its detail holds the rest.' +
      findingsPastCapText(findingsPastCap(r.ledger.findings)) +
      ignored,
    personLine: `${kind === 'opportunity' ? 'Opportunity' : 'Issue'}: ${title}`,
  }
}

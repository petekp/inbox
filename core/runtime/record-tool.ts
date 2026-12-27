// The answer to a `record` call that names no id: a new question, task or finding, or one already open.

import { rewordedQuestion } from '../domain/ask-match'
import type { AskBelow } from '../domain/ask-match'
import type { AnswerDoc } from '../domain/earlier-answers'
import { RECORD_LIMITS } from '../domain/field-limits'
import { CLOSE_ID_RULE } from '../domain/inbox-text'
import { findingsPastCap, recordedPastCap } from '../domain/ledger-expiry'
import { addAgentItem, addFinding } from '../domain/ledger-update'
import type { Host } from '../domain/model-text'
import { previewsLeftOutText } from '../domain/option-previews'
import { bodyChanges, commandStepProblem, missingText, questionBody, withBody } from '../domain/question-checks'
import {
  fieldList,
  ignoredText,
  instructionsText,
  NO_FOUND_PATHS,
  readRecordInput,
  refusalText,
  stepsLeftOutText,
} from '../domain/record-input'
import { earlierAnswersText } from '../domain/record-matches'
import { updatedFinding, withInstructions } from '../domain/record-update'
import { type ToolAnswer, trimmed, unchanged } from './tool-answer'
import type { Closed, ClosedFinding, Item, Ledger, ToolFields } from '../../types'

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

export const NO_UNSENT: ReadonlySet<string> = new Set()

/**
 * How `c` closed, as the agent may read it. An answer in `unsent`, which Undo may still take back, is not named: the
 * agent reads it first as the person's own message.
 */
export function closedHow(c: Pick<Closed, 'id' | 'how' | 'outcome'>, unsent: ReadonlySet<string>): string {
  if (unsent.has(c.id))
    return 'the user is answering it in the inbox, and their answer reaches you as their own message'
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
export function settledRefusal(
  record: Closed | ClosedFinding,
  unsent: ReadonlySet<string>,
  fields: ToolFields,
): string {
  return record.how === 'dismissed'
    ? dismissedRefusal(record.id, fields)
    : `Not recorded: ${closedHow(record, unsent)}. ${ASK_SETTLED_IN_REPLY}`
}

/** What an answer says when `rec` named its option some other way than by its text. */
export function readRecText(option: string | null): string {
  return option === null ? '' : ` Its recommendation is "${option}".`
}

/**
 * What an "Already open" answer says when the record gave options the open item keeps, since only a record by id
 * replaces them.
 */
function keptOptionsText(id: string, given: unknown, kept: readonly string[], fields: ToolFields): string {
  const key = (options: readonly unknown[]) =>
    options
      .map(o => String(o).trim().toLowerCase())
      .toSorted()
      .join('\n')
  const isOtherOptions = Array.isArray(given) && kept.length > 0 && key(given) !== key(kept)

  return isOtherOptions && fields.record.includes('id')
    ? ` It kept its own options. To replace them, record it again with id ${id}.`
    : ''
}

export function taskDetailsLeftOut(input: Record<string, unknown>, item: Item | undefined, fields: ToolFields): string {
  if (!item) return ''
  const omitted: string[] = []
  if (trimmed(input.context)) omitted.push('context')
  if (trimmed(input.why)) omitted.push('why')
  const hasOptionNotes = Array.isArray(input.option_notes) && input.option_notes.some(note => trimmed(note))
  if (hasOptionNotes) omitted.push('option_notes')
  if (omitted.length === 0) return ''

  const names = fieldList(omitted)
  if (item.kind === 'question') return ` This matched an open question. The task call did not set ${names}.`

  const canEdit = fields.record.includes('id') && fields.record.includes('steps')
  const repair = canEdit
    ? ` If the user needs those details, check that the task is still open, then update id ${item.id}. Put them in plain steps (${RECORD_LIMITS.context} characters total). Resend all steps to keep, including commands, files and links.`
    : ' Give the user any missing details in your reply.'
  return ` Inbox omitted ${names} from this task.${repair}`
}

export function recordItem(
  host: Host,
  ledger: Ledger,
  raw: Record<string, unknown>,
  now: number,
  fields: ToolFields,
  earlier: readonly AnswerDoc[] = [],
  reopenResult?: (id: string, item: Item, leftOut: string, changes: string[]) => string,
  foundPaths: ReadonlySet<string> = NO_FOUND_PATHS,
  unsent: ReadonlySet<string> = NO_UNSENT,
): ToolAnswer {
  const read = readRecordInput(raw, null, foundPaths)
  const ignored = ignoredText(read.ignored)
  if (read.problems.length > 0) return unchanged(ledger, refusalText(read.problems) + ignored)
  const { input } = read
  if (input.kind === 'finding') return recordFinding(host, ledger, input, now, fields, ignored)
  const kind: 'question' | 'task' = input.kind === 'question' ? 'question' : 'task'
  const ask = trimmed(input.ask)
  const options = Array.isArray(input.options) ? (input.options as string[]) : []
  const rec = typeof input.rec === 'string' ? input.rec : null
  const recReason = rec ? trimmed(input.why).replace(/^because\s+/i, '') : ''
  const helps = read.steps.helps
  const isDesignChoice = kind === 'question' && input.design_choice === true
  const entry = { kind, ask, options, rec, helps, isDesignChoice, ...(recReason ? { recReason } : {}) }
  const body = kind === 'question' ? questionBody(input, options) : {}
  const instructions = kind === 'task' ? instructionsText(read.steps) : ''
  const reworded = body.context ? rewordedQuestion(ledger.items, ledger.turn, entry) : undefined
  const r = addAgentItem(ledger, reworded ? { ...entry, ask: reworded.ask } : entry, now)
  if (r.is === 'closed') return unchanged(ledger, settledRefusal(r.record, unsent, fields))
  const before = r.ledger.items.find(i => i.id === r.id)
  const after = before && withInstructions(withBody(before, body), instructions)
  const noCommand = after ? commandStepProblem(after, fields.record) : ''
  if (noCommand) return unchanged(ledger, refusalText([noCommand]) + ignored)
  const omittedDetails =
    kind === 'question' ? previewsLeftOutText(input, options) : taskDetailsLeftOut(input, after, fields)
  const leftOut = stepsLeftOutText(kind, read.steps) + omittedDetails + ignored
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
      ...(r.isNewlyMarked ? ['marked it as a design choice'] : []),
      ...(r.newRec ? [`changed its recommendation to ${r.newRec}`] : []),
      ...(r.isNewReason ? ['gave its recommendation your reason'] : []),
      ...(before && after ? bodyChanges(before, after) : []),
      ...(before && after && after.instructions !== before.instructions ? ['gave it your plain steps'] : []),
    ]
    if (reopenResult && after)
      return { ledger: recorded, result: reopenResult(r.id, after, leftOut, changes), personLine }
    const updated = changes.length > 0 ? ` and ${changes.join(' and ')}` : ''
    const openAsk = recorded.items.find(i => i.id === r.id)?.ask ?? ask
    const kept = keptOptionsText(r.id, input.options, after?.options ?? [], fields)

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

// The answer to a `record` call: a new question, task or finding, or a change to an open one.

import { matchOpen, repeatedBelow, rewordedQuestion } from '../domain/ask-match'
import type { AskBelow } from '../domain/ask-match'
import type { AnswerDoc } from '../domain/earlier-answers'
import { CLOSE_ID_RULE } from '../domain/inbox-text'
import { findingsPastCap, recordedPastCap } from '../domain/ledger-expiry'
import { addAgentItem, addFinding, settledRepeatOf } from '../domain/ledger-update'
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
import { changesDialogQuestion, updatedFinding, updatedItem, withInstructions } from '../domain/record-update'
import { type ToolAnswer, trimmed, unchanged } from './tool-answer'
import type { Closed, ClosedFinding, Finding, Item, Ledger, ToolFields } from '../../types'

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

const NO_UNSENT: ReadonlySet<string> = new Set()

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

/** What `record` answers for an item the user settled, which it refuses to record again. */
const ASK_SETTLED_IN_REPLY = 'Do not record it again. If they bring it up, ask it in your reply.'

/** How a closed item saved without its open form ends when `settledRepeatOf` refuses to record it again. */
const SETTLED_HOWS: readonly Closed['how'][] = ['answered', 'done', 'dismissed']

/** Whether `record` refuses to record this closed item or finding again, so the agent may only ask it in its reply. */
function isSettled(ledger: Ledger, closed: Closed | ClosedFinding): boolean {
  if ('title' in closed) return closed.how === 'dismissed'

  return closed.item
    ? settledRepeatOf(ledger, { ...closed.item, label: null }) !== undefined
    : SETTLED_HOWS.includes(closed.how)
}

/** Why a question or task that repeats a closed item, or raises a finding the user dismissed, is not recorded. */
function settledRefusal(record: Closed | ClosedFinding, unsent: ReadonlySet<string>): string {
  return 'title' in record
    ? `Not recorded: the user dismissed the finding "${record.title}", which this raises. Do not record it again. If they bring it up, ask about it in your reply.`
    : `Not recorded: ${closedHow(record, unsent)}. ${ASK_SETTLED_IN_REPLY}`
}

/** What an answer says when `rec` named its option some other way than by its text. */
function readRecText(option: string | null): string {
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
  if (input.kind === 'finding') return recordFinding(host, ledger, input, now, ignored)
  const kind: 'question' | 'task' = input.kind === 'question' ? 'question' : 'task'
  const ask = trimmed(input.ask)
  const options = Array.isArray(input.options) ? (input.options as string[]) : []
  const rec = typeof input.rec === 'string' ? input.rec : null
  const recReason = rec ? trimmed(input.why).replace(/^because\s+/i, '') : ''
  const helps = read.steps.helps
  const leftOut =
    stepsLeftOutText(kind, read.steps) + (kind === 'question' ? previewsLeftOutText(input, options) : '') + ignored

  const isDesignChoice = kind === 'question' && input.design_choice === true
  const entry = { kind, ask, options, rec, helps, isDesignChoice, ...(recReason ? { recReason } : {}) }
  const body = kind === 'question' ? questionBody(input, options) : {}
  const instructions = kind === 'task' ? instructionsText(read.steps) : ''
  const reworded = body.context ? rewordedQuestion(ledger.items, ledger.turn, entry) : undefined
  const r = addAgentItem(ledger, reworded ? { ...entry, ask: reworded.ask } : entry, now)
  if (r.is === 'closed') return unchanged(ledger, settledRefusal(r.record, unsent))
  const before = r.ledger.items.find(i => i.id === r.id)
  const after = before && withInstructions(withBody(before, body), instructions)
  const noCommand = after ? commandStepProblem(after, fields.record) : ''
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
  ignored: string,
): ToolAnswer {
  const title = trimmed(input.title)
  const path = trimmed(input.path)
  const kind = input.finding_kind === 'opportunity' ? 'opportunity' : 'issue'
  const r = addFinding(ledger, { kind, title, detail: trimmed(input.detail), path: path || null, at: now })

  if (r.dismissed)
    return unchanged(
      ledger,
      `Not recorded: the user already closed this (${r.dismissed.outcome}). Do not record it again. If they bring it up, ask about it in your reply.`,
    )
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

/** A record by id of an open finding: the fields it gives replace the finding's own. */
function recordFindingById(ledger: Ledger, finding: Finding, raw: Record<string, unknown>): ToolAnswer {
  const read = readRecordInput(raw, { id: finding.id, kind: 'finding', options: [], rec: null })
  const ignored = ignoredText(read.ignored)
  if (read.problems.length > 0) return unchanged(ledger, refusalText(read.problems) + ignored)
  const u = updatedFinding(finding, read.input)
  if (u.changed.length === 0)
    return unchanged(ledger, `Nothing changed: ${finding.id}, "${finding.title}", has these fields.${ignored}`)

  return {
    ledger: { ...ledger, findings: ledger.findings.map(f => (f === finding ? u.value : f)) },
    result: `Updated ${finding.id}, "${u.value.title}": changed its ${fieldList(u.changed)}.${ignored}`,
    personLine: `Updated: ${u.value.title}`,
  }
}

/**
 * Why `item` may not take the ask of `updated`, or '' when it may. A question that copies one of the agent's open
 * dialog questions keeps that question's ask and options, since its answer goes to the dialog. A new ask may not
 * repeat another open item, a closed one, or one a session under this one has open, as a new record may not.
 */
function reaskRefusal(
  ledger: Ledger,
  item: Item,
  updated: Item,
  below: readonly AskBelow[],
  unsent: ReadonlySet<string>,
): string {
  if (changesDialogQuestion(item, updated) || (item.dialog !== undefined && updated.kind !== item.kind))
    return `Not recorded: ${item.id} copies a question in your open dialog, so its ask and options stay as the dialog has them. To ask something else, close ${item.id} with a reason, then record the new question.`
  if (updated.ask === item.ask) return ''
  const repeated = repeatedBelow(below, updated.ask)
  if (repeated) return repeatedBelowRefusal(repeated)
  const candidate = { ...updated, label: null }
  const others = ledger.items.filter(i => i !== item)
  const recordedThisTurn = new Set(others.filter(i => i.turn === ledger.turn).map(i => i.id))
  const open = others[matchOpen(others, candidate, recordedThisTurn)]
  if (open) return `Not recorded: the open ${open.kind} ${open.id}, "${open.ask}", asks this.`
  const settled = settledRepeatOf(ledger, candidate)

  return settled ? settledRefusal(settled, unsent) : ''
}

/**
 * A record that names an open question, task or finding by its `id`: the fields it gives replace the item's own.
 * `foundPaths` are its steps that `foundPathSteps` found. `below` are the open asks of the sessions under this one, and
 * `unsent` the closes whose answer has not reached the agent.
 */
export function recordById(
  host: Host,
  ledger: Ledger,
  raw: Record<string, unknown>,
  now: number,
  fields: ToolFields,
  foundPaths: ReadonlySet<string> = NO_FOUND_PATHS,
  below: readonly AskBelow[] = [],
  unsent: ReadonlySet<string> = NO_UNSENT,
): ToolAnswer {
  const id = trimmed(raw.id).replace(/^\[|\]$/g, '')
  const finding = ledger.findings.find(f => f.id === id)
  if (finding) return recordFindingById(ledger, finding, raw)
  const item = ledger.items.find(i => i.id === id)
  if (!item) {
    const closed = [...ledger.closed, ...ledger.closedFindings].findLast(c => c.id === id)
    return unchanged(
      ledger,
      closed
        ? `Not recorded: ${id} is closed, since ${closedHow(closed, unsent)}. ${isSettled(ledger, closed) ? ASK_SETTLED_IN_REPLY : 'Leave out id to record a new one.'}`
        : `Not recorded: no open item or finding has the id ${id}. Leave out id to record a new one.`,
    )
  }
  const read = readRecordInput(raw, { id, kind: item.kind, options: item.options, rec: item.rec }, foundPaths)
  const ignored = ignoredText(read.ignored)
  if (read.problems.length > 0) return unchanged(ledger, refusalText(read.problems) + ignored)
  const u = updatedItem(item, read.input, Array.isArray(raw.steps) ? read.steps : null, now)
  const leftOut =
    stepsLeftOutText(u.value.kind, read.steps) +
    (u.value.kind === 'question' ? previewsLeftOutText(read.input, u.value.options) : '') +
    ignored
  if (u.changed.length === 0)
    return unchanged(ledger, `Nothing changed: ${id}, "${item.ask}", has these fields.${leftOut}`)
  const isStepsCheckDue = u.changed.some(field => ['ask', 'kind', 'steps', 'plain steps'].includes(field))
  const noCommand = isStepsCheckDue ? commandStepProblem(u.value, fields.record) : ''
  const refusal = reaskRefusal(ledger, item, u.value, below, unsent) || (noCommand ? refusalText([noCommand]) : '')
  if (refusal) return unchanged(ledger, refusal + ignored)
  const whyDropped = u.isWhyDropped ? ' Its old why was dropped, since it was for the old rec.' : ''
  const kindDropped =
    u.kindDropped.length > 0 ? ` Its ${fieldList(u.kindDropped)} went, since a ${u.value.kind} has none.` : ''

  return {
    ledger: { ...ledger, items: ledger.items.map(i => (i === item ? u.value : i)) },
    result:
      `Updated ${id}, "${u.value.ask}": changed its ${fieldList(u.changed)}. The user sees it in ${host.surface}.` +
      kindDropped +
      whyDropped +
      readRecText(read.readRec) +
      leftOut +
      missingText(u.value, fields.record),
    personLine: `Updated: ${u.value.ask}`,
  }
}

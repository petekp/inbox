// The answer to a `record` call that names a question, task or finding by its id: a change to an open one, or a dismissed
// one opened again.

import { matchOpen, repeatedBelow } from '../domain/ask-match'
import type { AskBelow } from '../domain/ask-match'
import { reopenFinding, reopenItem } from '../domain/ledger-close'
import { settledRepeatOf } from '../domain/ledger-update'
import type { Host } from '../domain/model-text'
import { previewsLeftOutText } from '../domain/option-previews'
import { NO_CLOSED_ANSWERS } from '../domain/closed-answers'
import type { ClosedAnswers } from '../domain/closed-answers'
import { plainAsk } from '../domain/plain-text'
import { commandStepProblem, missingText } from '../domain/question-checks'
import { picturesLeftOutText } from '../domain/point-pictures'
import { choicesOf } from '../domain/question-points'
import { NO_RECORD_FILES } from '../domain/record-files'
import type { RecordFiles } from '../domain/record-files'
import { fieldList, ignoredText, readRecordInput, refusalText, stepsLeftOutText } from '../domain/record-input'
import { changesDialogQuestion, updatedFinding, updatedItem } from '../domain/record-update'
import {
  ASK_SETTLED_IN_REPLY,
  closedHow,
  closeIdText,
  readRecText,
  recordItem,
  repeatedBelowRefusal,
  settledRefusal,
} from './record-tool'
import { type ToolAnswer, trimmed, unchanged } from './tool-answer'
import type { Closed, ClosedFinding, Finding, Item, Ledger, ToolFields } from '../../types'

/** How a closed item saved without its open form ends when `settledRepeatOf` refuses to record it again. */
const SETTLED_HOWS: readonly Closed['how'][] = ['answered', 'done']

/** Whether `record` refuses this closed item or finding even by its id, so the agent may only ask it in its reply. */
function isSettled(ledger: Ledger, closed: Closed | ClosedFinding): boolean {
  if ('title' in closed) return false

  return closed.item
    ? settledRepeatOf(ledger, { ...closed.item, label: null }) !== undefined
    : SETTLED_HOWS.includes(closed.how)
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
 * repeat another open item, a closed one, or one a session under this one has open, as a new record may not. It may
 * raise a dismissed finding that `item` replaced.
 */
function reaskRefusal(
  ledger: Ledger,
  item: Item,
  updated: Item,
  { below, answers, fields }: Pick<ByIdCall, 'below' | 'answers' | 'fields'>,
): string {
  if (changesDialogQuestion(item, updated) || (item.dialog !== undefined && updated.kind !== item.kind))
    return `Not recorded: ${item.id} copies a question in your open dialog, so its ask and options stay as the dialog has them. To ask something else, close ${item.id} with a reason, then record the new question.`
  if (updated.ask === item.ask) return ''
  const askedElsewhere = askedElsewhereRefusal(ledger, item, updated, below)
  if (askedElsewhere) return askedElsewhere
  const closedFindings = ledger.closedFindings.filter(f => f.askedAs !== item.id)
  const settled = settledRepeatOf({ ...ledger, closedFindings }, { ...updated, label: null })

  return settled ? settledRefusal(settled, answers, fields) : ''
}

/** Why `updated`, the new form of `item`, may not be open: another open item, or a session under this one, asks it. */
function askedElsewhereRefusal(ledger: Ledger, item: Item, updated: Item, below: readonly AskBelow[]): string {
  const repeated = repeatedBelow(below, updated.ask)
  if (repeated) return repeatedBelowRefusal(repeated)
  const others = ledger.items.filter(i => i !== item)
  const recordedThisTurn = new Set(others.filter(i => i.turn === ledger.turn).map(i => i.id))
  const open = others[matchOpen(others, { ...updated, label: null }, recordedThisTurn)]

  return open ? `Not recorded: the open ${open.kind} ${open.id}, "${open.ask}", asks this.` : ''
}

/** What the answer to a record that opened a closed row again says: where it shows, what it changed, and its close id. */
function reopenedText(id: string, shownIn: string, changed: readonly string[]): string {
  const changes = changed.length > 0 ? `changed its ${fieldList(changed)}` : 'changed none of its fields'

  return `Reopened. The user sees it in ${shownIn} again. This record ${changes}.${closeIdText(id)}`
}

/** A record by id of a finding the user dismissed and asked for back: it opens again with the fields the record gives. */
function reopenDismissedFinding(
  host: Host,
  ledger: Ledger,
  dismissed: ClosedFinding,
  raw: Record<string, unknown>,
): ToolAnswer {
  const { id } = dismissed
  const reopened = reopenFinding(ledger, id)
  const read = readRecordInput(raw, { id, kind: 'finding', options: [], rec: null })
  const finding = reopened.findings.find(f => f.id === id)
  if (read.problems.length > 0 || !finding)
    return unchanged(ledger, refusalText(read.problems) + ignoredText(read.ignored))
  const u = updatedFinding(finding, read.input)

  return {
    ledger: { ...reopened, findings: reopened.findings.map(f => (f === finding ? u.value : f)) },
    result: reopenedText(id, host.findingsIn, u.changed) + ignoredText(read.ignored),
    personLine: `Reopened: ${u.value.title}`,
  }
}

/** What a record by id reads besides its row: the call's own input and what the session knows, as `recordById` takes them. */
export type ByIdCall = {
  host: Host
  raw: Record<string, unknown>
  now: number
  fields: ToolFields
  files: RecordFiles
  below: readonly AskBelow[]
  answers: ClosedAnswers
}

/**
 * `item`, open in `ledger`, with the fields the call gives, the names of those that changed it, and what the answer adds
 * about them. A `refusal` says why the call may not change it.
 */
function itemRecord(
  ledger: Ledger,
  item: Item,
  { raw, now, fields, files, below, answers }: ByIdCall,
): { refusal: string } | { value: Item; changed: string[]; leftOut: string; notes: string } {
  const read = readRecordInput(raw, item, files.paths, fields)
  const ignored = ignoredText(read.ignored)
  if (read.problems.length > 0) return { refusal: refusalText(read.problems) + ignored }
  const u = updatedItem(item, read.input, Array.isArray(raw.steps) ? read.steps : null, now, files.pictures, read.links)
  const isStepsCheckDue = u.changed.some(field => ['ask', 'kind', 'steps', 'plain steps'].includes(field))
  const noCommand = isStepsCheckDue
    ? commandStepProblem({ ...u.value, ask: trimmed(raw.ask) || u.value.ask }, fields.record)
    : ''
  const refusal =
    reaskRefusal(ledger, item, u.value, { below, answers, fields }) || (noCommand ? refusalText([noCommand]) : '')
  if (refusal) return { refusal: refusal + ignored }
  const leftOut =
    stepsLeftOutText(u.value.kind, read.steps) +
    (u.value.kind === 'question' ? previewsLeftOutText(read.input, choicesOf(u.value)) : '') +
    picturesLeftOutText(read.input, u.value.points) +
    ignored
  const whyDropped = u.isWhyDropped ? ' Its old why was dropped, since it was for the old rec.' : ''
  const kindDropped =
    u.kindDropped.length > 0 ? ` Its ${fieldList(u.kindDropped)} went, since a ${u.value.kind} has none.` : ''

  return {
    value: u.value,
    changed: u.changed,
    leftOut,
    notes: kindDropped + whyDropped + readRecText(read.readRec) + leftOut + missingText(u.value, fields.record),
  }
}

/** A record by id of an open question or task: the fields it gives replace the item's own. */
function recordItemById(ledger: Ledger, item: Item, call: ByIdCall): ToolAnswer {
  const r = itemRecord(ledger, item, call)
  if ('refusal' in r) return unchanged(ledger, r.refusal)
  const { value, changed } = r
  if (changed.length === 0)
    return unchanged(ledger, `Nothing changed: ${item.id}, "${item.ask}", has these fields.${r.leftOut}`)

  return {
    ledger: { ...ledger, items: ledger.items.map(i => (i === item ? value : i)) },
    result: `Updated ${item.id}, "${value.ask}": changed its ${fieldList(changed)}. The user sees it in ${call.host.surface}.${r.notes}`,
    personLine: `Updated: ${value.ask}`,
  }
}

/**
 * A record by id of a closed question or task, such as one the user dismissed and asked for back: it opens again with the
 * fields the record gives. It counts as recorded by the agent, so it does not expire, and its dialog, which has ended, no longer binds it.
 * Refused when another open item or a session under this one asks it by now.
 */
export function reopenClosedItem(ledger: Ledger, closedItem: Closed, call: ByIdCall): ToolAnswer {
  const { id, kind, ask, at } = closedItem
  const { dialog: _dialog, ...kept } = closedItem.item ?? {
    id,
    kind,
    ask,
    label: closedItem.label ?? null,
    options: [],
    rec: null,
    helps: [],
    turn: ledger.turn,
    at,
  }
  const item: Item = { ...kept, from: 'record' }
  const closed = ledger.closed.map(c => (c === closedItem ? { ...c, item } : c))
  const reopened = reopenItem({ ...ledger, closed }, id)
  const r = itemRecord(reopened, item, call)
  const refusal = 'refusal' in r ? r.refusal : askedElsewhereRefusal(reopened, item, r.value, call.below)
  if ('refusal' in r || refusal) return unchanged(ledger, refusal)

  return {
    ledger: { ...reopened, items: reopened.items.map(i => (i === item ? r.value : i)) },
    result: reopenedText(id, call.host.surface, r.changed) + r.notes,
    personLine: `Reopened: ${r.value.ask}`,
  }
}

/**
 * A record by id of a dismissed finding asked as a question or task, or of a dismissed question or task noted as a
 * finding: a new row takes the dismissed one's place, since a row keeps its sort.
 */
function recordInPlaceOf(ledger: Ledger, dismissed: Closed | ClosedFinding, call: ByIdCall): ToolAnswer {
  const { host, raw, now, fields, files, below, answers } = call
  const { id: _id, ...input } = raw
  const repeated = input.kind === 'finding' ? undefined : repeatedBelow(below, plainAsk(trimmed(input.ask)))
  if (repeated) return unchanged(ledger, repeatedBelowRefusal(repeated))
  const without: Ledger = {
    ...ledger,
    closed: ledger.closed.filter(c => c !== dismissed),
    closedFindings: ledger.closedFindings.filter(f => f !== dismissed),
  }
  const answer = recordItem(host, without, input, now, fields, [], undefined, files, answers)

  return answer.ledger === without ? unchanged(ledger, answer.result) : answer
}

/**
 * A record that names an open question, task or finding by its `id`: the fields it gives replace the item's own. One the
 * user dismissed opens again first.
 * `files` are what its host found on this computer. `below` are the open asks of the sessions under this one, and
 * `answers` what the agent may read of the answers to closed rows.
 */
export function recordById(
  host: Host,
  ledger: Ledger,
  raw: Record<string, unknown>,
  now: number,
  fields: ToolFields,
  files: RecordFiles = NO_RECORD_FILES,
  below: readonly AskBelow[] = [],
  answers: ClosedAnswers = NO_CLOSED_ANSWERS,
): ToolAnswer {
  const call = { host, raw, now, fields, files, below, answers }
  const id = trimmed(raw.id).replace(/^\[|\]$/g, '')
  const finding = ledger.findings.find(f => f.id === id)
  if (finding) return recordFindingById(ledger, finding, raw)
  const item = ledger.items.find(i => i.id === id)
  if (item) return recordItemById(ledger, item, call)
  const closed = [...ledger.closed, ...ledger.closedFindings].findLast(c => c.id === id)
  if (closed?.how === 'dismissed') {
    const isOtherSort = raw.kind !== undefined && (raw.kind === 'finding') !== 'title' in closed
    if (isOtherSort) return recordInPlaceOf(ledger, closed, call)

    return 'title' in closed
      ? reopenDismissedFinding(host, ledger, closed, raw)
      : reopenClosedItem(ledger, closed, call)
  }

  return unchanged(
    ledger,
    closed
      ? `Not recorded: ${id} is closed, since ${closedHow(closed, answers)}. ${isSettled(ledger, closed) ? ASK_SETTLED_IN_REPLY : 'Leave out id to record a new one.'}`
      : `Not recorded: no open item or finding has the id ${id}. Leave out id to record a new one.`,
  )
}

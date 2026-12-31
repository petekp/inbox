import type { Item, Closed, PressKind, Finding } from '../../types'
import { closedState } from '../domain/ledger-close'
import type { ClosedState } from '../domain/ledger-close'
import { ago, cutLine } from '../domain/text'
import type { NamedSession } from '../domain/named-session'
import { capitalized } from '../domain/press-labels'
import type { HelpStep } from '../domain/help-steps'
import type { OtherMachine } from '../domain/other-machine'
import type { RowPress } from '../domain/presses'
import { offersUndo } from './pressed'
import {
  CLOSED_MARKS,
  FINDING_GROUPS,
  QUESTION_MARK,
  RUNNING_MARK,
  SUBJECT_MARKS,
  TASK_MARK,
  WAITS_ON_YOU_MARK,
} from './help'
import { responseLine } from './response'
import { canCancelHeld, canUndoClose } from './timing'
import type { Feedback } from './feedback'
import { needsYouRows } from './needs-you'
import type { PrPress } from './pr-press'
import type { InboxView } from './view'

export const OPTIONS_FOLD_AT = 5
/**
 * The dot between parts of a drawn line, as "title · 3m ago", set apart by spaces wider than a space. The one before
 * it is a figure space, which never breaks, so a wrapped line ends with the dot instead of starting with it.
 */
export const DOT = '\u2007·\u2002'

export const NEEDS_YOU_GROUPS: {
  kind: Item['kind'] | 'pr'
  title: string
  list: 'questions' | 'tasks' | 'prs'
}[] = [
  { kind: 'question', title: 'Questions', list: 'questions' },
  { kind: 'task', title: 'Tasks', list: 'tasks' },
  { kind: 'pr', title: 'PRs', list: 'prs' },
]

/** `waiting` is a held message that goes beside the person's next message, since they stopped the agent. */
export type ClosedDelivery = 'held' | 'waiting' | 'sending' | 'queued' | 'unconfirmed' | null

export type RowState =
  | { is: 'open' }
  | { is: 'handedOff' }
  | { is: 'held'; label: string; at: number }
  | {
      is: 'settled'
      label: string
      at: number
      canUndo: boolean
      /** Whether this kind of close offers Undo while Undo lasts. `canUndo` is whether Undo is on offer now. */
      offersUndo: boolean
      /** What the button that takes the press back reads: Cancel for a message still held, else Undo. */
      undoLabel: UndoLabel
      delivery: ClosedDelivery
      /** When the close's message left, once the host has recorded it. It reads Queued `QUEUED_AFTER_MS` after that. */
      sentAt?: number
      closedAs: ClosedState
      /** The words of a reply sent after the close, which the row reads in place of its label. */
      reply?: string
      /** The label is what the person sent: an answer they picked or gave in words. */
      isResponse?: true
    }

export type SettledState = Extract<RowState, { is: 'settled' }>
export type UndoLabel = typeof ROW_COPY.undo | typeof ROW_COPY.cancel

/**
 * The state of a row closed at `at`, drawn in place with its outcome. Its close sets whether it offers Undo. An
 * answer pressed in the inbox offers it too, while its message waits for the settle window to pass.
 */
export function closedRowState(
  closed: Pick<Closed, 'how' | 'outcome' | 'isSentToAgent'> & { askedAs?: string },
  at: number,
  now: number,
  settleWindowMs: number,
  delivery: ClosedDelivery,
  isPressedAnswer = false,
): SettledState {
  const isResponse = closed.how === 'answered' && closed.askedAs === undefined
  const canUndoAnswer = isPressedAnswer && canCancelHeld(delivery, at, now, settleWindowMs)

  return {
    is: 'settled',
    label: outcomeLabel(closed),
    at,
    canUndo: canUndoAnswer || canUndoClose(closed, at, now, settleWindowMs),
    offersUndo: isPressedAnswer || offersUndo(closed),
    undoLabel: isPressedAnswer ? ROW_COPY.cancel : ROW_COPY.undo,
    closedAs: closedState(closed),
    delivery,
    ...(isResponse ? { isResponse } : {}),
  }
}

export type Look = 'terminal' | 'desktop' | 'codex' | 'omp' | 'herdr'
export type ModLook = Exclude<Look, 'codex' | 'omp' | 'herdr'>

export const isTerminalLike = (look: Look) => look === 'terminal' || look === 'omp'

export type ActionEmphasis = 'primary' | 'normal' | 'quiet'
export type ActionIcon = 'done' | 'retry' | 'open' | 'copy' | 'run'

export const ROW_COPY = {
  retry: 'Try again',
  goToSession: 'Go to session',
  send: 'Send',
  cancel: 'Cancel',
  /** The key hint that adds a line in a text field, where a look names the key. */
  newLine: 'new line',
  discard: 'Discard',
  /** Added to a held row's closed line, so a collapsed held row says its draft waits. */
  draftKept: 'Your draft is kept',
  clickField: 'Click the field to type',
  /** Says why keys do nothing once the open field went while the person typed in it. */
  fieldLost: 'Your reply field closed. Press esc to use the keys.',
  relevantFile: 'Relevant file: ',
  allOptions: (count: number) => `All ${count} options`,
  undo: 'Undo',
} as const

/**
 * Why a message did not send when Claude Code held it after the person stopped the session. Claude Code holds plugin
 * messages until the person types in that session, and a press from outside it, as in the Herdr look, does not count.
 */
export const STOPPED_REASON = 'you stopped this session. It takes inbox messages again after you write to it.'

/**
 * The button that shows the session a message was not sent to, so the person can type there. With `to`, it shows the
 * session the row's text names, on the asks that text can mean.
 */
export type SessionKey = { label: string; emphasis: 'primary' | 'normal'; to?: NamedSession }

/**
 * A look that shows the session from outside it, as the Herdr look does. `isSendHeld` says Claude Code holds the
 * inbox's messages after the person stopped the session. A press from such a look cannot carry the person's act past
 * that hold.
 */
export type OutsideSession = { isSendHeld: boolean }

/**
 * Go to session for a message refused for `reason`, when the person stopped the session and the look shows the
 * session from `outside` it. Null otherwise.
 */
export function sessionKeyOf(reason: string | null, outside: OutsideSession | null): SessionKey | null {
  return outside && reason === STOPPED_REASON ? { label: ROW_COPY.goToSession, emphasis: 'normal' } : null
}

/** Whether Try again on a message refused for `reason` would be refused again, from a look `outside` the session. */
export function isRetryRefused(reason: string | null, outside: OutsideSession | null): boolean {
  return outside?.isSendHeld === true && reason === STOPPED_REASON
}

/** The stop banner's button: Resume, and Resuming… while its message is on its way. */
export function resumeLabel(isSending: boolean): string {
  return isSending ? 'Resuming…' : 'Resume'
}

export type ActionView = {
  press: RowPress | PrPress
  label: string
  kind: PressKind
  emphasis: ActionEmphasis
  icon?: ActionIcon
  isPrimary: boolean
  isFolded: boolean
  isFollowUp: boolean
  hotkey?: string
  /** Its press is out, so it draws dim and ignores another press until the press settles. */
  isOut: boolean
}

export type RowView = {
  id: string
  /** `dialog`: the agent's own dialog, from `core/view/dialog-row.ts:withDialogRow`. `pr`: a PR that needs the person. */
  type: 'question' | 'task' | 'finding' | 'dialog' | 'pr'
  /** The question's number in the batch the person can answer by number, as the agent's message numbers it. */
  number: number | null
  title: string
  at: number | null
  detail: string | null
  fileName: string | null
  replyKind: 'answer' | 'reply'
  item: Item | null
  finding: Finding | null
  steps: HelpStep[]
  /** The Herdr machine the session runs on, when a look on another computer shows it, else null. */
  otherMachine: OtherMachine | null
  state: RowState
  /** When the age a settled row showed while it was open counts from, whose room its title keeps. Null on any other row. */
  openAgeAt: number | null
  feedback: Feedback | null
  /** Whether the person responded to it as it reads now, so it never opens by itself. */
  hasResponse: boolean
  actions: ActionView[]
  /** The description of each answer button that has one, in button order. A folded button's is folded with it. */
  optionDescriptions: OptionDescription[]
  /** The command the agent's own dialog asks about, when the title does not quote it. */
  commandLine: string | null
  /** The subjects an open ask holds up, as "Holds up Demo script", or what a PR needs, as "#42 · 2 comments". */
  noteLine: string | null
  /**
   * Why the agent asked, on an open question whose record gave a context. A look draws it whole, first under the
   * title, on the selected row only.
   */
  contextLine: string | null
  /** A question's points, a line to each, until the row settles. A look with a page for the points does not draw them. */
  pointLines: string | null
}

/**
 * An answer button's line under a question: its label, what it does, and for the recommended answer the agent's
 * reason for it. An answer with neither has no line.
 */
type OptionDescription = AnswerDescription & { isFolded: boolean }

export type AnswerDescription = {
  /** The answer as the agent wrote it, which the answer's press carries. */
  option: string
  description: string | null
  reason: string | null
}

/** What an ask says about its answers: what each does, and why one is recommended. A session's summary carries it too. */
type AnswerNotes = {
  optionDescriptions?: Readonly<Record<string, string>>
  rec: string | null
  recReason?: string | null
}

/** What `ask` says about its answer `option`, or null when it says nothing. */
export function answerDescriptionOf(ask: AnswerNotes, option: string): AnswerDescription | null {
  const { optionDescriptions: descriptions } = ask
  const description = descriptions && Object.hasOwn(descriptions, option) ? (descriptions[option] ?? null) : null
  const reason = ask.rec === option && ask.recReason ? ask.recReason : null

  return description === null && reason === null ? null : { option, description, reason }
}

export function optionDescriptionsOf(item: Item | null, actions: ActionView[]): OptionDescription[] {
  return actions.flatMap(a => {
    if (item === null || a.press.action !== 'answer') return []
    const described = answerDescriptionOf(item, a.press.option)

    return described ? [{ ...described, isFolded: a.isFolded }] : []
  })
}

/** What follows an option's label and a colon: its description, then the recommendation's reason. Null with no description. */
function optionBody(o: AnswerDescription): string | null {
  if (o.description === null) return null
  if (o.reason === null) return o.description

  return `${o.description}${/[.!?]$/.test(o.description) ? '' : '.'} ${recommendedLine(o.reason)}`
}

/** The recommendation's reason on a line of its own, for a recommended option that has no description. */
export function optionReasonLine(o: AnswerDescription): string | null {
  return o.description === null && o.reason !== null ? recommendedLine(o.reason) : null
}

const recommendedLine = (reason: string) => `Recommended: ${reason}`

/** The line under an answer's button: what it does, then the recommendation's reason, or the reason alone. Null with neither. */
export function optionNote(o: AnswerDescription | null | undefined): string | null {
  return o ? (optionBody(o) ?? optionReasonLine(o)) : null
}

/** A row's handle in text the agent reads: its number, as "1)", or "•". */
export function rowHandle(row: Pick<RowView, 'number'>): string {
  return row.number === null ? '•' : `${row.number})`
}

/** Says which work waits for an ask, by the names of its subjects, or null when none does. */
export const holdsUpLineOf = (names: readonly string[]): string | null =>
  names.length > 0 ? `Holds up ${names.join(', ')}` : null

/** A row's title as a look draws it. The terminal and omp start a numbered question's title with its number. */
export function rowTitle(row: Pick<RowView, 'number' | 'title'>, look: Look): string {
  return isTerminalLike(look) && row.number !== null ? `${rowHandle(row)} ${row.title}` : row.title
}

export function replyHint(row: RowView, agent: string): string {
  return row.replyKind === 'answer' ? 'Your answer' : `Your reply to ${agent}`
}

/**
 * A look that fills the recommended answer's button passes `fits`, its own measure of whether a label fits that
 * button. Where "(recommended)" would not fit, the fill alone marks the recommended answer. A button whose press is
 * out recommends nothing, since it takes no press.
 */
export function actionLabel(
  action: Pick<ActionView, 'label' | 'isPrimary'> & { isOut?: boolean },
  fits?: (label: string) => boolean,
): string {
  if (!action.isPrimary || action.isOut === true) return action.label
  const marked = `${action.label} (recommended)`

  return fits && !fits(marked) ? action.label : marked
}

export function fieldExit(row: RowView): 'cancel' | 'discard' {
  return row.state.is === 'held' ? 'discard' : 'cancel'
}

export function isWaitingRow(row: RowView): boolean {
  return row.state.is === 'open'
}

/**
 * The count a group's title shows: its rows that wait on the person, save the agent's own dialog, which no count
 * includes. A look draws no count when it is 0.
 */
export function waitingCount(rows: readonly (RowView | undefined)[]): number {
  return rows.filter(r => r !== undefined && isWaitingRow(r) && r.type !== 'dialog').length
}

/** Whether a handed-off row's last press is done: its send arrived, or its open or copy worked. */
export function isHandedOffDone(row: Pick<RowView, 'state' | 'feedback'>): boolean {
  const f = row.feedback

  return row.state.is === 'handedOff' && (f?.is === 'done' || (f?.is === 'local' && f.result.state === 'done'))
}

/**
 * The mark of a row's result: what came of it. The terminal and omp draw it before the result, and desktop and Codex
 * in the row's mark column. `isRunning` says the look draws its running mark in place of `text`, as on the Status,
 * while what the row sent is on its way.
 */
export type ResultMark = { text: string; isRunning: boolean; tone?: 'needsYou' | 'tasks' | 'issue' | 'opportunity' }

const RUNNING_RESULT: ResultMark = { text: RUNNING_MARK, isRunning: true }
const QUEUED_RESULT: ResultMark = { text: SUBJECT_MARKS.queued.mark, isRunning: false }

/**
 * A row's result mark: a settled row's, or a handed-off row's, which runs while its message is sending, is the still
 * queued mark while the message waits for the agent, and is ✓ once its press is done. It is blank otherwise, as while
 * the message is unconfirmed, and keeps its place, so the result does not move when its mark arrives. An open row's
 * runs while the agent works on its Talk press, as beside "Explaining…", so a long reply never looks like a stuck
 * press. Null on any other open row.
 */
export function rowResultMark(row: Pick<RowView, 'state' | 'feedback'>): ResultMark | null {
  if (row.state.is === 'settled') return settledMark(row.state)
  const f = row.feedback
  if (row.state.is === 'open' && f?.is === 'working') return RUNNING_RESULT
  if (row.state.is !== 'handedOff' || !f) return null
  if (f.is === 'sending') return RUNNING_RESULT
  if (f.is === 'queued') return QUEUED_RESULT
  return { text: isHandedOffDone(row) ? SUBJECT_MARKS.done.mark : '', isRunning: false }
}

/** An open row's icon, which says its kind: ? on a question, □ a task, ◆ a dialog or a PR, ▲ an issue, ✦ an opportunity. */
export function openMark(row: Pick<RowView, 'type' | 'finding'>): ResultMark {
  const asksMark = row.type === 'question' ? QUESTION_MARK : WAITS_ON_YOU_MARK
  const waitsMark = row.type === 'task' ? TASK_MARK : asksMark
  const m = row.finding ? FINDING_GROUPS[row.finding.kind] : waitsMark

  return { text: m.mark, isRunning: false, tone: m.tone }
}

/**
 * A row's mark in the mark column: its result mark, or on an open row its `openMark`. A running mark replaces the icon
 * while the agent works on the row.
 */
export function rowMark(row: Pick<RowView, 'state' | 'feedback' | 'type' | 'finding'>): ResultMark | null {
  return rowResultMark(row) ?? (row.state.is === 'open' ? openMark(row) : null)
}

export function allRows(v: InboxView): RowView[] {
  return [...needsYouRows(v), ...v.findings.rows]
}

export function shortAgo(ms: number): string {
  const age = ago(ms)

  return age === 'just now' ? 'now' : age.replace(/ ago$/, '')
}

/**
 * A message's step on its way to the agent, as its row reads it. A held one is sending. `arrived` covers a message with
 * no delivery record.
 */
export type SendStep = 'sending' | 'waiting' | 'queued' | 'unconfirmed' | 'arrived'

function sendStepOf(delivery: ClosedDelivery): SendStep {
  if (delivery === 'held') return 'sending'

  return delivery ?? 'arrived'
}

/** A reply's words on one line: its line breaks and runs of spaces become one space. */
export function replyLine(words: string): string {
  return words.replace(/\s+/g, ' ').trim()
}

/** What a press reads at each step of its message's way. `label` is what it reads at rest, as "Fix" or "Explained". */
export function deliveryLabel(step: SendStep, label: string): string {
  switch (step) {
    case 'sending':
      return `Sending: ${label}`
    case 'waiting':
      return `Not sent until you write: ${label}`
    case 'queued':
      return `Queued: ${label}`
    case 'unconfirmed':
      return `Not confirmed: ${label}`
    default:
      return label
  }
}

/** The same for what the person sent, a typed reply or a picked answer: its words after the arrow, as "↳ Sending: Yes". */
export function responseLabel(step: SendStep, words: string): string {
  return responseLine(deliveryLabel(step, replyLine(words)))
}

/**
 * A settled row's mark, as `CLOSED_MARKS` gives it: running while its label reads "Sending", held or not, the still
 * queued mark while the message waits for the agent, and blank while its message is unconfirmed.
 */
export function settledMark({ closedAs, delivery }: Pick<SettledState, 'delivery' | 'closedAs'>): ResultMark {
  if (sendStepOf(delivery) === 'sending') return RUNNING_RESULT
  if (delivery === 'queued' || delivery === 'waiting') return QUEUED_RESULT
  return { text: delivery === null ? CLOSED_MARKS[closedAs] : '', isRunning: false }
}

/**
 * The tone of the tint a settled row's mark takes, from how the row closed: done once it was handled, from the press
 * on, whatever step its message is at; muted for a dismissed or lapsed row. A host that does not hold a send until its
 * run marks each send unconfirmed until it is accepted, so unconfirmed stays done. The row's words take no tint: its
 * title keeps the color it had while open, and its result is muted throughout.
 */
export function closedMarkTone(state: Pick<SettledState, 'closedAs'>): 'done' | 'muted' {
  return state.closedAs === 'handled' ? 'done' : 'muted'
}

/** A settled row's label with its message's step, as "Queued: Fix", or what the person sent as "↳ Queued: Yes". */
export function settledLabel(state: Pick<SettledState, 'label' | 'delivery' | 'reply' | 'isResponse'>): string {
  const step = sendStepOf(state.delivery)
  const sent = state.reply ?? (state.isResponse ? state.label : undefined)

  return sent === undefined ? deliveryLabel(step, state.label) : responseLabel(step, sent)
}

const MAX_OUTCOME_CHARS = 120

/**
 * An outcome as a settled row shows it: whole, or cut at a word with an ellipsis when over `MAX_OUTCOME_CHARS`, so a
 * long answer the person typed does not fill the row. The record keeps the whole text.
 */
export function shortOutcome(outcome: string): string {
  return cutLine(outcome, t => t.length <= MAX_OUTCOME_CHARS)
}

/** A closed record's outcome as a look shows it. A finding a question replaced says where it went, unless the person dismissed it. */
export function outcomeLabel(c: { how?: Closed['how']; outcome: string; askedAs?: string }): string {
  const isReplaced = c.askedAs !== undefined && c.how !== 'dismissed'

  return isReplaced ? 'Now a question in Asks' : capitalized(shortOutcome(c.outcome))
}

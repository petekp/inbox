import {
  feedbackText,
  feedbackTone,
  isDoneResult,
  isFailure,
  pressLabel,
  type FeedbackTone,
} from '../../core/view/feedback'
import type { Feedback } from '../../core/view/feedback'
import { notTakingPressesReason } from '../../core/view/press-reading'
import { actionId } from '../../core/domain/press-labels'
import { isPrPress, pressRowId } from '../../core/view/pr-press'
import type { PrPress } from '../../core/view/pr-press'
import type { SentPart } from '../../core/view/draft-parts'
import type { RowPress } from '../../core/domain/presses'
import { isGoalBarShown } from '../../core/view/goal-bar'
import type { SessionView } from '../../core/view/session-view'
import { allRows } from '../../core/view/rows'
import { GOAL_KEYS_ID } from '../../core/view/status-keys'
import type { SettledOutcome } from '../../core/view/ui-controller-types'
import type { LocalResult, PressKind } from '../../types'
import type { Block, Button } from './blocks'
import { isShownAtPress, type ShownPress } from '../../core/view/shown-press'
import { savesLastAction } from '../../core/view/pressed'
import { pressPath } from './press-file'
import type { PressTarget } from './press-target'
import { shownResultOf, type PressLine } from './press-line'
import { withResultLine } from './result-block'
import { joinedLine, overPublished } from './row-status'

/** A written press with no result by then ends: not confirmed when a host took it, else the look takes it back. */
export const GIVE_UP_MS = 15_000
/** A press whose task has not begun to run it by then ends as not sent. */
export const START_BY_MS = 5_000

/**
 * Which part of the look sent a press: the session's own page, or another session's row on All or a coordinator's page. Each numbers its
 * presses itself, so a press is told by both.
 */
export type PressSender = 'session' | 'scoped'

/**
 * A press the look sent that has no result yet. `action` is its button's action id, and `kind` its button's kind as the
 * press found it, or null for a press that no plan action makes. `uiPressId` is the id its `sender` gave the press,
 * which hears how it ended. `label` is its button's label, and `reply` the text a reply sends. `pending` is what its
 * row reads while it is under way, from its press time, as `unshownPressFeedback` gives: its opens, copies or
 * refreshes, or `SENDING`. It is null for a kind that keeps its row's status, as `holdsStatusWhileOut` says. `result`
 * is how the opens and copies the look ran itself went. `machine` is the machine the session runs on, null for this
 * computer, which a copied command's result names. `before` is the row as the look drew it when pressed. `isStarted`
 * is whether its opens or the write of its press file began. `isWritten` is
 * whether its press file is written, and `waitingSince` when it was, or when the look last found a host had it.
 * `opensUntil` is when the opens the look runs itself must have ended, or null while none runs. No host
 * applies the press after `expiresAt`. `isTaken` is whether the last read found the file gone, which means a host took
 * it to apply. `shown` is the press as the look draws it applied before its host does, or null for a press the look
 * draws out. `behind` is the id of the newest press on its row that was still out when it was pressed, which its host
 * applies first; its row's signature then counts from once that press ends. `lastAtPress` is set for a press that saves
 * its row a last action, as `savesLastAction` says: when the row's last action at the press was saved, or null for a
 * row that had none.
 */
export type Out = {
  pressId: string
  sender: PressSender
  uiPressId: number
  readonly rowId: string
  path: string
  readonly action: string
  kind: PressKind | null
  label: string
  reply?: SentPart
  readonly pending: Feedback | null
  result: LocalResult | null
  machine: string | null
  before: string
  isStarted: boolean
  isWritten: boolean
  isUnsure?: boolean
  expiresAt: number
  waitingSince: number | null
  opensUntil: number | null
  isTaken: boolean
  readonly shown: ShownPress | null
  behind: string | null
  lastAtPress?: number | null
}

/** The press `press` as it goes out at `now`, behind the newest press still out on its row. */
export function newOut(
  target: PressTarget,
  press: RowPress | PrPress,
  sent: Pick<Out, 'pressId' | 'sender' | 'uiPressId' | 'kind' | 'label' | 'reply' | 'pending' | 'expiresAt' | 'behind'>,
  now: number,
): Out {
  const rowId = pressRowId(press)
  return {
    ...sent,
    rowId,
    path: pressPath(target.appHome, target.sessionId, sent.pressId),
    action: outAction(press),
    result: null,
    machine: target.machine,
    before: rowSignature(target.view, rowId),
    isStarted: false,
    isWritten: false,
    waitingSince: null,
    opensUntil: null,
    isTaken: false,
    shown: isShownAtPress(press, sent.kind) ? { press, at: now } : null,
    ...(!isPrPress(press) && savesLastAction(press) ? { lastAtPress: target.view.lastActions[rowId]?.at ?? null } : {}),
  }
}

/** What a list's row reads of a press that is out: the fields that never change once it is sent. */
export type RowOut = Pick<Out, 'rowId' | 'action' | 'kind' | 'pending' | 'shown'>

/**
 * A line the look draws on a row in place of the one the publish gave, and the press result it reads. `unsent` is the
 * part of its text that says a reply or a Merge was not sent, which stays as other presses on the row end.
 * `isEarlierReply` is set when it tells of a reply an earlier run of the look sent. `above` is as `PressLine` says.
 * `isOpen` marks why an open did not go out, and `isKept` a message that was not sent before the row's last open.
 */
export type RowLine = {
  text: string
  tone: FeedbackTone
  source: Feedback
  ran?: LocalResult
  unsent?: string
  pendingReply?: string
  isEarlierReply?: true
  above?: RowLine
  isOpen?: true
  isKept?: true
}

/** The id the look tells a button's press by: a row press's `actionId`, a PR press's action. */
export const outAction = (p: RowPress | PrPress): string => ('id' in p ? actionId(p) : p.action)

/** What `p` sends that no other press on its row can stand in for, or null when another can. */
function ownWork(p: RowPress | PrPress): 'Reply' | 'Answers' | 'Merge' | null {
  if (p.action === 'type') return 'Reply'
  if (p.action === 'answer-points') return 'Answers'

  return p.action === 'pr-merge' ? 'Merge' : null
}

/** Names the presses that make press `p` again: those on its row, or as `ownWork` says only the same. */
export const againKeyOf = (p: RowPress | PrPress): string =>
  ownWork(p) ? `${pressRowId(p)} ${p.action}` : pressRowId(p)

/** What the host's publishes can change for a press on a row: its last press, its state, and the goal's text. */
export function rowSignature(view: SessionView, rowId: string): string {
  const rows = allRows(view)
  const state = rows.find(r => r.id === rowId)?.state.is ?? null
  const goal = rowId === GOAL_KEYS_ID ? (view.statusPage.goal?.text ?? null) : null

  return JSON.stringify([view.lastActions[rowId] ?? null, state, goal])
}

/**
 * How the opens and copies the look ran went: "✓ Opened x", or in red why one could not run. `there` is the machine
 * the session runs on, null for this computer.
 */
export const resultLine = (result: LocalResult, there: string | null): RowLine => ({
  text: feedbackText({ is: 'local', result }, 'herdr', there),
  tone: feedbackTone({ is: 'local', result }),
  source: { is: 'local', result },
})

/** A press a host took and never reported, in the words the hosts use for a message they could not confirm. */
export function unconfirmedLine(out: Out, now: number): RowLine {
  if (out.result) return resultLine(out.result, out.machine)
  const label = pressLabel('unconfirmed', { action: out.action, text: out.label, reply: out.reply?.text })

  return { text: label, tone: 'muted', source: { is: 'unconfirmed', label, at: now } }
}

/** A press the look could not send, in the words the hosts use for one. */
export function notSentLine(reason: string): RowLine {
  const source: Feedback = { is: 'notSent', reason, retry: null }

  return { text: feedbackText(source, 'herdr'), tone: 'error', source }
}

/** A press no host took by the give-up time, once the look has taken its file back. */
export const notAppliedLine = (out: Out, agent: string): RowLine =>
  out.result
    ? resultLine(out.result, out.machine)
    : notSentLine(`${agent} didn't pick this up within ${GIVE_UP_MS / 1000} seconds.`)

/** How a press ends that its host can't be told of: as the look's own opens went, or as not sent. */
export const untoldLine = (out: Out, agent: string): RowLine =>
  out.result ? resultLine(out.result, out.machine) : notSentLine(notTakingPressesReason(agent))

/** Why a press that Herdr stopped before any of it ran was not sent. */
export const NEVER_STARTED = 'Herdr was too busy to send this.'

/** The line of press `p`, which Herdr stopped before any of it ran. A reply, answers or a Merge is named in it. */
export function neverStartedLine(p: RowPress | PrPress): RowLine {
  const line = notSentLine(NEVER_STARTED)
  const work = ownWork(p)
  if (work === null) return line
  const text = `${work} not sent: ${NEVER_STARTED}`

  return { ...line, text, unsent: text }
}

/** The line of a row whose reply or Merge was not sent, with `line` in front unless it says that a press went well. */
export function besideUnsent(line: RowLine | null, unsent: RowLine): RowLine {
  const isTold = line !== null && line.unsent === undefined && !isDoneResult(line.source)
  return isTold ? { ...unsent, text: `${line.text} · ${unsent.unsent}` } : unsent
}

/** A press the host refused, in its own words, which say that nothing was sent. */
export const refusedLine = (why: string): RowLine => ({
  text: why,
  tone: 'error',
  source: { is: 'notSent', reason: why, retry: null },
})

/** A press that ended without a host applying it. */
export const notAppliedText = (why: string): RowLine => ({
  text: `Not applied: ${why}`,
  tone: 'error',
  source: { is: 'notSent', reason: why, retry: null },
})

/** How a press the look sent ended, for its sender, by the id the sender gave it. */
export type Ended = { sender: PressSender; uiPressId: number; outcome: SettledOutcome }

/**
 * Whether a button that presses `press` draws out: a press of its own action on its row is out and not drawn applied.
 * The goal's buttons all draw out while one is, as the Codex tab's do.
 */
export function isButtonOut(outs: readonly RowOut[], press: RowPress | PrPress): boolean {
  const rowId = pressRowId(press)
  const action = outAction(press)

  return outs.some(o => !o.shown && o.rowId === rowId && (rowId === GOAL_KEYS_ID || o.action === action))
}

const withOutButtons = (buttons: Button[], outs: readonly Out[]): Button[] =>
  buttons.map(b =>
    b.does.is === 'press' && isButtonOut(outs, b.does.press) ? { ...b, label: b.outLabel ?? b.label, isOut: true } : b,
  )

/** Whether `line` says a press on its row did not reach its host, or may not have. */
export const isUndelivered = (line: RowLine): boolean =>
  line.above !== undefined || line.source.is === 'notSent' || line.source.is === 'unconfirmed'

/** `line` of a press of kind `kind`, marked when it says why an open did not go out. */
export const lineOfKind = (line: RowLine, kind: PressKind | null): RowLine =>
  kind === 'local' && line.source.is === 'notSent' ? { ...line, isOpen: true } : line

/** How a press that no host applied ended, for its sender. */
export const refusedOutcome = (error: string | null, isMadeAgain: boolean) => ({
  error,
  note: null,
  isUnconfirmed: false,
  ...(isMadeAgain ? { isMadeAgain } : {}),
})

/** Whether `line` is an open's or copy's: how it went, or why it did not go out. */
export const isOpenLine = (line: RowLine): boolean => line.source.is === 'local' || line.isOpen === true

/** Whether `line` says that an open or copy failed or did not go out. */
export const isFailedOpen = (line: RowLine): boolean =>
  isOpenLine(line) && (line.isOpen === true || isFailure(shownResultOf(line)))

const outByRow = (outs: readonly Out[]) => new Map(outs.flatMap(o => (o.shown ? [] : [[o.rowId, o] as const])))

/** What the look's presses put on a row: the press under way, or how it ended. */
export function rowLineOf(outs: readonly Out[], lines: Record<string, RowLine>): (id: string) => RowLine | null {
  const byRow = outByRow(outs)

  return id => {
    const out = byRow.get(id)
    const refused = lines[id]
    const source = out?.pending
    const isRefusedAlone = refused !== undefined && !(refused.isKept && source?.is === 'local')
    if (!source || isRefusedAlone) return refused ?? null
    const above = refused && { above: refused }
    if (out.result) return { ...resultLine(out.result, out.machine), source, ran: out.result, ...above }

    return { text: feedbackText(source, 'herdr'), tone: 'muted', source, ...above }
  }
}

/**
 * The blocks with the look's presses drawn: a button whose own press is out draws out, as `isButtonOut` says, and the row's
 * line reads the press under way, how the look's own opens went, or why a press ended unreported, in place of the line
 * the publish gave. While the press is out, its line reads as the press under way, wherever a look places that, unless
 * its kind holds the row's status, as `holdsStatusWhileOut` says, or a later press on its row was refused, which reads
 * why it was not sent. A note's button says what its press did, so the note's line reads only how one failed. A shown
 * press draws as applied, so its row draws no press out. The goal's bar hides while a typed
 * goal is out, as `isGoalBarShown` says, since the session still holds the old goal.
 */
export function drawOuts(blocks: Block[], outs: readonly Out[], lines: Record<string, RowLine>): Block[] {
  if (outs.length === 0 && Object.keys(lines).length === 0) return blocks
  const byRow = outByRow(outs)
  const lineOf = rowLineOf(outs, lines)
  const joinedOver = (id: string, published: PressLine | null) => {
    const line = lineOf(id)
    return line
      ? joinedLine(overPublished(line, published && { ...published, source: published.source ?? null }))
      : published
  }
  const isSavingGoal = byRow.get(GOAL_KEYS_ID)?.action === 'type'
  const isBarShown = isGoalBarShown(isSavingGoal ? 'saving' : null)
  const shown = isBarShown ? blocks : blocks.filter(b => !(b.kind === 'note' && b.bar))

  return shown.map((b): Block => {
    if (b.kind === 'row')
      return { ...b, buttons: withOutButtons(b.buttons, outs), feedback: overPublished(lineOf(b.id), b.feedback) }
    if (b.kind === 'pr' || b.kind === 'line' || b.kind === 'banner')
      return { ...b, buttons: withOutButtons(b.buttons, outs), feedback: joinedOver(b.id, b.feedback) }
    if (b.kind === 'empty' && b.under) {
      const under = {
        ...b.under,
        buttons: withOutButtons(b.under.buttons, outs),
        feedback: joinedOver(b.under.id, b.under.feedback),
      }
      return { ...b, under }
    }
    if (b.kind === 'note' && b.pressRow !== undefined) {
      const feedback = lines[b.pressRow] ?? (byRow.has(b.pressRow) ? null : b.feedback)
      return { ...b, buttons: withOutButtons(b.buttons ?? [], outs), feedback }
    }
    if (b.kind === 'status' || b.kind === 'heading') return { ...b, buttons: withOutButtons(b.buttons, outs) }
    if (b.kind === 'result') {
      const [open] = withOutButtons(b.buttons, outs)
      return withResultLine(open ? { ...b, buttons: [open] } : b, lineOf(b.id))
    }
    if (b.kind === 'since')
      return {
        ...b,
        decided: b.decided.map(c => ({
          ...c,
          buttons: byRow.get(c.id)?.action === 'type' ? [] : withOutButtons(c.buttons, outs),
          feedback: joinedOver(c.id, c.feedback),
        })),
      }

    return b
  })
}

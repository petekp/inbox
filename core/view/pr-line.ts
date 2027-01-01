import type { LastAction, PrView } from '../../types'
import { prNumberText } from '../domain/forge'
import { blockingChecks } from '../domain/pr-checks'
import { capitalized } from '../domain/press-labels'
import { prNeedsYou, threadsOnYou, waitsForApproval } from '../domain/prs'
import type { IsThreadSent } from '../domain/prs'
import { plural } from '../domain/text'
import { messagePressOf, pressesOf } from '../domain/kept-presses'
import { feedbackText, feedbackTone, isFailure, pressStatus } from './feedback'
import type { PressState } from './feedback'
import { again, lastPressOf, openPrLabel, PR_READ_FIRST_LABELS, pressOutLabel, pressRowId, prRetryOf } from './pr-press'
import type { PrAction } from './pr-press'
import { cancelKey, isCancelOffered } from './held-cancel'
import { prMarkPresses } from './pr-hand-overs'
import { checkRowId, prMarkId, prRowOf, shownReadiness, threadRowId } from './pr-rows'
import { checkActions, prBlockActions, threadActions } from './pr-tab'
import { REVIEWER_TEXT, reviewWaitOf } from './review-wait'
import { actionStatus } from './row-presses'
import type { StatusKey } from './status-keys'
import type { StatusStall } from './status-page'
import type { PrSync } from './sync-state'
import { SETTLED_MS } from './timing'

/** A PR press made on the Status page. It is the PRs tab's own press, so it records on the same row and sends the same message. */
export type PrLinePress =
  | { action: 'pr-open' | 'pr-merge' | 'pr-conflicts' | 'pr-address-all' | 'pr-ask-review'; ref: string }
  | { action: 'check-fix' | 'check-rerun'; ref: string; check: string }
  | { action: 'thread-address'; ref: string; thread: string }

/** One PR of a step or of other work on the Status page: its number, and the line that says where it stands. */
export type PrLine = {
  id: string
  ref: string
  /** "#12", or "!12" on GitLab. */
  number: string
  /** Shown while a pointer rests on the number, in a look with tooltips. */
  title: string
  /** Where it stands, or why a press on it failed. Null while the last read is too old to say it is ready. */
  state: StatusStall | null
  /** The number's press. Null for a PR the session no longer tracks. */
  open: StatusKey | null
  opening: 'opening' | 'opened' | null
  /** The one button for what the line says is left to do, or null. */
  key: StatusKey | null
}

/** The pressed rows of each PR by its ref: the PR's own row, and those of its threads and checks. */
type PressedPrRows = ReadonlyMap<string, readonly (readonly [rowId: string, last: LastAction])[]>

type LineContext = { sync: PrSync; isSent: IsThreadSent; presses: PressState; pressedRows: PressedPrRows }

const HOTKEYS: Record<PrLinePress['action'], string> = {
  'pr-open': 'o',
  'pr-merge': 'm',
  'pr-conflicts': 'r',
  'pr-address-all': 'a',
  'pr-ask-review': 'a',
  'check-fix': 'f',
  'check-rerun': 'r',
  'thread-address': 'a',
}

/** The hand-offs that record on the PR's own row. */
const PR_ROW_MOVES = ['pr-merge', 'pr-address-all', 'pr-conflicts'] as const
type PrRowMove = (typeof PR_ROW_MOVES)[number]
type HandOff =
  | { action: PrRowMove; ref: string }
  | { action: 'check-fix'; ref: string; check: string }
  | { action: 'thread-address'; ref: string; thread: string }

const isLinePress = (p: PrAction['press']): p is PrLinePress => p.action in HOTKEYS

/** `reason` in the page's words: "2 checks failed" where the PRs tab says "2 failing checks". */
function reasonText(pr: PrView, reason: string): string {
  const checks = blockingChecks(pr)
  const [first] = checks
  if (pr.mergeable === 'CONFLICTING' || first === undefined) return reason
  const count = checks.filter(c => c.bucket === first.bucket).length

  return `${plural(count, 'check', 'checks')} ${first.bucket === 'cancelled' ? 'cancelled' : 'failed'}`
}

function standsText(pr: PrView, { sync, isSent }: LineContext): string | null {
  const shown = shownReadiness(pr, sync, isSent, 'the agent')
  if (shown === null) return null
  const { status, head, reason } = shown
  const isOnPerson = prNeedsYou(pr, isSent) || pr.mergeBlocker?.isOnPerson === true
  const isDraftAlone = status === 'draft' && !isOnPerson
  if (reason === null || isDraftAlone) return head
  if (status === 'draft') return `${head}, ${reasonText(pr, reason)}`
  if (status === 'blocked') return capitalized(reasonText(pr, reason))
  const isReviewerNext = pr.reviewDecision === 'CHANGES_REQUESTED'

  return isReviewerNext ? REVIEWER_TEXT : capitalized(reason)
}

/** The PRs tab's button for the PR's own hand-off `action`, whose press is out or was not sent. */
function pressedMove(pr: PrView, action: PrRowMove, presses: PressState): PrAction | undefined {
  const row = prMarkPresses(pr, presses)
  const isOut = row.out.includes(action)
  if (!isOut && prRetryOf(row.sent, pr.ref, null)?.press.action !== action) return undefined

  return {
    press: { action, ref: pr.ref },
    label: again(row, action, PR_READ_FIRST_LABELS[action]),
    kind: 'handoff',
    emphasis: 'normal',
    isOut,
  }
}

/** The PRs tab's actions for what `standsText` names. Each check has its own there. */
function movesOf(pr: PrView, { sync, isSent, presses }: LineContext): PrAction[] {
  const onPr = prBlockActions(pr, isSent, null, presses, sync).actions
  const named = (actions: PrAction[], ...names: PrAction['press']['action'][]) =>
    actions.filter(a => a.isRetry !== true && names.includes(a.press.action))
  if (pr.mergeable === 'CONFLICTING') return named(onPr, 'pr-conflicts')

  const checks = blockingChecks(pr)
  const [first] = checks
  if (first !== undefined)
    return checks
      .filter(c => c.bucket === first.bucket)
      .flatMap(c => named(checkActions(pr, c, presses).actions, 'check-fix', 'check-rerun'))
  if (pr.mergeBlocker?.isOnPerson === true) return []

  const threads = threadsOnYou(pr, isSent)
  const [thread] = threads
  if (thread !== undefined && threads.length === 1)
    return named(threadActions(pr, thread, presses).actions, 'thread-address')
  const row = lastPressOf(presses, prMarkId(pr.ref), pr.fetchedAt)
  if (thread !== undefined)
    return named(onPr, 'pr-address-all').map(a => ({
      ...a,
      label: again(row, 'pr-address-all', PR_READ_FIRST_LABELS['pr-address-all']),
    }))
  const merge = named(onPr, 'pr-merge')
  const isReadOld = shownReadiness(pr, sync, isSent, 'the agent') === null
  const pressedMerge = isReadOld ? pressedMove(pr, 'pr-merge', presses) : undefined

  return pressedMerge === undefined ? merge : [pressedMerge]
}

/** The hand-off saved as `action` on row `rowId` of PR `ref`, or null for another PR's row or another press. */
function handOffOn(ref: string, rowId: string, action: string): HandOff | null {
  const threadStart = threadRowId(ref, '')
  const checkStart = checkRowId(ref, '')
  if (action === 'thread-address' && rowId.startsWith(threadStart))
    return { action, ref, thread: rowId.slice(threadStart.length) }
  if (action === 'check-fix' && rowId.startsWith(checkStart))
    return { action, ref, check: rowId.slice(checkStart.length) }
  const move = PR_ROW_MOVES.find(m => m === action)

  return move !== undefined && rowId === prMarkId(ref) ? { action: move, ref } : null
}

/** The PR rows among `lastActions`, in their order there. */
export function pressedPrRows(lastActions: PressState['lastActions']): PressedPrRows {
  const rowsOf = new Map<string, [string, LastAction][]>()
  for (const [rowId, last] of Object.entries(lastActions)) {
    const ref = prRowOf(rowId)?.ref
    if (ref === undefined) continue
    const rows = rowsOf.get(ref)
    if (rows === undefined) rowsOf.set(ref, [[rowId, last]])
    else rows.push([rowId, last])
  }

  return rowsOf
}

/** The last hand-off still out on `pr`, also when its thread or check is gone from the PR or the line names another problem. */
function moveStillOut(pr: PrView, { presses, pressedRows }: LineContext): PrAction | undefined {
  const outs = (pressedRows.get(pr.ref) ?? []).flatMap(([rowId, last]) =>
    pressesOf(last).flatMap(({ action, at }) => {
      const press = handOffOn(pr.ref, rowId, action)
      const isOut = press !== null && lastPressOf(presses, rowId, pr.fetchedAt).out.includes(action)

      return isOut ? [{ press, at }] : []
    }),
  )
  const [latest] = outs.toSorted((x, y) => y.at - x.at)
  if (latest === undefined) return undefined
  const { press } = latest

  return { press, label: PR_READ_FIRST_LABELS[press.action], kind: 'handoff', emphasis: 'normal', isOut: true }
}

/** The one button: a press still out, then one that failed, then the first not handed off yet, then the first. */
function moveOf(pr: PrView, on: LineContext): PrAction | undefined {
  const { presses } = on
  const moves = movesOf(pr, on)
  const isFailed = ({ press }: PrAction) => isLinePress(press) && pressNote(pr, press, presses) !== null
  const isNew = ({ press }: PrAction) =>
    !pressesOf(presses.lastActions[pressRowId(press)]).some(p => p.action === press.action)
  const out = moves.find(a => a.isOut) ?? moveStillOut(pr, on)

  return out ?? moves.find(isFailed) ?? moves.find(isNew) ?? moves[0]
}

function keyOf(move: PrAction | undefined, presses: PressState): StatusKey | null {
  if (move === undefined || !isLinePress(move.press)) return null
  const { press, label, kind, isOut } = move
  const rowId = pressRowId(press)
  const sent = messagePressOf(presses.lastActions[rowId], press.action)
  const status = sent ? pressStatus(rowId, sent, presses.turns, presses.now) : null
  const outLabel = pressOutLabel(press.action, label, status)

  return {
    press,
    label: isOut ? outLabel : label,
    outLabel,
    hotkey: HOTKEYS[press.action],
    kind,
    emphasis: 'normal',
    ...(isOut ? { isOut: true as const } : {}),
  }
}

/** Why `press` on `pr` failed, or that nothing confirmed it. A read of the PR since then clears a failed read or open. */
function pressNote(pr: PrView, press: PrLinePress, presses: PressState): StatusStall | null {
  const rowId = pressRowId(press)
  const f = actionStatus(rowId, presses.lastActions[rowId], press.action, presses, pr.fetchedAt)
  if (f === null || !(isFailure(f) || f.is === 'unconfirmed')) return null

  return { text: feedbackText(f, 'desktop'), tone: feedbackTone(f) }
}

/** What the message held on the PR's own row reads, with the Cancel that takes it back, or null once it left. */
function heldOn(pr: PrView, { lastActions, turns, now }: PressState): { state: StatusStall; key: StatusKey } | null {
  const rowId = prMarkId(pr.ref)
  const held = pressesOf(lastActions[rowId]).find(press => isCancelOffered(press, now))
  const f = held ? pressStatus(rowId, held, turns, now) : null

  return f && { state: { text: feedbackText(f, 'desktop'), tone: feedbackTone(f) }, key: cancelKey(rowId) }
}

function openingOf(last: LastAction | undefined, now: number): PrLine['opening'] {
  const result = pressesOf(last).find(press => press.action === 'pr-open')?.result
  if (result === undefined) return null
  if (result.state === 'pending') return 'opening'

  return result.state === 'done' && now - result.at < SETTLED_MS ? 'opened' : null
}

const openPress = (ref: string) => ({ action: 'pr-open', ref }) as const

const openKey = (ref: string, opening: PrLine['opening']): StatusKey => ({
  press: openPress(ref),
  label: openPrLabel(ref),
  hotkey: HOTKEYS['pr-open'],
  kind: 'local',
  emphasis: 'quiet',
  ...(opening === 'opening' ? { isOut: true as const } : {}),
})

export type LinkedPrLine = Omit<PrLine, 'id'>

/** What the Status page shows for open PR `pr`, and whether that says it waits for a reviewer. */
export function prLineOf(pr: PrView, on: LineContext): { line: LinkedPrLine; isReviewSaid: boolean } {
  const { presses } = on
  const { lastActions, turns, now } = presses
  const last = lastActions[prMarkId(pr.ref)]
  const review = reviewWaitOf(pr, { last, turns, isSent: on.isSent, now })
  const next = moveOf(pr, on)
  const stands = standsText(pr, on)
  const pressShown = next?.press ?? (stands === null ? ({ action: 'pr-merge', ref: pr.ref } as const) : null)
  const note =
    pressNote(pr, openPress(pr.ref), presses) ??
    (pressShown !== null && isLinePress(pressShown) ? pressNote(pr, pressShown, presses) : null)
  const opening = openingOf(last, now)
  const held = heldOn(pr, presses)

  return {
    line: {
      ref: pr.ref,
      number: prNumberText(pr.ref, pr.number),
      title: pr.title,
      state: note ?? held?.state ?? review?.state ?? (stands === null ? null : { text: stands, tone: 'muted' }),
      open: openKey(pr.ref, opening),
      opening,
      key: held?.key ?? keyOf(next, presses) ?? review?.askAgain ?? null,
    },
    isReviewSaid: review !== null || waitsForApproval(pr, on.isSent) || stands === REVIEWER_TEXT,
  }
}

/** What the page shows for a PR that merged or closed, until a Status call has read it. */
export function endedPrLine(
  { ref, title, state }: { ref: string; title: string; state: string },
  isTracked: boolean,
  { lastActions, now }: Pick<PressState, 'lastActions' | 'now'>,
): LinkedPrLine {
  const opening = openingOf(lastActions[prMarkId(ref)], now)

  return {
    ref,
    number: prNumberText(ref),
    title,
    state: { text: state, tone: 'muted' },
    open: isTracked ? openKey(ref, opening) : null,
    opening,
    key: null,
  }
}

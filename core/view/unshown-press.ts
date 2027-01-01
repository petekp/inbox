import type { PressKind } from '../../types'
import { holdsStatusWhileOut, rowAgeAt } from './feedback'
import type { Feedback } from './feedback'
import { cancelReply } from './choice-reply'
import { pressRowId } from './pr-press'
import { pendingResult } from './pressed'
import type { Effect } from './press-reducer'
import { lastActionKey, type SessionView } from './session-view'
import type { RowView } from './rows'
import { isPrLinePress } from './status-keys'
import type { StatusKey } from './status-keys'
import type { StatusPage } from './status-page'
import type { StepsPage } from './steps-left'
import { withPrLines } from './steps-rows'
import type { NoteChoice, StepsNote } from './steps-note'
import type { PressOut } from './ui-controller-types'

/** What a press that sends reads on its row from the moment of the press until the host records it. */
export const SENDING = 'Sending…'

/** The status of a press that sends, from `at` until its host records it. */
export const sendingFeedback = (at: number): Feedback => ({ is: 'sending', label: SENDING, at, sentAt: at })

/**
 * The latest press out on row or PR line `id` that `view` does not show yet, or null. The view shows a press once its
 * row's last action differs from the one it had when pressed, as a saved pending result or a new action does. A reply
 * is never out, so it counts as none. With `action`, only presses of that action count, so a button stays out under a
 * later press of another on its row.
 */
export function unshownPressOut(
  pressesOut: Readonly<Record<number, PressOut>>,
  view: Pick<SessionView, 'lastActions'>,
  id: string,
  action?: string,
): PressOut | null {
  const out = Object.values(pressesOut)
    .filter(p => p.rowId === id && !p.isReply && (action === undefined || p.action === action))
    .pop()
  if (!out || lastActionKey(view, id) !== out.lastBefore) return null

  return out
}

/**
 * The status of row `id` while a reply sent on it is out and `view` does not show it yet, or null. The reply's field
 * closes at its press, so the row reads `SENDING` from then until its host records the reply, or until the person takes
 * it back.
 */
function unshownReplyFeedback(
  pressesOut: Readonly<Record<number, PressOut>>,
  view: Pick<SessionView, 'lastActions'>,
  id: string,
): Feedback | null {
  const out = Object.values(pressesOut)
    .filter(p => p.rowId === id && (p.isReply || p.action === 'undo'))
    .pop()

  return out?.isReply && lastActionKey(view, id) === out.lastBefore ? sendingFeedback(out.at) : null
}

/**
 * `note` with each choice whose reply is out reading `SENDING`, until its host records it. Cancel is drawn out from
 * then on, and while it is out itself, so no line under it moves.
 */
function withUnshownChoices(
  note: StepsNote,
  view: Pick<SessionView, 'lastActions'>,
  pressesOut: Readonly<Record<number, PressOut>>,
): StepsNote {
  const withPressOut = (c: NoteChoice): NoteChoice => {
    // An older server sends a newer tab a choice with no reply.
    if (!('reply' in c)) return { ...(c as Omit<NoteChoice, 'reply'>), reply: { key: null, result: null } }
    const cancelOut: StatusKey = { ...cancelReply(c.id), isOut: true }
    if (unshownReplyFeedback(pressesOut, view, c.id) !== null)
      return { ...c, reply: { key: cancelOut, result: { text: SENDING, tone: 'muted' } } }
    const isCancelOut = Object.values(pressesOut).some(p => p.rowId === c.id && p.action === 'undo')
    const isTakenBack = c.reply.key?.press.action === 'type-choice'

    return isCancelOut && !isTakenBack ? { ...c, reply: { ...c.reply, key: cancelOut } } : c
  }

  return { ...note, decided: note.decided.map(withPressOut) }
}

/** `steps` with each PR press that is out drawn so, until its host records it. */
function withUnshownPrPresses(
  steps: StepsPage,
  view: Pick<SessionView, 'lastActions'>,
  pressesOut: Readonly<Record<number, PressOut>>,
): StepsPage {
  return withPrLines(steps, pr => {
    const isOut = (key: StatusKey | null): key is StatusKey => {
      const press = key?.press
      if (press === undefined || !isPrLinePress(press)) return false

      return unshownPressOut(pressesOut, view, pressRowId(press), press.action) !== null
    }
    const { open, key } = pr

    return {
      ...pr,
      ...(isOut(open) ? { open: { ...open, isOut: true }, opening: 'opening' } : {}),
      ...(isOut(key) ? { key: { ...key, label: key.outLabel ?? key.label, isOut: true } } : {}),
    }
  })
}

/** `page` with the button that opens what its met goal made drawn out while its press is out, until its host records it. */
function withUnshownOpen(
  page: StatusPage,
  view: Pick<SessionView, 'lastActions'>,
  pressesOut: Readonly<Record<number, PressOut>>,
): StatusPage {
  const { goal } = page
  const result = goal?.result
  if (!result || unshownPressOut(pressesOut, view, result.id, result.key.press.action) === null) return page
  const key = { ...result.key, label: result.key.outLabel ?? result.key.label, isOut: true as const }

  return { ...page, goal: { ...goal, result: { ...result, key, note: null } } }
}

/** `steps` with no PR lines where an older server sent none. It still sends each PR as a row under its step. */
const withPrsKnown = (steps: StepsPage): StepsPage => ({
  ...steps,
  steps: steps.steps.map(s => ({ ...s, prs: s.prs ?? [] })),
  otherPrs: steps.otherPrs ?? null,
})

/**
 * `view` with each PR press that is out as `withUnshownPrPresses` gives it, an open of what the met goal made as
 * `withUnshownOpen` gives it, and each row whose reply is out
 * reading `unshownReplyFeedback` in place of its own status. The row keeps its age until its host records the reply, as
 * `rowAgeAt` gives it.
 */
export function withUnshownReplies<
  V extends Pick<SessionView, 'lastActions' | 'needsYou' | 'findings' | 'statusPage' | 'steps'>,
>(view: V, pressesOut: Readonly<Record<number, PressOut>>): V {
  const sending = (r: RowView): RowView => {
    const feedback = unshownReplyFeedback(pressesOut, view, r.id)
    if (feedback?.is !== 'sending') return r

    return { ...r, feedback: { ...feedback, at: rowAgeAt(r.feedback, r.at) ?? feedback.at } }
  }

  // An older Codex server sends a view with no steps to a newer tab.
  const steps = view.steps && withUnshownPrPresses(withPrsKnown(view.steps), view, pressesOut)

  return {
    ...view,
    statusPage: withUnshownOpen(view.statusPage, view, pressesOut),
    needsYou: {
      ...view.needsYou,
      questions: view.needsYou.questions.map(sending),
      tasks: view.needsYou.tasks.map(sending),
      prs: view.needsYou.prs.map(sending),
    },
    findings: { ...view.findings, rows: view.findings.rows.map(sending) },
    ...(steps && {
      steps: { ...steps, note: steps.note && withUnshownChoices(steps.note, view, pressesOut) },
    }),
  }
}

/**
 * What a row reads while a press of `kind` is out and its host has not recorded it: the opens and copies it runs, as
 * "Opening plan.md…", or `SENDING`. Null for a Mark press, which keeps the status the row drew, as
 * `holdsStatusWhileOut` says.
 */
export function unshownPressFeedback(kind: PressKind | null, effects: readonly Effect[], at: number): Feedback | null {
  if (holdsStatusWhileOut(kind)) return null
  if (effects.some(e => e.kind !== 'send')) return { is: 'local', result: pendingResult([...effects], at) }

  return sendingFeedback(at)
}

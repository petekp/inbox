import {
  besideNotSent,
  feedbackText,
  feedbackTone,
  type Feedback,
  holdsStatusWhileOut,
  statusPlaces,
  type FeedbackTone,
} from '../../core/view/feedback'
import type { DrawnAfter } from './tab-held-after'
import { tabState } from './tab-state'
import type { Row } from './tab-state'
import { errorOf } from './tab-ui'
import { outOn, outPending } from './tab-press'
import { stepLines } from './tab-line-steps'
import type { TextLine } from './tab-line-steps'
import { feedbackLabel, noteOf, isFeedbackShown } from './tab-parts'
import { statusLinesOf, statusMotion, type StatusLine } from './tab-status-part'

/**
 * A row's press as its line draws it: whether one is out or still sending, and the status it shows. A Mark press out
 * keeps the status the row drew before it, as `holdsStatusWhileOut` says, and only its side column reads "Sending…".
 */
export function pressOf(row: Row): Press {
  const out = outOn(row.id)
  const isStatusOut = out !== null && !holdsStatusWhileOut(out.kind)
  const ownPending = outPending(tabState.view, row.id, out !== null && !isStatusOut)
  const isSending = out !== null && out.pending === null
  const isStatusSending = isSending && isStatusOut
  const f = isFeedbackShown(row) ? row.feedback : null
  const pending = ownPending && besideNotSent(ownPending, f)
  const lineOf = (status: Feedback): PlacedStatus => ({
    text: (pending ? feedbackText(status, 'codex') : feedbackLabel(row, status)) ?? '',
    tone: isStatusOut && status.is !== 'notSent' ? 'muted' : feedbackTone(status),
    result: isStatusOut ? null : status,
  })
  const placesIn = (isOpen: boolean): StatusPlaces => {
    const { atTitle, underActions } = statusPlaces(isStatusSending ? null : (pending ?? f), isOpen)

    return { atTitle: atTitle && lineOf(atTitle), underActions: underActions && lineOf(underActions) }
  }

  return {
    isStatusOut,
    pending,
    isSending,
    isStatusSending,
    f,
    places: { open: placesIn(true), closed: placesIn(false) },
  }
}

/** A status as one place of the row draws it. `result` is the saved press result it reads, or null while a press out takes the status. */
type PlacedStatus = { text: string; tone: FeedbackTone; result: Feedback | null }

type StatusPlaces = { atTitle: PlacedStatus | null; underActions: PlacedStatus | null }

type Press = {
  /** A press is out and its status takes the row's. */
  isStatusOut: boolean
  pending: ReturnType<typeof outPending>
  isSending: boolean
  /** The press is sending and its status takes the row's: the line draws none until the reply. */
  isStatusSending: boolean
  f: Row['feedback']
  /** What the row's open and closed forms say at the title and under the buttons, as `statusPlaces` places it. */
  places: { open: StatusPlaces; closed: StatusPlaces }
  /** The status the row's line drew after its title, which the form a row leaves keeps. */
  after?: DrawnAfter | null
}

/** The press each row's line last drew, which the form a row leaves keeps while it fades out. */
export const drawnPresses = new Map<string, Press>()

type PressLine = TextLine & Pick<PlacedStatus, 'tone' | 'result'>

/** The press status under each open row's buttons, and the status lines above them, as this draw steps them. */
export const pressLines = new Map<string, PressLine[]>()
export const pressMotion = (id: string) => `press-${id}`
export const statusLines = new Map<string, StatusLine[]>()

let lastPressLines = new Map<string, PressLine[]>()
let lastStatusLines = new Map<string, StatusLine[]>()

const statusTextOf = (row: Row) => ({ foldNote: row.fold?.note ?? null, note: noteOf(row.id), error: errorOf(row.id) })

/** The lines the form a row leaves drew last, kept while the form it turned back to draws a panel of its own. */
export const leftPanelLines = new Map<string, { press: PressLine[]; status: StatusLine[] }>()

/** Keeps row `id`'s last panel lines for the form it leaves while `isBeside`: its new form draws its own panel. */
export function keepLeftPanelLines(id: string, isBeside: boolean) {
  if (!isBeside) leftPanelLines.delete(id)
  else if (!leftPanelLines.has(id))
    leftPanelLines.set(id, { press: lastPressLines.get(id) ?? [], status: lastStatusLines.get(id) ?? [] })
}

/** Starts a draw's step of the panel lines. Each row's lines move from the ones the last draw drew. */
export function startPanelLines() {
  lastPressLines = new Map(pressLines)
  lastStatusLines = new Map(statusLines)
  pressLines.clear()
  statusLines.clear()
}

/**
 * Steps the lines an open row's panel draws, on any tab: its press status under its buttons and its status lines above
 * them. Each grows in when it shows, faint at once while the row's press is out or just answered, and closes from its
 * place when it goes. `press` is the press the row's line last
 * drew, for a row that draws the form it leaves.
 */
export function stepPanelLines(row: Row, press = pressOf(row), now: number, changed: Set<string>, kept: Set<string>) {
  const { underActions } = press.places.open
  const lines = underActions ? [{ id: row.id, ...underActions }] : []
  const isPressed = outOn(row.id) !== null || tabState.answeredRows.has(row.id)
  pressLines.set(row.id, stepLines(lines, lastPressLines.get(row.id), pressMotion, now, changed, kept, isPressed))
  const status = statusLinesOf(row.id, statusTextOf(row))
  statusLines.set(row.id, stepLines(status, lastStatusLines.get(row.id), statusMotion, now, changed, kept, isPressed))
}

/** Keeps the panel lines a row drew last, unstepped, for a row drawn again from an earlier draw, as a settling PR block's. */
export function keepPanelLines(id: string, kept: Set<string>) {
  const press = lastPressLines.get(id)
  const status = lastStatusLines.get(id)
  if (press) pressLines.set(id, press)
  if (status) statusLines.set(id, status)
  for (const l of press ?? []) kept.add(pressMotion(l.id))
  for (const l of status ?? []) kept.add(statusMotion(l.id))
}

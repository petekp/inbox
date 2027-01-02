// One session's points pages on this device, and what an event of the shared controller does to them.

import { pointsPage } from '../../core/view/points-page'
import { notesOf, reduceUi } from '../../core/view/ui-controller'
import { holdsOf } from '../../core/view/ui-controller-reply'
import type { UiEvent } from '../../core/view/ui-controller-types'
import { sessionView } from '../../core/view/session-view'
import type { SessionView } from '../../core/view/session-view'
import { SETTLED_MS } from '../../core/view/timing'
import type { LookConfig, PointAnswer, PointSpot, UiState } from '../../types'
import type { Args, Result } from '../app.contract'
import { sessionOf } from '../points-source'
import type { PointsSource } from '../points-source'

export type Moved = Result<'movePoints'>
export type Sent = Args<'movePoints'>[0][number]
export type Move = Args<'movePoints'>[1]
export type Press = Moved['presses'][number]

export const EXACT_LOOK: LookConfig = {
  runningMarks: 'pulse',
  titleTint: 'self',
  undoClock: 'session',
  countsClicks: true,
  canLoseSends: true,
}
const FACTS: UiState['host'] = { isFetchingPrs: false, hasAsksBlocker: false, lastTypedMessageAt: null }
/** A move can ask for a read, whose own changes can ask for one more. */
const MOST_READS = 3

export type Known = { sent: Sent; source: PointsSource }

/**
 * A Cancel of the answers `points` that press `pressId` takes back on question `rowId`. They were sent at `heldAt`. `end`
 * is what the client said as it ended, "" for no error, or null before.
 */
export type Cancel = {
  pressId: number
  rowId: string
  points: Record<string, PointAnswer>
  heldAt: number | undefined
  end: string | null
}

/** What the person typed and sent in a session, with the Cancels that the session has not shown the end of. */
export type Kept = { ui: UiState; cancels: Cancel[] }
export type Session = Kept & { known: Known }

export const viewOf = ({ ui, known: { source } }: Pick<Session, 'ui' | 'known'>, now: number): SessionView =>
  sessionView(sessionOf(source), now, SETTLED_MS, holdsOf(ui, now), notesOf(ui), false, undefined, source.otherMachine)

/** The press that `move` makes on the page, or null when its button has nothing to send. */
function pressOf(ui: UiState, view: SessionView, move: Move): UiEvent | null {
  if (move.type === 'undo') return { type: 'press', press: { action: 'undo', id: move.id }, by: 'click' }
  const page = pointsPage(ui, view, 'codex')
  const press = (move.type === 'send-all-good' ? page?.allGood : page?.send)?.press

  return press ? { type: 'press', press, by: 'click' } : null
}

/** A place on a picture as the page of the iPhone app writes it: its shares across and down, then "before" on the earlier picture. */
export const spotText = (spot: PointSpot | null) =>
  spot === null ? '' : [spot.x, spot.y, ...(spot.isOnBefore ? ['before'] : [])].join(',')

function spotIn(text: string): PointSpot | undefined {
  const [x = '', y = '', picture] = text.split(',')
  if (x === '' || y === '') return undefined

  return { x: Number(x), y: Number(y), ...(picture === 'before' ? { isOnBefore: true } : {}) }
}

export function eventOf(ui: UiState, view: SessionView, move: Move): UiEvent | null {
  switch (move.type) {
    case 'open-points':
      return { type: 'open-points', id: move.id }
    case 'leave-points':
    case 'point-comment-done':
      return { type: move.type }
    case 'point-show':
    case 'point-ok':
      return { type: move.type, name: move.name }
    case 'point-field': {
      const spot = spotIn(move.text)

      return { type: 'point-field', name: move.name === '' ? null : move.name, ...(spot ? { spot } : {}) }
    }
    case 'point-spot': {
      const spot = spotIn(move.text)

      return spot ? { type: 'point-spot', name: move.name, spot } : null
    }
    case 'point-comment':
      return { type: 'point-comment', text: move.text }
    case 'point-flip':
      return { type: 'point-flip', isBefore: move.isOn }
    case 'press-settled':
      return {
        type: 'press-settled',
        pressId: move.pressId,
        outcome: { error: move.text === '' ? null : move.text, note: null, isUnconfirmed: move.isOn },
      }
    case 'send':
    case 'send-all-good':
    case 'undo':
      return pressOf(ui, view, move)
    case 'read':
    case 'restore':
      return { type: 'read', host: FACTS }
    default:
      throw new Error(`Unknown move on the points page: ${move.type}`)
  }
}

/** `at` after `first`, with the press its host sends for it. */
export function stepped(at: Session, first: UiEvent | null, now: number): { at: Session; press: Press | null } {
  let { ui } = at
  let press: Press | null = null
  let event = first
  for (let reads = 0; event !== null && reads <= MOST_READS; reads += 1) {
    const step = reduceUi(ui, viewOf({ ...at, ui }, now), event, now)
    ui = step.ui
    event = null
    for (const command of step.commands) {
      if (command.kind === 'read') event = { type: 'read', host: FACTS }
      const isOwn =
        command.kind === 'press' && (command.press.action === 'answer-points' || command.press.action === 'undo')
      if (!isOwn || !('id' in command.press)) continue
      const answers = command.press.action === 'answer-points' ? JSON.stringify(command.press.answers) : ''
      press = {
        id: command.pressId,
        session: at.known.sent.session,
        row: command.press.id,
        action: command.press.action,
        text: answers,
        isTaken: false,
      }
    }
  }

  return { at: { ...at, ui }, press }
}

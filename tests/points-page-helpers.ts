import { pressOn } from '../core/runtime/session-presses'
import type { RowPress } from '../core/domain/presses'
import { pointsPage } from '../core/view/points-page'
import { withLasts } from '../core/view/pressed'
import { NO_HOLDS, SETTLED_MS } from '../core/view/timing'
import type { SettledOutcome, UiEvent, UiState } from '../core/view/ui-controller-types'
import type { Item, Point, Session } from '../types'
import { openOn, question, read, send, sessionWith, T0, viewOf, withItems } from './ui-controller-helpers'

export const point = (n: number): Point => ({ name: `Rule ${n}`, text: `Text ${n}` })
export const asked = (points: Point[]): Item => ({ ...question('i1'), options: [], points })
export const S = sessionWith({ items: [asked([1, 2, 3, 4].map(point)), question('i2')] })
const OK: SettledOutcome = { error: null, note: null, isUnconfirmed: false }
export const REFUSED: SettledOutcome = { error: 'The session is busy.', note: null, isUnconfirmed: false }

export function after(ui: UiState, s: Session, events: UiEvent[], at = T0 + 10): UiState {
  return events.reduce((now, event) => send(now, s, event, at).ui, ui)
}

export const opened = (s = S) => after(openOn(s).ui, s, [{ type: 'open-points', id: 'i1' }])

export const comment = (name: string, text: string): UiEvent[] => [
  { type: 'point-field', name },
  { type: 'point-comment', text },
  { type: 'point-field', name: null },
]

export function shown(ui: UiState, s = S) {
  const page = pointsPage(ui, viewOf(s, ui, T0 + 20), 'desktop')
  if (!page) throw new Error('no page is open')

  return page
}

export const marks = (ui: UiState, s = S) =>
  shown(ui, s).points.map(p => (p.mark ? `${p.mark}${p.isSent ? ' sent' : ''}` : '-'))

export function sending(ui: UiState, which: 'send' | 'allGood', s = S): RowPress {
  const press = shown(ui, s)[which]?.press
  if (!press) throw new Error(`${which} sends nothing`)

  return press
}

export function applied(s: Session, press: RowPress, at: number) {
  const texts = { comparePage: '', compareInBackground: false }
  const r = pressOn(s, press, at, { settleWindowMs: SETTLED_MS, holds: NO_HOLDS }, texts)
  if ('stale' in r) throw new Error('the press went stale')

  return { ...s, ledger: r.ledger, lastActions: withLasts(s.lastActions, r.lasts, r.drop) }
}

export function sent(ui: UiState, which: 'send' | 'allGood', s = S, at = T0 + 30) {
  const press = sending(ui, which, s)
  const out = send(ui, s, { type: 'press', press, by: 'click' }, at)
  const held = applied(s, press, at)
  const settled = send(out.ui, held, { type: 'press-settled', pressId: ui.nextPressId, outcome: OK }, at + 10)

  return { out: out.ui, held, ui: read(settled.ui, held, at + 20).ui }
}

export const messageOf = (s: Session) => {
  const delivery = s.lastActions.i1?.delivery

  return delivery?.state === 'held' ? delivery.message : null
}

export const changed = (s: Session, change: (points: Point[]) => Point[]): Session =>
  withItems(
    s,
    s.ledger.items.map(i => (i.points ? { ...i, points: change(i.points) } : i)),
  )

export const twoAnswered = () =>
  after(opened(), S, [{ type: 'point-ok', name: 'Rule 1' }, ...comment('Rule 3', 'Only when long')])

export const deliveredAs = (s: Session, state: 'queued' | 'unconfirmed', id = 'd1'): Session => {
  const last = s.lastActions.i1
  if (!last) throw new Error('the press left no last action')

  return { ...s, lastActions: { i1: { ...last, delivery: { state, message: 'sent', id } } } }
}

const OPEN = { type: 'open-points', id: 'i1' } as const

export const pageIn = (s: Session, look = openOn(s).ui, at = T0 + 900) => after(read(look, s, at).ui, s, [OPEN], at + 1)

export const marksIn = (s: Session, look?: UiState) => marks(pageIn(s, look), s)

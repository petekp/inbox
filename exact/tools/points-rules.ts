import { pointsButton, pointsLabel, pointsPage } from '../../core/view/points-page'
import type { PointsPage as Page, PointView } from '../../core/view/points-page'
import { itemAsSent } from '../../core/view/ui-controller-sent-reply'
import { isUiWorthKeeping, notesOf, reduceUi, restoredUi } from '../../core/view/ui-controller'
import { holdsOf } from '../../core/view/ui-controller-reply'
import { freshUi } from '../../core/view/ui-controller-types'
import type { UiEvent } from '../../core/view/ui-controller-types'
import { allRows } from '../../core/view/rows'
import { sessionView } from '../../core/view/session-view'
import type { SessionView } from '../../core/view/session-view'
import { SETTLED_MS } from '../../core/view/timing'
import type { Item, LookConfig, UiState } from '../../types'
import type { Args, Result } from '../app.contract'
import { sessionOf } from '../points-source'
import type { PointsSource } from '../points-source'

type Moved = Result<'movePoints'>
type Sent = Args<'movePoints'>[1][number]
type Move = Args<'movePoints'>[2]

const EXACT_LOOK: LookConfig = {
  runningMarks: 'pulse',
  titleTint: 'self',
  undoClock: 'session',
  countsClicks: true,
  canLoseSends: true,
}
const FACTS: UiState['host'] = { isFetchingPrs: false, hasAsksBlocker: false, lastTypedMessageAt: null }
/** A move can ask for a read, whose own changes can ask for one more. */
const MOST_READS = 3

type Book = Record<string, UiState>
type Session = { ui: UiState; known: Known }

type Known = { sent: Sent; source: PointsSource; pictures: Map<string, string> }

/** The last book and sources read, so a finger on the page parses neither again. */
let lastBook: { text: string; book: Book } = { text: '', book: {} }
const lastSources = new Map<string, Known>()

/** The book saved as `text`. One from an earlier version of the app gets the parts that version did not have. */
function readBook(text: string): Book {
  try {
    const saved = JSON.parse(text) as Book

    return Object.fromEntries(Object.entries(saved).map(([session, ui]) => [session, { ...freshUi(EXACT_LOOK), ...ui }]))
  } catch {
    return {}
  }
}

function bookOf(text: string): Book {
  if (text === '') return {}
  if (lastBook.text !== text) lastBook = { text, book: readBook(text) }

  return lastBook.book
}

/** The name a picture is loaded by: its key, with the extension that says how to draw it. */
const pictureName = ({ path, key }: Sent['pictures'][number]) => `${key}${/\.[a-z0-9]+$/.exec(path.toLowerCase())?.[0] ?? ''}`

/** What is known of session `sent`. A picture from an earlier version stays, since an answer can still show it. */
function knownOf(sent: Sent): Known {
  const known = lastSources.get(sent.session)
  if (known?.sent.version === sent.version) return known
  const pictures = new Map([...(known?.pictures ?? []), ...sent.pictures.map(p => [p.path, pictureName(p)] as const)])
  const read = { sent, source: JSON.parse(sent.source) as PointsSource, pictures }
  lastSources.set(sent.session, read)

  return read
}

const viewOf = ({ ui, known: { source } }: Session, now: number): SessionView =>
  sessionView(sessionOf(source), now, SETTLED_MS, holdsOf(ui, now), notesOf(ui), false, undefined, source.otherMachine)

/** Whether `ui` changes on its own, as when a press ends or its error leaves. */
const isUnfinished = (ui: UiState) =>
  Object.keys(ui.pressesOut).length > 0 || Object.keys(ui.sentReplies).length > 0 || Object.keys(ui.errors).length > 0

/** The press that `move` makes on the page, or null when its button has nothing to send. */
function pressOf(ui: UiState, view: SessionView, move: Move): UiEvent | null {
  if (move.type === 'undo') return { type: 'press', press: { action: 'undo', id: move.id }, by: 'click' }
  const page = pointsPage(ui, view, 'codex')
  const press = (move.type === 'send-all-good' ? page?.allGood : page?.send)?.press

  return press ? { type: 'press', press, by: 'click' } : null
}

function eventOf(ui: UiState, view: SessionView, move: Move): UiEvent | null {
  switch (move.type) {
    case 'open-points':
      return { type: 'open-points', id: move.id }
    case 'leave-points':
    case 'point-comment-done':
      return { type: move.type }
    case 'point-show':
    case 'point-ok':
      return { type: move.type, name: move.name }
    case 'point-field':
      return { type: 'point-field', name: move.name === '' ? null : move.name }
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

type Press = Moved['presses'][number]

/** `at` after `move`, with the press its host sends for it. */
function stepped(at: Session, move: Move, now: number): { at: Session; press: Press | null } {
  let { ui } = at
  let press: Press | null = null
  let event = eventOf(ui, viewOf(at, now), move)
  for (let reads = 0; event !== null && reads <= MOST_READS; reads += 1) {
    const step = reduceUi(ui, viewOf({ ...at, ui }, now), event, now)
    ui = step.ui
    event = null
    for (const command of step.commands) {
      if (command.kind === 'read') event = { type: 'read', host: FACTS }
      const isOwn = command.kind === 'press' && (command.press.action === 'answer-points' || command.press.action === 'undo')
      if (!isOwn || !('id' in command.press)) continue
      const answers = command.press.action === 'answer-points' ? JSON.stringify(command.press.answers) : ''
      press = {
        id: command.pressId,
        session: at.known.sent.session,
        row: command.press.id,
        action: command.press.action,
        text: answers,
      }
    }
  }

  return { at: { ...at, ui }, press }
}

function lineOf(p: PointView, { pictures }: Known): Moved['page']['points'][number] {
  const keyOf = (path: string | null | undefined) => (path ? (pictures.get(path) ?? '') : '')

  return {
    name: p.name,
    number: p.number === null ? '' : String(p.number),
    text: p.text,
    picture: keyOf(p.picture),
    hasBefore: p.before !== null,
    beforeText: p.before?.text ?? '',
    beforePicture: keyOf(p.before?.picture),
    openLabel: p.open?.label ?? '',
    noPicture: p.noPicture ?? '',
    mark: p.mark ?? '',
    comment: p.comment ?? '',
    isTyping: p.field !== null,
    field: p.field ?? '',
    hint: p.hint,
    change: p.change ?? '',
    canOk: p.buttons.some(b => b.event.type === 'point-ok'),
    isOk: p.buttons.some(b => b.event.type === 'point-ok' && b.isOn),
  }
}

const NO_PAGE: Moved['page'] = {
  session: '',
  id: '',
  title: '',
  points: [],
  at: 0,
  isBefore: false,
  sendLabel: '',
  canSend: false,
  allGoodLabel: '',
  canSendAllGood: false,
  note: '',
}

const pageOf = (page: Page, known: Known): Moved['page'] => ({
  session: known.sent.session,
  id: page.id,
  title: page.title,
  points: page.points.map(p => lineOf(p, known)),
  at: page.at,
  isBefore: page.isBefore,
  sendLabel: page.send.label,
  canSend: page.send.press !== null,
  allGoodLabel: page.allGood?.label ?? '',
  canSendAllGood: (page.allGood?.press ?? null) !== null,
  note: page.note ?? '',
})

/** The names of the pictures that the points of `item` show, in their order, then those that only `page` shows. */
function picturesOf(item: Item | null, page: Page | null, { pictures }: Known): string[] {
  const own = (item?.points ?? []).flatMap(({ preview, beforePreview }) => [preview, beforePreview])
  const drawn = (page?.points ?? []).flatMap(({ picture, before }) => [picture, before?.picture])
  const names = [...own, ...drawn].flatMap(path => (path ? (pictures.get(path) ?? []) : []))

  return [...new Set(names)]
}

const NO_ROW = { label: '', count: '', aria: '', sending: '', isDrafted: true, pictures: [] }

/** The questions of a session that is not on the page whose answers the person has not sent. */
const draftedElsewhere = ([session, ui]: [string, UiState]): Moved['rows'] =>
  Object.keys(ui.drafts).map(id => ({ ...NO_ROW, session, id }))

/** What each question's row shows: how many points are answered, and the words of an answer on its way. */
function rowsOf(at: Session, page: Page | null, now: number): Moved['rows'] {
  const { ui } = at
  const view = viewOf(at, now)

  return allRows(view).flatMap(row => {
    const button = pointsButton(ui, view, row)
    const isOut = Object.values(ui.pressesOut).some(out => out.isReply && out.rowId === row.id)
    const sending = isOut ? (ui.sentReplies[row.id]?.text ?? '') : ''
    const isDrafted = ui.drafts[row.id] !== undefined
    if (button === null && sending === '' && !isDrafted) return []

    return [
      {
        session: at.known.sent.session,
        id: row.id,
        label: button?.label ?? '',
        count: button?.count ?? '',
        aria: button ? pointsLabel(button) : '',
        sending: sending === '' ? '' : `Sending: ${sending}`,
        isDrafted,
        pictures: picturesOf(row.item, page?.id === row.id ? page : null, at.known),
      },
    ]
  })
}

/**
 * The words of each comment whose question has no points anymore, which its reply field takes over. They stay in the
 * book until the client says with `reply-kept` that the field has them.
 */
function repliesOf({ ui, known }: Session, now: number): Moved['replies'] {
  const view = viewOf({ ui, known }, now)

  return Object.entries(ui.drafts).flatMap(([id, { text }]) => {
    const item = itemAsSent(view, id)
    const isReply = item !== null && item.points === undefined && text.trim() !== ''
    return isReply ? [{ session: known.sent.session, id, title: item.title, text }] : []
  })
}

function withoutDraft(ui: UiState, id: string): UiState {
  const { [id]: _kept, ...drafts } = ui.drafts

  return { ...ui, drafts }
}

const withoutPage = (ui: UiState): UiState => ({ ...ui, pointsPage: null })

/** The presses the client has not said the end of, oldest first. It notes which of them it has sent. */
let pressesOut: Press[] = []

/**
 * The points pages of the sessions in `sent` after one move of the person's, or after a read. `text` is the book as the
 * last call answered it: what the person typed and sent in each session. The client saves it and hands it back.
 */
export function movePoints([text, sent, move, now]: Args<'movePoints'>): Moved {
  const book = bookOf(text)
  const isForAll = move.type === 'read' || move.type === 'restore'
  const moved = ({ ui: before, known }: Session): Session => {
    const { session } = known.sent
    const ui = move.type === 'restore' ? restoredUi(before) : before
    const isMoved = isForAll ? book[session] !== undefined : session === move.session
    if (!isMoved) return { ui, known }
    if (move.type === 'reply-kept') return { ui: withoutDraft(ui, move.id), known }
    const step = stepped({ ui, known }, move, now)
    if (step.press) pressesOut.push(step.press)

    return step.at
  }
  const sessions = sent.map(one => moved({ ui: book[one.session] ?? freshUi(EXACT_LOOK), known: knownOf(one) }))
  const isListed = (session: string) => sent.some(one => one.session === session)
  // A press can end after the person left its session, and the page of a session that left stays closed.
  const others = Object.entries(book).flatMap(([session, ui]): [string, UiState][] => {
    if (isListed(session)) return []
    const known = lastSources.get(session)
    const started = move.type === 'restore' ? restoredUi(ui) : ui
    const next = known && move.type !== 'restore' ? moved({ ui, known }).ui : started

    return [[session, isForAll ? withoutPage(next) : next]]
  })
  const isKept = ([, ui]: [string, UiState]) =>
    ui.pointsPage != null || isUiWorthKeeping(ui) || isUnfinished(ui) || ui.restoring !== null
  const all = [...others, ...sessions.map((s): [string, UiState] => [s.known.sent.session, s.ui])].filter(isKept)
  const next: Book = Object.fromEntries(all)
  const open = sessions.find(({ ui }) => ui.pointsPage != null)
  const page = open ? pointsPage(open.ui, viewOf(open, now), 'codex') : null
  const nextText = all.length === 0 ? '' : JSON.stringify(next)
  lastBook = { text: nextText, book: next }
  pressesOut = pressesOut.filter(({ session, id }) => next[session]?.pressesOut[id] !== undefined)

  return {
    book: nextText,
    page: open && page ? pageOf(page, open.known) : NO_PAGE,
    rows: [...sessions.flatMap(s => rowsOf(s, s === open ? page : null, now)), ...others.flatMap(draftedElsewhere)],
    presses: pressesOut,
    replies: sessions.flatMap(s => repliesOf(s, now)),
    isWaiting: all.some(([, ui]) => isUnfinished(ui)),
  }
}

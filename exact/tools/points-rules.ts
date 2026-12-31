import { sameText } from '../../core/domain/ask-words'
import { isPicture } from '../../core/domain/point-pictures'
import { withPart } from '../../core/view/draft-parts'
import { pointsPageAt } from '../../core/view/points-open'
import { pointsButton, pointsPage } from '../../core/view/points-page'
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
import type { Item, LookConfig, PointAnswer, PointSpot, UiState } from '../../types'
import type { Args, Result } from '../app.contract'
import { sessionOf } from '../points-source'
import type { PointsSource } from '../points-source'

type Moved = Result<'movePoints'>
type Sent = Args<'movePoints'>[0][number]
type Move = Args<'movePoints'>[1]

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

type Known = { sent: Sent; source: PointsSource }

/** What the person typed and sent in each session. Two moves can go out before the first is answered, so it stays here. */
let book: Book = {}
/** The last sources read, so a finger on the page parses none again. */
const lastSources = new Map<string, Known>()

/** The book that the device saved as `text`. One from an earlier version of the app gets the parts that version did not have. */
function readBook(text: string): Book {
  if (text === '') return {}
  try {
    const saved = JSON.parse(text) as Book

    return Object.fromEntries(
      Object.entries(saved).map(([session, ui]) => [session, { ...freshUi(EXACT_LOOK), ...ui }]),
    )
  } catch {
    return {}
  }
}

/** The name a picture is loaded by. The helper gives each file its key and extension as its path. */
const pictureName = (path: string | null | undefined) => (path ? path.slice(1) : '')

function knownOf(sent: Sent): Known {
  const known = lastSources.get(sent.session)
  if (known?.sent.version === sent.version) return known
  const read = { sent, source: JSON.parse(sent.source) as PointsSource }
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

/** A place on a picture as the page of the iPhone app writes it: its shares across and down, then "before" on the earlier picture. */
const spotText = (spot: PointSpot | null) =>
  spot === null ? '' : [spot.x, spot.y, ...(spot.isOnBefore ? ['before'] : [])].join(',')

function spotIn(text: string): PointSpot | undefined {
  const [x = '', y = '', picture] = text.split(',')
  if (x === '' || y === '') return undefined

  return { x: Number(x), y: Number(y), ...(picture === 'before' ? { isOnBefore: true } : {}) }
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

type Press = Moved['presses'][number]

/** `at` after `first`, with the press its host sends for it. */
function stepped(at: Session, first: UiEvent | null, now: number): { at: Session; press: Press | null } {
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
      }
    }
  }

  return { at: { ...at, ui }, press }
}

/**
 * A Cancel of the answers `points` sent at `heldAt`. `end` is what the client said as it ended, "" for no error, or
 * null before.
 */
type Cancel = { points: Record<string, PointAnswer>; heldAt: number | undefined; end: string | null }

/** The Cancels out, by `cancelKey`. */
const cancels = new Map<string, Cancel>()
const cancelKey = (at: Session, pressId: number) => `${at.known.sent.session}:${pressId}`

/** Whether the answers to question `id` sent at `heldAt` were taken back, or null while their message is still held. */
function isTakenBack(view: SessionView, id: string, heldAt: number | undefined): boolean | null {
  const last = view.lastActions[id]
  if (last?.at === heldAt) return last?.delivery?.state === 'held' ? null : false

  return !last?.earlierSends?.some(send => send.at === heldAt)
}

const settled = (at: Session, pressId: number, error: string | null, isUnconfirmed: boolean, now: number): Session =>
  stepped(at, { type: 'press-settled', pressId, outcome: { error, note: null, isUnconfirmed } }, now).at

/**
 * `at` with each Cancel ended that the session shows the end of. The client can lose the answer to a Cancel that worked,
 * and hear of one before the session shows it, so only the session says whether the answers came back. Until then
 * they stay ready to come back, also when a Cancel on another row went out since.
 */
function withCancelsEnded(before: Session, now: number): Session {
  let at = before
  for (const { pressId, rowId } of Object.values(before.ui.pressesOut)) {
    const cancel = cancels.get(cancelKey(at, pressId))
    if (!cancel) continue
    const { restoring } = at.ui
    const isRestoring = restoring?.id === rowId
    const hasWorked = isTakenBack(viewOf(at, now), rowId, cancel.heldAt)
    if (hasWorked === null) {
      if (isRestoring) at = { ...at, ui: { ...at.ui, restoring: { ...restoring, at: now } } }
      continue
    }
    cancels.delete(cancelKey(at, pressId))
    if (hasWorked && !isRestoring) {
      const draft = withPart(at.ui.drafts[rowId], { text: '', points: cancel.points }, now)
      at = { ...at, ui: { ...at.ui, drafts: { ...at.ui.drafts, [rowId]: draft } } }
    }
    at = settled(at, pressId, hasWorked ? null : cancel.end || null, !hasWorked, now)
  }

  return at
}

/** `at` as the person presses Cancel on row `id`: one there that the client has heard the end of makes way. */
function withEndedCancelOver(at: Session, id: string, now: number): Session {
  const out = Object.values(at.ui.pressesOut).find(
    o => o.rowId === id && (cancels.get(cancelKey(at, o.pressId))?.end ?? null) !== null,
  )

  return out ? settled(at, out.pressId, null, true, now) : at
}

/** `before` after `move`, with the press its host sends for it. */
function moveOn(before: Session, move: Move, now: number): { at: Session; press: Press | null } {
  const cancel = move.type === 'press-settled' ? cancels.get(cancelKey(before, move.pressId)) : undefined
  if (cancel) {
    cancel.end = move.text

    return { at: withCancelsEnded(before, now), press: null }
  }
  const ended = withCancelsEnded(before, now)
  const at = move.type === 'undo' ? withEndedCancelOver(ended, move.id, now) : ended
  const step = stepped(at, eventOf(at.ui, viewOf(at, now), move), now)
  const { restoring } = step.at.ui
  if (step.press?.action === 'undo' && restoring?.points)
    cancels.set(cancelKey(at, step.press.id), { points: restoring.points, heldAt: restoring.heldAt, end: null })

  return step
}

function lineOf(p: PointView): Moved['page']['points'][number] {
  return {
    name: p.name,
    number: p.number === null ? '' : String(p.number),
    text: p.text,
    picture: pictureName(p.picture),
    hasBefore: p.before !== null,
    beforeText: p.before?.text ?? '',
    beforePicture: pictureName(p.before?.picture),
    openLabel: p.open?.label ?? '',
    noPicture: p.noPicture ?? '',
    mark: p.mark ?? '',
    comment: p.comment ?? '',
    spot: spotText(p.spot),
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
  points: page.points.map(lineOf),
  at: page.at,
  isBefore: page.isBefore,
  sendLabel: page.send.label,
  canSend: page.send.press !== null,
  allGoodLabel: page.allGood?.label ?? '',
  canSendAllGood: (page.allGood?.press ?? null) !== null,
  note: page.note ?? '',
})

/** The names of the pictures that the points of `item` show, in their order, then those that only `page` shows. */
function picturesOf(item: Item | null, page: Page | null): string[] {
  const own = (item?.points ?? []).flatMap(({ preview, beforePreview }) => [preview, beforePreview])
  const drawn = (page?.points ?? []).flatMap(({ picture, before }) => [picture, before?.picture])
  const names = [...own, ...drawn].flatMap(path => (path && isPicture(path) ? pictureName(path) : []))

  return [...new Set(names)]
}

/** The picture of each point of question `id` that has one, from the point its page opens on. */
function stackOf(ui: UiState, view: SessionView, id: string): string[] {
  const points = itemAsSent(view, id)?.points ?? []
  const { at } = pointsPageAt(ui, view, id)
  const first = Math.max(
    0,
    points.findIndex(p => at !== null && sameText(p.name, at)),
  )

  return [...points.slice(first), ...points.slice(0, first)].flatMap(({ preview }) =>
    preview && isPicture(preview) ? [pictureName(preview)] : [],
  )
}

const NO_ROW = { count: '', sending: '', isDrafted: true, pictures: [], stack: [] }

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
        count: button?.count ?? '',
        sending: sending === '' ? '' : `Sending: ${sending}`,
        isDrafted,
        pictures: picturesOf(row.item, page?.id === row.id ? page : null),
        stack: stackOf(ui, view, row.id),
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
    return isReply ? [{ session: known.sent.session, id, title: item.ask, text }] : []
  })
}

function withoutDraft(ui: UiState, id: string): UiState {
  const { [id]: _kept, ...drafts } = ui.drafts

  return { ...ui, drafts }
}

const withoutPage = (ui: UiState): UiState => ({ ...ui, pointsPage: null })

/** The presses the client has not said the end of, oldest first. It notes which of them it has sent. */
let pressesOut: Press[] = []
/** The highest id of a press. A session that left the book counts on from it, so no press takes the id of another. */
let lastPressId = 0

const newUi = (): UiState => ({ ...freshUi(EXACT_LOOK), nextPressId: lastPressId + 1 })

/**
 * The points pages of the sessions in `sent` after one move of the person's, or after a read. The client saves the `book`
 * it answers with, and hands the saved one back in the `text` of its first move, `restore`.
 */
export function movePoints([sent, move, now]: Args<'movePoints'>): Moved {
  if (move.type === 'restore') book = readBook(move.text)
  const isForAll = move.type === 'read' || move.type === 'restore'
  const moved = ({ ui: before, known }: Session): Session => {
    const { session } = known.sent
    const ui = move.type === 'restore' ? restoredUi(before) : before
    const isMoved = isForAll ? book[session] !== undefined : session === move.session
    if (!isMoved) return { ui, known }
    if (move.type === 'reply-kept') return { ui: withoutDraft(ui, move.id), known }
    const step = moveOn({ ui, known }, move, now)
    if (step.press) {
      pressesOut.push(step.press)
      lastPressId = Math.max(lastPressId, step.press.id)
    }

    return step.at
  }
  const sessions = sent.map(one => moved({ ui: book[one.session] ?? newUi(), known: knownOf(one) }))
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
  book = Object.fromEntries(all)
  const open = sessions.find(({ ui }) => ui.pointsPage != null)
  const page = open ? pointsPage(open.ui, viewOf(open, now), 'codex') : null
  const isOut = ({ session, id }: Press) => book[session]?.pressesOut[id] !== undefined
  pressesOut = pressesOut.filter(isOut)

  return {
    book: all.length === 0 ? '' : JSON.stringify(book),
    page: open && page ? pageOf(page, open.known) : NO_PAGE,
    rows: [...sessions.flatMap(s => rowsOf(s, s === open ? page : null, now)), ...others.flatMap(draftedElsewhere)],
    presses: pressesOut,
    replies: sessions.flatMap(s => repliesOf(s, now)),
    isWaiting: all.some(([, ui]) => isUnfinished(ui)),
  }
}

import { sameText } from '../../core/domain/ask-words'
import { isPicture } from '../../core/domain/point-pictures'
import { pointsPageAt } from '../../core/view/points-open'
import { pointsButton, pointsPage } from '../../core/view/points-page'
import type { PointsPage as Page, PointView } from '../../core/view/points-page'
import { itemAsSent } from '../../core/view/ui-controller-sent-reply'
import { isUiWorthKeeping, restoredUi } from '../../core/view/ui-controller'
import { freshUi } from '../../core/view/ui-controller-types'
import { allRows } from '../../core/view/rows'
import type { SessionView } from '../../core/view/session-view'
import type { Item, UiState } from '../../types'
import type { Args } from '../app.contract'
import type { PointsSource } from '../points-source'
import { moveOn } from './points-cancels'
import { asDue, forgetEnds, waitsForRead, withReadEnds } from './points-ends'
import { EXACT_LOOK, spotText, viewOf } from './points-session'
import type { Kept, Known, Moved, Press, Sent, Session } from './points-session'

type Book = Record<string, Kept>

/** What the device keeps of each session. Two moves can go out before the first is answered, so it stays here. */
let book: Book = {}
/** The last sources read, so a finger on the page parses none again. */
const lastSources = new Map<string, Known>()

/**
 * What `kept` of a session goes on from after the app closed. No press out has an end to wait for, and a Cancel's answers
 * come back once the session shows that it worked.
 */
function restarted({ ui, cancels }: Kept): Kept {
  const restored = restoredUi(ui)
  const isCancelled = cancels.some(({ rowId }) => rowId === restored.restoring?.id)

  return { ui: isCancelled ? { ...restored, restoring: null } : restored, cancels }
}

/**
 * The book that the device saved as `text`. One from an earlier version of the app gets the parts that version did not
 * have, and its sessions were saved without their Cancels.
 */
function readBook(text: string): Book {
  if (text === '') return {}
  try {
    const saved = JSON.parse(text) as Record<string, Kept | UiState>

    return Object.fromEntries(
      Object.entries(saved).map(([session, kept]) => {
        const { ui, cancels } = 'ui' in kept ? kept : { ui: kept, cancels: [] }

        return [session, restarted({ ui: { ...freshUi(EXACT_LOOK), ...ui }, cancels })]
      }),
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

/** Whether `ui` changes on its own, as when a press ends or its error leaves. */
const isUnfinished = ({ ui }: Kept) =>
  Object.keys(ui.pressesOut).length > 0 ||
  Object.values(ui.sentReplies).some(sent => sent.isDraftCleared) ||
  Object.keys(ui.errors).length > 0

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
const draftedElsewhere = ([session, { ui }]: [string, Kept]): Moved['rows'] =>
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
function repliesOf(at: Session, now: number): Moved['replies'] {
  const { ui, known } = at
  const view = viewOf(at, now)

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

const newlyKept = (): Kept => ({ ui: { ...freshUi(EXACT_LOOK), nextPressId: lastPressId + 1 }, cancels: [] })

/** Begins with what the device saved as `text`, and nothing else, as the app does when it opens. */
function restore(text: string): void {
  book = readBook(text)
  lastSources.clear()
  forgetEnds()
  pressesOut = []
  lastPressId = 0
}

/**
 * The points pages of the sessions in `sent` after one move of the person's, or after a read. The client saves the `book`
 * it answers with, and hands the saved one back in the `text` of its first move, `restore`.
 */
export function movePoints([sent, move, now]: Args<'movePoints'>): Moved {
  if (move.type === 'restore') restore(move.text)
  const isForAll = move.type === 'read' || move.type === 'restore'
  const moved = (at: Session): Session => {
    const { session } = at.known.sent
    const isMoved = isForAll ? book[session] !== undefined : session === move.session
    if (!isMoved) return at
    if (move.type === 'reply-kept') return { ...at, ui: withoutDraft(at.ui, move.id) }
    if (waitsForRead(at, move, now)) return at
    const step = moveOn(withReadEnds(at, now), move, now)
    if (step.press) {
      pressesOut.push(step.press)
      lastPressId = Math.max(lastPressId, step.press.id)
    }

    return step.at
  }
  const sessions = sent.map(one => moved({ ...(book[one.session] ?? newlyKept()), known: knownOf(one) }))
  const isListed = (session: string) => sent.some(one => one.session === session)
  // A press can end after the person left its session, and the page of a session that left stays closed.
  const others = Object.entries(book).flatMap(([session, kept]): [string, Kept][] => {
    if (isListed(session)) return []
    const known = lastSources.get(session)
    const { ui, cancels } = known && move.type !== 'restore' ? moved({ ...kept, known }) : kept

    return [[session, { ui: isForAll ? withoutPage(ui) : ui, cancels }]]
  })
  const isKept = ([, kept]: [string, Kept]) =>
    kept.ui.pointsPage != null ||
    isUiWorthKeeping(kept.ui) ||
    isUnfinished(kept) ||
    Object.keys(kept.ui.sentReplies).length > 0 ||
    kept.ui.restoring !== null ||
    kept.cancels.length > 0
  const here = sessions.map(({ known, ui, cancels }): [string, Kept] => [known.sent.session, { ui, cancels }])
  const all = [...others, ...here].filter(isKept)
  book = Object.fromEntries(all)
  const open = sessions.find(({ ui }) => ui.pointsPage != null)
  const page = open ? pointsPage(open.ui, viewOf(open, now), 'codex') : null
  const isOut = ({ session, id }: Press) => book[session]?.ui.pressesOut[id] !== undefined
  pressesOut = pressesOut.filter(isOut)
  const due = (press: Press): Press => {
    const at = sessions.find(s => s.known.sent.session === press.session)

    return at ? asDue(at, press, now) : press
  }

  return {
    book: all.length === 0 ? '' : JSON.stringify(book),
    page: open && page ? pageOf(page, open.known) : NO_PAGE,
    rows: [...sessions.flatMap(s => rowsOf(s, s === open ? page : null, now)), ...others.flatMap(draftedElsewhere)],
    presses: pressesOut.map(due),
    replies: sessions.flatMap(s => repliesOf(s, now)),
    isWaiting: all.some(([, kept]) => isUnfinished(kept)),
  }
}

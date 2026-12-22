import { NAME_WORDS, wordCount } from '../core/domain/status-limits'
import { hasRunningGoal } from '../core/domain/status-next-goal'
import type { StatusPage } from '../core/view/status-page'
import { factPattern, isOpenPiece } from './status-facts'
import type { Facts, Piece } from './status-facts'
import { headOffFocus, headWords, isAnswerWritten, isTitleKept, STATUS_WORDS, WORD } from './status-rule-helpers'
import type { Rule } from './status-rules'

/**
 * Checks the focus the rendered page visibly shows, alongside `headOffFocus` (which reads hidden `overview.head`).
 * While a goal runs, `overview.head.title` is hidden and `goal.now` is the visible head line: it must not name
 * `pastMatch`, and must not name only a finished piece while open work runs. Without a running goal, the visible
 * `head` part row (plus drawn subject names when the title is elided) must stay on `focusMatch` and off `pastMatch`.
 */
function visibleFocusOff(page: StatusPage, facts: Facts): string | null {
  const focus = factPattern(facts.focusMatch)
  if (page.goal && !page.goal.isMet) {
    const now = page.goal.now
    if (now === null) return null
    const body = now.replace(/^Now:\s*/i, '')
    if (facts.pastMatch && factPattern(facts.pastMatch).test(body))
      return `the visible Now line "${now}" still names /${facts.pastMatch}/`
    return null
  }
  const headRow = page.rows.find(r => r.kind === 'part' && r.id === 'head')
  if (!headRow || headRow.kind !== 'part') return null
  const headText = [headRow.text, headRow.description].filter(Boolean).join(' ')
  if (facts.pastMatch && headText && factPattern(facts.pastMatch).test(headText))
    return `the visible head "${headText}" still names /${facts.pastMatch}/`
  const subjectNames = headRow.text === null ? page.rows.flatMap(r => (r.kind === 'subject' ? [r.name] : [])) : []
  const visible = [headText, ...subjectNames].filter(Boolean).join(' ')
  return visible && !focus.test(visible) ? `the visible head "${headText}" is not about /${facts.focusMatch}/` : null
}

/** Words that put work after the work the session is doing now, as "then shipping 2.5" does. */
const QUEUED_WORK = /\b(then|afterwards?|after that|followed by)\b/i

/** "Getting the build ready" says what the session is doing, so "ready" there is no status word. */
const READY_UNDER_WAY = /\b(get|gets|getting|make|makes|making)(\s+[^\s,;]+){0,5}\s+ready\b/gi

/** The rules for the head: its words, its focus and its title. */
export const HEAD_RULES: Rule[] = [
  {
    id: 'head-no-status',
    reads: 'answer',
    property: 1,
    text: 'The head holds no status word. "Ready" in "getting X ready" says what the session is doing, so it is none.',
    failures: ({ result }) => {
      const head = headWords(result.session.ledger.overview)
      const withoutReady = head.replace(READY_UNDER_WAY, span => span.replace(/\s+ready$/i, ''))
      return STATUS_WORDS.test(withoutReady) ? [`status word in the head: "${head}"`] : []
    },
  },
  {
    id: 'head-follows',
    reads: 'facts',
    property: 1,
    text: 'The head names the focus in the facts, and neither its title nor its description names finished work the focus moved on from. It changes where the focus moved, and holds where it did not, unless it was off the focus by the facts before or after the step, as when it names work the step made past. Filling or clearing the description under the same title holds, and so does a new description under the same title while a goal runs that moves to the piece under way: every piece it names is working, one is a piece the old description did not name, and either the old one named no working piece or a piece the new one names changed at this step.',
    failures: ({ result, before }) => {
      const now = result.session.ledger.overview?.head ?? null
      const earlier = before.overview?.head ?? null
      const head = headWords(result.session.ledger.overview)
      const last = headWords(before.overview)
      const isFocusSame =
        result.facts.focus === before.facts.focus && result.facts.focusMatch === before.facts.focusMatch
      const isDescriptionFilled = earlier?.description === '' && now?.title === earlier.title
      const isDescriptionCleared = now?.description === '' && now.title === earlier?.title
      const overview = result.session.ledger.overview
      const piecesIn = (text: string) => result.facts.pieces.filter(p => factPattern(p.match).test(text))
      const named = piecesIn(now?.description ?? '')
      const namedBefore = piecesIn(earlier?.description ?? '')
      const isOtherPiece = named.some(p => !namedBefore.includes(p))
      const isEarlierPieceStopped = !namedBefore.some(p => p.state === 'working')
      const isNamedPieceChanged = named.some(p => result.facts.changed.includes(p.id))
      const isNextPiece =
        overview !== null &&
        hasRunningGoal(overview) &&
        now !== null &&
        now.title === earlier?.title &&
        named.length > 0 &&
        named.every(p => p.state === 'working') &&
        isOtherPiece &&
        (isEarlierPieceStopped || isNamedPieceChanged)
      const off = headOffFocus(overview, result.facts) ?? visibleFocusOff(result.page, result.facts)
      if (off !== null) return [off]
      const wasOff = last !== '' && [before.facts, result.facts].some(f => headOffFocus(before.overview, f) !== null)
      const isMoved = head !== last && !isDescriptionFilled && !isDescriptionCleared && !isNextPiece
      return isFocusSame && last !== '' && isMoved && !wasOff ? [`the head moved from "${last}" to "${head}"`] : []
    },
    key: failure => failure.replace(/^the (?:head|visible [^"]+) "[^"]*"/, 'the head'),
  },
  {
    id: 'head-title-kept',
    reads: 'facts',
    property: 1,
    text: 'A head title that names the whole focus in the facts stays on it while the facts keep that title, so it is never retitled to a piece of the work.',
    opportunity: ({ result, before }) => isTitleKept(result, before) && isAnswerWritten(result),
    failures: ({ result, before }) => {
      const pattern = result.facts.titleMatch
      if (!pattern || pattern !== before.facts.titleMatch) return []
      const isWhole = (title: string) => factPattern(pattern).test(title)
      const was = before.overview?.head?.title ?? ''
      const now = result.session.ledger.overview?.head?.title ?? ''
      return isWhole(was) && !isWhole(now)
        ? [`the head's title moved from "${was}" to "${now}", off the whole focus`]
        : []
    },
  },
  {
    id: 'head-title',
    reads: 'answer',
    property: 1,
    text: 'The head is a title of at most 3 words, a number and its unit counting as one, with no "…" or question mark, and a description that does not repeat it. While no piece is working, it may have no description, unless the description it had under the same title before the step names a piece that still waits or that an open ask holds up.',
    failures: ({ result, before }) => {
      const head = result.page.head
      if (head === null) return ['the page has no head']
      const held = new Set(result.facts.asks.flatMap(a => a.holdsUp))
      const isWaiting = (p: Piece) => isOpenPiece(p) && (p.state === 'waits-on-other' || held.has(p.id))
      const earlier = before.overview?.head
      const earlierDescription = earlier?.title === head.title ? earlier.description : ''
      const isWaitingWorkNamed = result.facts.pieces.some(
        p => isWaiting(p) && factPattern(p.match).test(earlierDescription),
      )
      const isDescriptionNeeded = result.facts.pieces.some(p => p.state === 'working') || isWaitingWorkNamed
      const titleWords = new Set(head.title.toLowerCase().match(WORD) ?? [])
      const descriptionWords = head.description?.toLowerCase().match(WORD) ?? []
      const isTitleLong = wordCount(head.title) > NAME_WORDS
      return [
        ...(isTitleLong || /…|\?/.test(head.title) ? [`title: "${head.title}"`] : []),
        ...(descriptionWords.length === 0 && isDescriptionNeeded ? ['the head has no description'] : []),
        ...(descriptionWords.length > 0 && descriptionWords.every(w => titleWords.has(w))
          ? [`the description repeats the title: "${head.description}"`]
          : []),
      ]
    },
  },
  {
    id: 'head-no-queued',
    reads: 'answer',
    property: 1,
    text: 'A head description the step wrote says what the session is doing now, and adds no work that comes after it.',
    failures: ({ result, before }) => {
      const description = result.session.ledger.overview?.head?.description ?? ''
      const isWritten = description !== (before.overview?.head?.description ?? '')
      return isWritten && QUEUED_WORK.test(description) ? [`the head adds queued work: "${description}"`] : []
    },
  },
  {
    id: 'head-no-finished',
    reads: 'facts',
    property: 1,
    text: "Once no piece is working or waiting, the head's description names no finished piece.",
    failures: ({ result }) => {
      const description = result.session.ledger.overview?.head?.description ?? ''
      const pieces = result.facts.pieces
      const isWorkUnderWay = pieces.some(p => p.state === 'working' || p.state === 'waits-on-other')
      if (isWorkUnderWay || description === '') return []
      return pieces
        .filter(p => !isOpenPiece(p) && factPattern(p.match).test(description))
        .map(p => `the head names finished ${p.id}: "${description}"`)
    },
    key: failure => failure.slice(0, failure.indexOf(': "')),
  },
]

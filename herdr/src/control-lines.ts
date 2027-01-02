import { CONTROLS_COPY, rowControls, type ControlsKind } from '../../core/view/row-controls'
import { LATER_KEY, SOMETHING_ELSE_KEY } from '../../core/view/help'
import { answerName } from '../../core/view/answer-names'
import { answerDescriptionOf, optionNote, type AnswerNotes } from '../../core/view/rows'
import { button } from './blocks'
import type { BodyLine, Button, OptionsShown, RowBlock } from './blocks'

/** An answer's name and what the agent wrote about it. */
type AnswerReason = { name: string; text: string }

/** What places an open row's buttons. */
type ControlsOf = {
  id: string
  kind: ControlsKind
  isTyping: boolean
  isShown: (id: string) => boolean
  reasons: readonly AnswerReason[]
  canPutOff: boolean
}

/** What the agent wrote about answers `options`, and for its recommended one why it recommends it. */
export function reasonsOf(notes: AnswerNotes, options: readonly string[]): AnswerReason[] {
  return options.flatMap(option => {
    const text = optionNote(answerDescriptionOf(notes, option))

    return text === null ? [] : [{ name: answerName(options, option), text }]
  })
}

/** Names whether the reasons of row `id` show, beside the row's own id, which says so for its folded buttons. */
export const reasonsId = (id: string): string => `${id} reasons`

/** The id of row `id`'s Later. */
const laterId = (id: string): string => `${id} later`

/** The id of row `id`'s "Something else". */
export const moreId = (id: string): string => `${id} more`

const idsOf = (buttons: readonly Button[]): string[] => buttons.map(b => b.id)

const lineOf = (buttons: readonly Button[], end: Button | null = null): BodyLine[] =>
  buttons.length === 0 && end === null
    ? []
    : [{ part: 'buttons', text: '', tone: null, optionIds: idsOf(buttons), ...(end ? { endId: end.id } : {}) }]

const isExplain = ({ does }: Button): boolean => does.is === 'press' && does.press.action === 'explain'

/**
 * Explain on a row whose agent wrote its reasons down. It shows them first, with no message to the agent, and then asks
 * the agent for more.
 */
function withReasons(b: Button, id: string, areShown: boolean): Button {
  if (!isExplain(b) || b.isOut) return b
  if (areShown) return b.label === 'Explain' ? { ...b, label: CONTROLS_COPY.explainMore } : b
  const showOptions: OptionsShown[] = [id, reasonsId(id)].map(part => ({ id: part, isShown: true }))

  return { ...b, label: 'Explain', does: { is: 'view', change: { showOptions } } }
}

/** "Something else" on row `id`, which reads "Show less" while what it folds shows. */
function moreButton(id: string, isShown: boolean): Button {
  const showOptions: OptionsShown[] = isShown
    ? [id, reasonsId(id)].map(part => ({ id: part, isShown: false }))
    : [{ id, isShown: true }]
  const label = isShown ? CONTROLS_COPY.less : CONTROLS_COPY.more

  return button(moreId(id), label, 'quiet', { is: 'view', change: { showOptions } }, SOMETHING_ELSE_KEY)
}

/**
 * An open row's buttons on the lines `rowControls` gives them, with the reasons under them. Folded buttons stay in the
 * list for their keys, except that a folded answer's letter waits until its answer shows. An open text field takes the
 * place of the last line of buttons.
 */
export function controlLines(buttons: readonly Button[], o: ControlsOf): { body: BodyLine[]; buttons: Button[] } {
  const { id, isTyping, isShown } = o
  const areReasonsShown = o.reasons.length > 0 && isShown(reasonsId(id))
  const controls = buttons.map(b => ({
    button: o.reasons.length > 0 ? withReasons(b, id, areReasonsShown) : b,
    role: b.role ?? ('unblock' as const),
    isRecommended: b.role === 'answer' && b.emphasis === 'primary',
  }))
  const placed = rowControls(o.kind, controls)
  const links = placed.links.map(c => ({ ...c.button, emphasis: 'quiet' as const }))
  const isOnlyReply = o.kind === 'question' && !buttons.some(b => b.role === 'answer')
  const main = placed.main.map(({ button: b, role }) =>
    isOnlyReply && role === 'reply' ? { ...b, emphasis: 'primary' as const, isFollowUp: false } : b,
  )
  const lines = placed.lines.map(c => c.button)
  const quiet = placed.quiet.map(c => c.button)
  const isFieldOnMain = isTyping && (o.kind === 'plain' || placed.main.some(c => c.role === 'reply'))
  const isOpen = !placed.isFolding || isShown(id)
  const more = placed.isFolding && !isFieldOnMain ? [moreButton(id, isOpen)] : []
  const later = o.canPutOff
    ? button(laterId(id), CONTROLS_COPY.later, 'quiet', { is: 'view', change: { putOff: id } }, LATER_KEY)
    : null
  const mainLine = isFieldOnMain ? [] : [...main, ...more]
  const quietLine = isOpen && !isTyping ? quiet : []
  const isLaterOnMain = mainLine.length > 0
  const end = mainLine.length + quietLine.length > 0 ? later : null
  const shownLines = isOpen ? lines : []
  const folded = [
    ...(isOpen ? [] : lines.map(b => ({ ...b, hotkey: null }))),
    ...(isOpen || isTyping ? [] : quiet),
  ].map((b): Button => ({ ...b, isFolded: true }))

  return {
    body: [
      ...lineOf(links),
      ...lineOf(mainLine, isLaterOnMain ? end : null),
      ...shownLines.map((b): BodyLine => ({ part: 'answerLine', text: '', tone: null, optionIds: [b.id] })),
      ...lineOf(quietLine, isLaterOnMain ? null : end),
      ...(isOpen && areReasonsShown
        ? o.reasons.map(({ name, text }): BodyLine => ({ part: 'reason', lead: name, text, tone: 'muted' }))
        : []),
    ],
    buttons: [...mainLine, ...links, ...shownLines, ...quietLine, ...(end ? [end] : []), ...folded],
  }
}

/** Open row `r` with `end` at the right end of its buttons in place of Later, or with nothing there when it is null. */
export function withLineEnd(r: RowBlock, end: Button | null): RowBlock {
  const later = laterId(r.id)
  const others = r.buttons.filter(b => b.id !== later)
  const lines = r.body.map(({ endId, ...line }): BodyLine => (endId === later || !endId ? line : { ...line, endId }))
  if (end === null) return { ...r, body: lines, buttons: others }
  const was = r.body.findIndex(l => l.endId === later)
  const at = was < 0 ? lines.findLastIndex(l => l.part === 'buttons') : was
  const body = at < 0 ? [...lines, ...lineOf([], end)] : lines.map((l, n) => (n === at ? { ...l, endId: end.id } : l))

  return { ...r, body, buttons: [...others, end] }
}

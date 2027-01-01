import { cellWidth, cutLine } from '../../core/domain/text'
import { CHOICE_FIELD } from '../../core/view/choice-reply'
import { isDecidedOpen } from '../../core/view/decided-line'
import type { DecidedChoice, DecidedLine } from '../../core/view/decided-line'
import { ROW_COPY } from '../../core/view/rows'
import { toggleFold } from '../../core/view/status-keys'
import { faceLines, feedbackPaint } from './panel-draw'
import type { Draw } from './panel-draw'
import { keyFace, pageFocus } from './panel-lines'
import type { Entry } from './panel-lines'
import { foldLine } from './panel-page'
import { statusFieldLines } from './panel-status-field'
import { indented } from './panel-text'

const pageEntry = (id: string, seen: string[], draw: (d: Draw, isSelected: boolean) => string[]): Entry => ({
  kind: 'page',
  ids: [id],
  seen,
  draw: (d, selectedId) => draw(d, selectedId !== null),
})

/**
 * The line that counts the choices the agent made alone, its text at column `at`, and while it is open each choice. A
 * blank line follows an open choice, so its reason and button read as its own.
 */
export function decidedEntries(line: DecidedLine, at: number, isUnfolded: (id: string) => boolean): Entry[] {
  const isOpen = isDecidedOpen(line, isUnfolded)
  const head = pageEntry(line.id, [], (d, isSelected) =>
    foldLine(d, line.text, { isOpen, isSelected, at, paint: d.style.dim }),
  )
  const choices = line.choices.flatMap((c, n): Entry[] => {
    const isChoiceOpen = isDecidedOpen(c, isUnfolded)
    const isLast = n === line.choices.length - 1

    return [choiceEntry(c, isChoiceOpen, at), ...(isChoiceOpen && !isLast ? [BLANK] : [])]
  })

  return [head, ...(isOpen ? choices : [])]
}

const BLANK: Entry = { kind: 'note', text: '' }

/** A choice on one line, and while it is open its reason, what became of the person's reply, then Change this or its field. */
function choiceEntry({ id, foldId, text, why, reply }: DecidedChoice, isOpen: boolean, at: number): Entry {
  return pageEntry(id, [id], (d, isSelected) => {
    const { width, ui, style: s } = d
    const room = Math.max(1, width - at - 1)
    const title = isOpen ? text : cutLine(text, t => cellWidth(t) <= room)
    const head = indented(title, at, width, Infinity, isSelected ? s.bold : t => t)
    if (!isOpen) return head
    const { result, key, keepsKeySpace } = reply
    const resultPaint = result?.tone === 'error' ? feedbackPaint('error', s) : s.dim
    const field = { id, placeholder: CHOICE_FIELD.placeholder, submit: ROW_COPY.send }
    const buttons = () => {
      if (key === null) return keepsKeySpace ? [''] : []
      const focus = isSelected ? pageFocus({ id, keys: [toggleFold(foldId, text), key] }, ui) - 1 : -1

      return faceLines([keyFace(key, isSelected)], focus, at - 1, width, s)
    }

    return [
      ...head,
      ...(why === null ? [] : indented(why, at, width, Infinity, s.dim)),
      ...(result === null ? [] : indented(result.text, at, width, Infinity, resultPaint)),
      ...(ui.typing === id ? statusFieldLines(field, at, d) : buttons()),
    ]
  })
}

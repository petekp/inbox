import type { PaneStatusCtx, StatusTarget } from './pane-context'
import type { KeyAction } from './pane-keys'
import { foldKey } from './fold-keys'
import { NO_APP_MARGIN } from './pane-nested-rows'
import { DESKTOP_BUTTON_PT, DESKTOP_CELL_PT, DESKTOP_LINE_PT, desktopFrameEdge, desktopPad } from './pane-sizes'
import type { PaneStatusBlocks } from './pane-status-block'
import type { paneStatusField } from './pane-status-field'
import {
  DESKTOP_BUTTON_LINES,
  desktopFrameLines,
  desktopSpaceLines,
  desktopTextLines,
  exactly,
  plus,
  stackedIn,
} from './pane-status-tops'
import type { Drawn } from './pane-status-tops'
import { desktopSpanLines } from './terminal-text'
import { cellWidth, cutLine } from '../../core/domain/text'
import { CHOICE_FIELD } from '../../core/view/choice-reply'
import { isDecidedOpen } from '../../core/view/decided-line'
import type { DecidedChoice, DecidedLine } from '../../core/view/decided-line'
import { foldGlyph } from '../../core/view/fold-chevron'
import { CONTROL_GAP_PT, ITEM_GAP_PT } from '../../core/view/layout'
import { ROW_COPY } from '../../core/view/rows'

/** The padding above and below the line and each choice on desktop: half the space between two of them. */
const LINE_PAD_Y = desktopPad(ITEM_GAP_PT / 2)
/** A choice's line is in the text color, with no chevron. */
const CHOICE_LOOK = { isMuted: false, hasChevron: false } as const

/** The line that counts the choices the agent made alone, and while it is open each choice, in the terminal and desktop looks. */
export function paneStatusDecided(
  {
    look,
    Box,
    pal,
    foldRow,
    foldButton,
    Input,
    typing,
  }: Pick<PaneStatusCtx, 'look' | 'Box' | 'pal' | 'foldRow' | 'foldButton' | 'Input' | 'typing'>,
  { isBlockSelected, block, markInset, wrapped, paragraph, space }: PaneStatusBlocks,
  {
    isInset,
    width,
    placed,
    keysRow,
    statusKeys,
    isUnfolded,
    toggleFold,
    statusField,
  }: {
    /** Whether the line sits in the goal's text column, past its mark. */
    isInset: boolean
    width: number
    placed: (key: string, parts: Drawn[]) => Drawn[]
    keysRow: (id: string, keys: KeyAction[], width: number) => Drawn[]
    statusKeys: (t: StatusTarget) => KeyAction[]
    isUnfolded: (id: string) => boolean
    toggleFold: (id: string) => void
    statusField: ReturnType<typeof paneStatusField>
  },
) {
  const textAt = isInset ? markInset : 0
  /** `text` on one line, cut at a word when it is too long, with a cell to spare since the line's width may differ by one. */
  const onOneLine = (text: string): string => {
    if (look === 'desktop')
      return desktopSpanLines([{ text }], width - DESKTOP_CELL_PT, 1, { isCutAtWord: true })
        .map(s => s.text)
        .join('')

    return cutLine(text, t => cellWidth(t) < width)
  }
  /** `part` without the space the Claude app adds above what holds a button or a field. */
  const flush = (key: string, part: Drawn): Drawn =>
    look === 'terminal'
      ? part
      : {
          ...part,
          el: (
            <Box key={key} flexDirection="column" flexShrink={0} {...NO_APP_MARGIN}>
              {part.el}
            </Box>
          ),
        }
  const lineTitle = (line: DecidedLine, isOpen: boolean): Drawn => {
    const key = foldKey(line.foldId)
    const toggle = () => toggleFold(line.foldId)
    const text = `${line.text} ${foldGlyph(isOpen)}`
    if (look === 'terminal') return wrapped(foldButton(key, line.text, isOpen, toggle), text, width)

    const padBelow = isOpen ? LINE_PAD_Y : 0

    return {
      el: foldRow(key, line.text, isOpen, toggle, { padY: 0, padBelow }, { textAt, tellsPointer: true }),
      lines: plus(desktopTextLines(text, width), desktopFrameLines(0, padBelow)),
    }
  }
  /** A choice's own line, which shows or hides its reason. */
  const choiceTitle = (c: DecidedChoice, isOpen: boolean, isLast: boolean): Drawn => {
    const key = foldKey(c.foldId)
    const toggle = () => toggleFold(c.foldId)
    const text = isOpen ? c.text : onOneLine(c.text)
    if (look === 'terminal')
      return {
        ...wrapped(foldButton(key, text, isOpen, toggle, CHOICE_LOOK), text, width),
        tops: [[c.id, exactly(0)]],
      }
    const padBelow = isLast && !isOpen ? 0 : LINE_PAD_Y

    return flush(`${key}-title`, {
      el: foldRow(
        key,
        text,
        isOpen,
        toggle,
        { padY: LINE_PAD_Y, padBelow },
        { textAt, tellsPointer: true, ...CHOICE_LOOK },
      ),
      lines: plus(desktopTextLines(text, width), desktopFrameLines(LINE_PAD_Y, padBelow)),
      tops: [[c.id, exactly(desktopSpaceLines(desktopFrameEdge(LINE_PAD_Y)))]],
    })
  }
  /** The space of the button that went, as tall as a line of them. */
  const keySpace = (key: string): Drawn =>
    look === 'terminal'
      ? { el: <Box key={key} height={1} flexShrink={0} />, lines: exactly(1) }
      : {
          el: <Box key={key} height={DESKTOP_BUTTON_PT / DESKTOP_LINE_PT} flexShrink={0} />,
          lines: exactly(DESKTOP_BUTTON_LINES),
        }
  /** Under an open choice: its reason, what became of the person's reply to it, then Change this or the field it opened. */
  const underChoice = ({ id, why, reply }: DecidedChoice): Drawn[] => {
    const isTyping = Input !== null && typing === id
    const color = reply.result?.tone === 'error' ? (pal.tone.error ?? pal.mark.error) : pal.muted
    const field = { id, placeholder: CHOICE_FIELD.placeholder, submit: ROW_COPY.send }
    const keys = statusKeys({ id, keys: reply.key ? [reply.key] : [] })
    const buttons = reply.keepsKeySpace ? [keySpace(`status-${id}-keys-space`)] : keysRow(id, keys, width)
    const controls = isTyping ? statusField(textAt, field) : buttons
    const gapKey = `status-${id}-keys-gap`
    const gap = look === 'desktop' && controls.length > 0 ? [flush(gapKey, space(gapKey, CONTROL_GAP_PT))] : []

    return [
      ...(why === null ? [] : [paragraph(`status-${id}-why`, why, width)]),
      ...(reply.result ? [paragraph(`status-${id}-reply`, reply.result.text, width, color)] : []),
      ...gap,
      ...controls,
    ]
  }
  const choiceBlocks = (c: DecidedChoice, isLast: boolean): Drawn[] => {
    const isOpen = isDecidedOpen(c, isUnfolded)
    const title = choiceTitle(c, isOpen, isLast)
    const under = isOpen ? underChoice(c) : []
    const gapPt = look === 'desktop' ? ITEM_GAP_PT / 2 : ITEM_GAP_PT
    const gapBelow = isOpen && !isLast ? [space(`status-${c.id}-gap`, gapPt)] : []
    const key = `status-${c.id}`
    if (look === 'terminal')
      return [block(key, placed(`${key}-inset`, [title, ...under]), isBlockSelected(c.id)), ...gapBelow]

    return [title, ...(under.length === 0 ? [] : [block(`${key}-under`, placed(`${key}-inset`, under))]), ...gapBelow]
  }

  return (line: DecidedLine): Drawn => {
    const isOpen = isDecidedOpen(line, isUnfolded)
    const title = lineTitle(line, isOpen)
    const key = `status-${line.id}`
    const head = look === 'terminal' ? block(key, placed(`${key}-inset`, [title]), isBlockSelected(line.id)) : title
    const choices = isOpen ? line.choices.flatMap((c, n) => choiceBlocks(c, n === line.choices.length - 1)) : []
    const parts = [head, ...choices]

    return stackedIn(
      <Box key={`${key}-blocks`} flexDirection="column">
        {parts.map(p => p.el)}
      </Box>,
      parts,
    )
  }
}

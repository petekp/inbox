import { resumeNoteHere } from '../mod/mod-state'
import type { PaneStatusCtx, StatusTarget } from './pane-context'
import type { KeyAction } from './pane-keys'
import { foldKey } from './fold-keys'
import { NO_APP_MARGIN } from './pane-nested-rows'
import { DESKTOP_CELL_PT, STATUS_PAD_Y } from './pane-sizes'
import type { PaneStatusBlocks } from './pane-status-block'
import { paneStatusDecided } from './pane-status-decided'
import type { paneStatusField } from './pane-status-field'
import { desktopFrameLines, desktopSpaceLines, desktopTextLines, exactly, plus, stackedIn } from './pane-status-tops'
import type { Drawn } from './pane-status-tops'
import { resumeOf } from '../../core/view/banners'
import { foldGlyph } from '../../core/view/fold-chevron'
import { DESKTOP_LINE_PT, ITEM_GAP_PT, LIST_GAP_PT } from '../../core/view/layout'
import { deliveryLabel } from '../../core/view/rows'
import { CONTINUE_KEYS_ID, stepsKeyRows } from '../../core/view/steps-keys'
import { isNoteOpen } from '../../core/view/steps-note'
import type { NoteSentence, StepsNote } from '../../core/view/steps-note'
import { CONTINUED_LABEL, CONTINUE_LABEL } from '../../core/view/steps-summary'
import type { StepsStop } from '../../core/view/steps-summary'

/**
 * What the Status page shows between the goal and its steps: the summary with Tell the agent to continue,
 * the choices the agent made alone, and the note.
 */
export function paneStatusSummary(
  {
    look,
    Box,
    pal,
    view,
    foldRow,
    foldButton,
    markGlyph,
    markWidth,
    statusSpans,
    Input,
    typing,
  }: Pick<
    PaneStatusCtx,
    | 'look'
    | 'Box'
    | 'pal'
    | 'view'
    | 'foldRow'
    | 'foldButton'
    | 'markGlyph'
    | 'markWidth'
    | 'statusSpans'
    | 'Input'
    | 'typing'
  >,
  blocks: PaneStatusBlocks,
  {
    keysRow,
    statusKeys,
    isUnfolded,
    toggleFold,
    statusField,
  }: {
    keysRow: (id: string, keys: KeyAction[], width: number) => Drawn[]
    statusKeys: (t: StatusTarget) => KeyAction[]
    isUnfolded: (id: string) => boolean
    toggleFold: (id: string) => void
    statusField: ReturnType<typeof paneStatusField>
  },
) {
  const { isBlockSelected, block, blockWidth, markInset, insetWidth, inset, wrapped, paragraph, space } = blocks
  const page = view.steps
  // Under a met goal these lines sit in the goal's text column, past its mark.
  const isInset = view.statusPage.goal?.mark != null
  const width = isInset ? insetWidth : blockWidth
  const placed = (key: string, parts: Drawn[]) => (isInset && parts.length > 0 ? [inset(key, parts)] : parts)
  /** Tell the agent to continue, or the same button out once it was pressed, which keeps its place. */
  const continueKeys = (stop: StepsStop): KeyAction[] => {
    const target = stepsKeyRows(view, isUnfolded, true).find(t => t.id === CONTINUE_KEYS_ID)
    if (target) return statusKeys(target)
    if (!stop.canContinue || !stop.isContinueSent) return []

    return [
      {
        key: `resume-${CONTINUE_KEYS_ID}`,
        label: `✓ ${CONTINUED_LABEL}`,
        kind: 'handoff',
        emphasis: 'primary',
        isOut: true,
        onPress: () => undefined,
      },
    ]
  }
  /** Why the message did not arrive, or that the host could not say whether it did. */
  const continueNote = (stop: StepsStop): Drawn[] => {
    const { turnsStarted } = view.turns
    const said = resumeNoteHere(stop.at, turnsStarted, resumeOf({ at: stop.at }, view.lastActions, turnsStarted))
    if (said?.tone === 'error')
      return [paragraph('status-continue-failure', said.text, width, pal.tone.error ?? pal.mark.error)]
    if (!stop.isUnconfirmed) return []

    return [paragraph('status-continue-unconfirmed', deliveryLabel('unconfirmed', CONTINUE_LABEL), width)]
  }
  const summaryBlock = (): Drawn[] => {
    const { summary, stop } = page
    const parts = [
      ...(summary === null ? [] : [paragraph('status-summary', summary, width, null)]),
      ...(stop ? [...keysRow(CONTINUE_KEYS_ID, continueKeys(stop), width), ...continueNote(stop)] : []),
    ]
    if (parts.length === 0) return []

    return [
      block(`status-${CONTINUE_KEYS_ID}`, placed('status-continue-inset', parts), isBlockSelected(CONTINUE_KEYS_ID)),
    ]
  }
  const noteTitle = (note: StepsNote, isOpen: boolean): Drawn => {
    const key = foldKey(note.foldId)
    const toggle = () => toggleFold(note.foldId)
    const line = `${note.title} ${foldGlyph(isOpen)}`
    if (look === 'terminal')
      return wrapped(foldButton(key, note.title, isOpen, toggle, { isMuted: false }), line, width)
    const pad = { padY: STATUS_PAD_Y, padBelow: STATUS_PAD_Y }

    return {
      el: foldRow(key, note.title, isOpen, toggle, pad, {
        textAt: isInset ? markInset : 0,
        isMuted: false,
        tellsPointer: true,
      }),
      lines: plus(desktopTextLines(line, width), desktopFrameLines(STATUS_PAD_Y)),
    }
  }
  /** The width of a sentence, past its mark. The terminal keeps the last column clear, as the list does. */
  const sentenceWidth = look === 'desktop' ? width - markInset * DESKTOP_CELL_PT : width - markWidth - 1
  const sentenceLine = ({ id, mark, tone, text: said }: NoteSentence): Drawn => {
    const key = `status-note-${id}`
    const text = statusSpans(`${key}-text`, [{ text: said }], sentenceWidth)

    return {
      el: (
        <Box key={key} flexDirection="row" alignItems="flex-start">
          <Box width={markInset} flexShrink={0}>
            {markGlyph({ text: mark, isRunning: false }, key, tone ? pal.mark[tone] : pal.muted, tone ?? undefined)}
          </Box>
          <Box flexDirection="column" flexShrink={1} flexGrow={1}>
            {text.el}
          </Box>
        </Box>
      ),
      lines: text.lines,
    }
  }
  /** A note with nothing under its title: the title alone, muted, with no press. */
  const titleOnly = (note: StepsNote): Drawn => {
    const key = `status-${note.id}`
    const line = block(key, placed('status-note-inset', [paragraph('status-note-title', note.title, width)]), false)
    if (look === 'terminal') return line

    return {
      el: (
        <Box
          key={`${key}-card`}
          flexDirection="column"
          paddingTop={STATUS_PAD_Y}
          paddingBottom={STATUS_PAD_Y}
          backgroundColor={pal.selection}
        >
          {line.el}
        </Box>
      ),
      lines: plus(line.lines, desktopFrameLines(STATUS_PAD_Y)),
    }
  }
  /** What changed while the person was away: a fold whose title opens and shuts it. */
  const noteBlock = (note: StepsNote): Drawn => {
    if (note.isEmpty) return titleOnly(note)
    const isOpen = isNoteOpen(note, isUnfolded)
    const title = noteTitle(note, isOpen)
    const later = note.later === null ? [] : [paragraph('status-note-later', note.later, width)]
    const said = [...note.sentences.map(sentenceLine), ...later]
    const spaced = said.flatMap((line, at) =>
      at === 0 || look === 'terminal' ? [line] : [space(`status-note-gap-${at}`, LIST_GAP_PT), line],
    )
    const body = isOpen ? spaced : []
    const key = `status-${note.id}`
    if (look === 'terminal') return block(key, placed('status-note-inset', [title, ...body]), isBlockSelected(note.id))
    const parts = [title, ...(isOpen ? [block('status-note-body', placed('status-note-inset', body))] : [])]
    const padBelow = isOpen ? STATUS_PAD_Y : 0

    return stackedIn(
      <Box key={key} flexDirection="column" paddingBottom={padBelow} backgroundColor={pal.selection}>
        {parts.map(p => p.el)}
      </Box>,
      [...parts, { el: <Box key={`${key}-pad`} />, lines: exactly(desktopSpaceLines(padBelow)) }],
    )
  }
  const decidedLine = paneStatusDecided({ look, Box, pal, foldRow, foldButton, Input, typing }, blocks, {
    isInset,
    width,
    placed,
    keysRow,
    statusKeys,
    isUnfolded,
    toggleFold,
    statusField,
  })
  /** The space above the line of choices and above the note, in whole lines in the terminal. */
  const gapLines = look === 'desktop' ? ITEM_GAP_PT / DESKTOP_LINE_PT : 1
  const gapAbove = (id: string): Drawn => ({
    el: <Box key={`status-${id}-gap-above`} height={gapLines} flexShrink={0} {...NO_APP_MARGIN} />,
    lines: exactly(gapLines),
  })

  return (): Drawn[] => [
    ...summaryBlock(),
    ...(page.decided === null ? [] : [gapAbove(page.decided.id), decidedLine(page.decided)]),
    ...(page.note === null ? [] : [gapAbove(page.note.id), noteBlock(page.note)]),
  ]
}

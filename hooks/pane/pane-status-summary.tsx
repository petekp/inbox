import { resumeNoteHere } from '../mod/mod-state'
import type { PaneStatusCtx, StatusTarget } from './pane-context'
import type { KeyAction } from './pane-keys'
import { foldKey } from './fold-keys'
import { DESKTOP_CELL_PT, STATUS_PAD_Y, desktopPad } from './pane-sizes'
import type { PaneStatusBlocks } from './pane-status-block'
import { desktopFrameLines, desktopSpaceLines, desktopTextLines, exactly, plus, stackedIn } from './pane-status-tops'
import type { Drawn } from './pane-status-tops'
import { resumeOf } from '../../core/view/banners'
import { foldGlyph } from '../../core/view/fold-chevron'
import { CONTROL_GAP_PT, DESKTOP_LINE_PT, ITEM_GAP_PT } from '../../core/view/layout'
import { deliveryLabel } from '../../core/view/rows'
import { CONTINUE_KEYS_ID, stepsKeyRows } from '../../core/view/steps-keys'
import { CHANGE_WORD_GAP, isNoteOpen } from '../../core/view/steps-note'
import type { NoteChange, NoteChoice, StepsNote } from '../../core/view/steps-note'
import { CONTINUED_LABEL, CONTINUE_LABEL } from '../../core/view/steps-summary'
import type { StepsStop } from '../../core/view/steps-summary'

/** What the Status page shows between the goal and its steps: the summary with Tell the agent to continue, and the note. */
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
  }: Pick<
    PaneStatusCtx,
    'look' | 'Box' | 'pal' | 'view' | 'foldRow' | 'foldButton' | 'markGlyph' | 'markWidth' | 'statusSpans'
  >,
  { isBlockSelected, block, blockWidth, markInset, insetWidth, inset, wrapped, paragraph }: PaneStatusBlocks,
  {
    keysRow,
    statusKeys,
    isUnfolded,
    toggleFold,
  }: {
    keysRow: (id: string, keys: KeyAction[], width: number) => Drawn[]
    statusKeys: (t: StatusTarget) => KeyAction[]
    isUnfolded: (id: string) => boolean
    toggleFold: (id: string) => void
  },
) {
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
    if (look === 'terminal') return wrapped(foldButton(key, note.title, isOpen, toggle, false), line, width)
    const pad = { padY: STATUS_PAD_Y, padBelow: STATUS_PAD_Y }

    return {
      el: foldRow(key, note.title, isOpen, toggle, pad, { textAt: isInset ? markInset : 0, isMuted: false }),
      lines: plus(desktopTextLines(line, width), desktopFrameLines(STATUS_PAD_Y)),
    }
  }
  /** The width of a change's text, past its mark. The terminal keeps the last column clear, as the list does. */
  const changeWidth = look === 'desktop' ? width - markInset * DESKTOP_CELL_PT : width - markWidth - 1
  const changeLine = ({ id, mark, tone, name, word }: NoteChange): Drawn => {
    const key = `status-note-${id}`
    const words =
      word === null ? [] : [{ text: `${CHANGE_WORD_GAP}${word}`, isMuted: true as const, isUnbroken: true as const }]
    const text = statusSpans(`${key}-text`, [{ text: name }, ...words], changeWidth)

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
  const choiceLine = ({ id, text, why }: NoteChoice): Drawn =>
    statusSpans(
      `status-note-${id}`,
      [{ text }, ...(why === null ? [] : [{ text: ` ${why}`, isMuted: true as const }])],
      width,
    )
  const decidedPad = look === 'desktop' ? desktopPad(CONTROL_GAP_PT) : 1
  const decidedSpace: Drawn = {
    el: <Box key="status-note-space" flexShrink={0} paddingTop={decidedPad} />,
    lines: exactly(look === 'desktop' ? desktopSpaceLines(decidedPad) : 1),
  }
  /** What changed while the person was away: a fold whose title opens and shuts it. */
  const noteBlock = (note: StepsNote): Drawn => {
    const isOpen = isNoteOpen(note, isUnfolded)
    const title = noteTitle(note, isOpen)
    const decided =
      note.decided.length === 0
        ? []
        : [
            ...(note.changes.length === 0 ? [] : [decidedSpace]),
            ...(note.decidedTitle === null ? [] : [paragraph('status-note-decided', note.decidedTitle, width)]),
            ...note.decided.map(choiceLine),
          ]
    const body = isOpen ? [...note.changes.map(changeLine), ...decided] : []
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
  /** The space above the note, in whole lines in the terminal. */
  const noteGapLines = look === 'desktop' ? ITEM_GAP_PT / DESKTOP_LINE_PT : 1
  const noteGap: Drawn = {
    el: <Box key="status-note-gap" height={noteGapLines} flexShrink={0} />,
    lines: exactly(noteGapLines),
  }

  return (): Drawn[] => [...summaryBlock(), ...(page.note === null ? [] : [noteGap, noteBlock(page.note)])]
}

import { resumeNoteHere } from '../mod/mod-state'
import type { PaneStatusCtx, StatusTarget } from './pane-context'
import type { KeyAction } from './pane-keys'
import { foldKey } from './fold-keys'
import { DESKTOP_CELL_PT, STATUS_PAD_Y, desktopPad } from './pane-sizes'
import type { PaneStatusBlocks } from './pane-status-block'
import type { paneStatusField } from './pane-status-field'
import { desktopFrameLines, desktopSpaceLines, desktopTextLines, exactly, plus, stackedIn } from './pane-status-tops'
import type { Drawn } from './pane-status-tops'
import { resumeOf } from '../../core/view/banners'
import { foldGlyph } from '../../core/view/fold-chevron'
import { CONTROL_GAP_PT, DESKTOP_LINE_PT, ITEM_GAP_PT, LIST_GAP_PT } from '../../core/view/layout'
import { CHOICE_FIELD } from '../../core/view/choice-reply'
import { deliveryLabel, ROW_COPY } from '../../core/view/rows'
import { CONTINUE_KEYS_ID, stepsKeyRows } from '../../core/view/steps-keys'
import { isNoteOpen } from '../../core/view/steps-note'
import type { NoteChoice, NoteSentence, StepsNote } from '../../core/view/steps-note'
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
  { isBlockSelected, block, blockWidth, markInset, insetWidth, inset, wrapped, paragraph }: PaneStatusBlocks,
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
  /** A choice and its reason, then what became of the person's reply to it, then Change this or the field it opened. */
  const choiceLines = ({ id, text, why, reply }: NoteChoice): Drawn[] => {
    const isTyping = Input !== null && typing === id
    const line = statusSpans(
      `status-note-${id}`,
      [{ text }, ...(why === null ? [] : [{ text: ` ${why}`, isMuted: true as const }])],
      width,
    )
    const color = reply.result?.tone === 'error' ? (pal.tone.error ?? pal.mark.error) : pal.muted
    const result = reply.result ? [paragraph(`status-note-${id}-reply`, reply.result.text, width, color)] : []
    const field = { id, placeholder: CHOICE_FIELD.placeholder, submit: ROW_COPY.send }
    const keys = keysRow(id, statusKeys({ id, keys: reply.key ? [reply.key] : [] }), width)

    return [line, ...result, ...(isTyping ? statusField(isInset ? markInset : 0, field) : keys)]
  }
  /** A space inside the note, of `pt` in the Claude app and one line in the terminal. */
  const space = (key: string, pt: number): Drawn => {
    const pad = look === 'desktop' ? desktopPad(pt) : 1

    return {
      el: <Box key={key} flexShrink={0} paddingTop={pad} />,
      lines: exactly(look === 'desktop' ? desktopSpaceLines(pad) : 1),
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
    const decidedHead =
      note.decided.length === 0
        ? []
        : [
            ...(note.sentences.length === 0 ? [] : [space('status-note-space', CONTROL_GAP_PT)]),
            ...(note.decidedTitle === null ? [] : [paragraph('status-note-decided', note.decidedTitle, width)]),
          ]
    const choices = note.decided.map((c, at) => ({
      id: c.id,
      gap: at === 0 ? [] : [space(`status-${c.id}-gap`, ITEM_GAP_PT)],
      lines: choiceLines(c),
    }))
    const later = note.later === null ? [] : [paragraph('status-note-later', note.later, width)]
    const said = [...note.sentences.map(sentenceLine), ...later]
    const spaced = said.flatMap((line, at) =>
      at === 0 || look === 'terminal' ? [line] : [space(`status-note-gap-${at}`, LIST_GAP_PT), line],
    )
    const body = isOpen ? [...spaced, ...decidedHead] : []
    const key = `status-${note.id}`
    if (look === 'terminal') {
      const head = block(key, placed('status-note-inset', [title, ...body]), isBlockSelected(note.id))
      const choiceBlocks = choices.flatMap(({ id, gap, lines }) => [
        ...gap,
        block(`status-${id}`, placed(`status-${id}-inset`, lines), isBlockSelected(id)),
      ])

      return stackedIn(
        <Box key={`${key}-blocks`} flexDirection="column">
          {[head, ...(isOpen ? choiceBlocks : [])].map(p => p.el)}
        </Box>,
        [head, ...(isOpen ? choiceBlocks : [])],
      )
    }
    const opened = [...body, ...choices.flatMap(c => [...c.gap, ...c.lines])]
    const parts = [title, ...(isOpen ? [block('status-note-body', placed('status-note-inset', opened))] : [])]
    const lastChoice = note.decided.at(-1)
    const endsInButton = lastChoice !== undefined && (lastChoice.reply.key !== null || typing === lastChoice.id)
    const openPadBelow = endsInButton ? desktopPad(CONTROL_GAP_PT) : STATUS_PAD_Y
    const padBelow = isOpen ? openPadBelow : 0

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

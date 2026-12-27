import type { AnswerRow } from '../../core/view/action-plan'
import type { PaneBase } from './pane-context'
import type { PaneRowLines } from './pane-row-lines'
import type { KeyAction } from './pane-keys'
import { terminalLabelCells } from './pane-row-keys'
import { isSteppedIn, isSupportingPart } from '../../core/view/row-parts'
import type { RowPart } from '../../core/view/row-parts'
import type { RowView } from '../../core/view/rows'
import type { TreePos } from './terminal-text'

/** `lead` draws muted before `label`, which then draws bold, as the earlier answer's line reads "You answered **Flick**". */
export type AskEntry = {
  key: string
  part: Extract<RowPart, 'holdsUp' | 'context' | 'earlier' | 'answer' | 'note' | 'answers' | 'reason'>
  /** The trunk's shape beside an answer and its note, or null for a line of text and past the last answer's button. */
  pos: TreePos | null
  lead?: string
  label: string
  rest: string
  /** An answer, drawn as its button in place of `label`. */
  option?: KeyAction
  /** The answers side by side, drawn as their buttons on one line in place of `label`. */
  options?: KeyAction[]
  /** The answer this line is the note of, which it nests under at the answer's label. */
  noteOf?: KeyAction
}

/**
 * An open question's or task's Holds up line, context, earlier answer and answers, in that order. The answers hang from
 * a trunk that starts under the text over them and ends at the last one. Answers that `answerRow` lets sit side by side
 * and that fit `width` share one branch, with the recommendation's reason under them. The terminal draws the trunk with
 * box characters, and `paneDesktopCard` with hairlines.
 */
export function paneAskTree(
  { Box, Text, pal, space }: Pick<PaneBase, 'Box' | 'Text' | 'pal' | 'space'>,
  { branch }: Pick<PaneRowLines, 'branch'>,
  keyedButton: (rowId: string, isFollowUp?: boolean, width?: number) => (action: KeyAction) => JSX.Element,
  answersFit: (answers: KeyAction[], width: number) => boolean,
) {
  const sideBySide = (answers: KeyAction[], recLine: string | null): AskEntry[] => [
    { key: 'options', part: 'answers', pos: 'mid', label: '', rest: '', options: answers },
    ...(recLine
      ? [
          {
            key: 'reason-options',
            part: 'reason' as const,
            pos: 'pass' as const,
            label: '',
            rest: recLine,
            noteOf: answers[0]!,
          },
        ]
      : []),
  ]
  const stacked = (answers: KeyAction[]) =>
    answers.flatMap((option, n): AskEntry[] => [
      { key: `option-${n}`, part: 'answer', pos: 'mid', label: option.label, rest: '', option },
      ...(option.note
        ? [
            {
              key: `reason-${n}`,
              part: 'note' as const,
              pos: 'pass' as const,
              label: '',
              rest: option.note,
              noteOf: option,
            },
          ]
        : []),
    ])
  /** An open row's lines, its answers in `width`, points on desktop and cells in the terminal. */
  const rowEntries = (view: RowView, answers: KeyAction[], answerRow: AnswerRow | null, width: number): AskEntry[] => {
    if (view.type === 'finding' || view.state.is === 'settled') return []
    const holdsUp = view.state.is === 'open' ? view.holdsUpLine : null
    const earlier = view.earlierLine
    const texts: AskEntry[] = [
      ...(holdsUp ? [{ key: 'holds-up', part: 'holdsUp' as const, pos: null, label: '', rest: holdsUp }] : []),
      ...(view.contextLine
        ? [{ key: 'context', part: 'context' as const, pos: null, label: '', rest: view.contextLine }]
        : []),
      ...(earlier
        ? [
            {
              key: 'earlier',
              part: 'earlier' as const,
              pos: null,
              lead: earlier.lead,
              label: earlier.answer,
              rest: earlier.rest,
            },
          ]
        : []),
    ]
    const options = answerRow && answersFit(answers, width) ? sideBySide(answers, answerRow.recLine) : stacked(answers)
    const last = options.findLastIndex(o => o.pos === 'mid')

    return [...texts, ...options.map((o, n): AskEntry => (n < last ? o : { ...o, pos: n === last ? 'last' : null }))]
  }
  const restColor = (e: AskEntry) => (isSupportingPart(e.part) ? pal.supporting : pal.muted)
  /** An entry with no button, its text wrapped. */
  const entryText = (e: AskEntry) =>
    e.lead || e.label ? (
      <Text wrap="wrap">
        {e.lead ? <Text color={pal.muted}>{e.lead}</Text> : null}
        {e.label ? <Text bold={e.lead !== undefined}>{e.label}</Text> : null}
        <Text color={restColor(e)}>{e.rest}</Text>
      </Text>
    ) : (
      <Text wrap="wrap" color={restColor(e)}>
        {e.rest}
      </Text>
    )
  /**
   * Draws `entries` from `rowEntries`, each `partSpace` under the part above it, the first under `top`. An answer and
   * its note sit `step` cells in, in `width` cells, which an answer's label wraps to.
   */
  const askTree = (
    viewId: string,
    entries: AskEntry[],
    { top, step, width }: { top: RowPart; step: number; width: number },
    partSpace: (above: RowPart, below: AskEntry['part']) => number,
  ) => {
    if (entries.length === 0) return null

    return (
      <Box flexDirection="column">
        {entries.map((e, n) => (
          <Box
            key={e.key}
            flexDirection="row"
            position="relative"
            overflow="hidden"
            marginTop={partSpace(entries[n - 1]?.part ?? top, e.part)}
          >
            {e.pos ? branch(e.pos, 0, 0, pal.selectionLine ?? pal.line, 0, `tree-${e.key}`) : null}
            <Box
              flexShrink={1}
              paddingLeft={(isSteppedIn(e.part) ? step : 0) + (e.noteOf ? terminalLabelCells(e.noteOf) : 0)}
            >
              {e.options ? (
                <Box flexDirection="row" columnGap={space.buttonGap}>
                  {e.options.map(keyedButton(viewId, false, width))}
                </Box>
              ) : e.option ? (
                keyedButton(viewId, false, width)(e.option)
              ) : (
                entryText(e)
              )}
            </Box>
          </Box>
        ))}
      </Box>
    )
  }

  return { askTree, rowEntries, entryText }
}

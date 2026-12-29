import type { PaneBase } from './pane-context'
import type { PaneRowLines } from './pane-row-lines'
import type { KeyAction, RowKeyActions } from './pane-keys'
import { terminalLabelCells } from './pane-row-keys'
import type { PaneRowKeys } from './pane-row-keys'
import { isSteppedIn, isSupportingPart } from '../../core/view/row-parts'
import type { Connector, RowPart } from '../../core/view/row-parts'
import type { RowView } from '../../core/view/rows'
import type { TreePos } from './terminal-text'

export type AskEntry = {
  key: string
  part: Extract<
    RowPart,
    | 'command'
    | 'holdsUp'
    | 'context'
    | 'detail'
    | 'answer'
    | 'note'
    | 'answers'
    | 'reason'
    | 'status'
    | 'buttons'
    | 'field'
  >
  /** The trunk's shape beside a part it leads to or passes, or null for a line of text and past the last branch. */
  pos: TreePos | null
  /** The line's text, empty where it draws buttons. */
  rest: string
  /** An answer, drawn as its button. */
  option?: KeyAction
  /** The answers side by side, or one line of a task's steps and results, drawn as their buttons on one line. */
  options?: KeyAction[]
  /** What a part under the answers draws: the status, one line of the row's other buttons, or the reply field. */
  drawn?: JSX.Element
  /** Its first line is a line of text on desktop, whose middle sits higher than a button's. */
  isTextLine?: boolean
  /** The answer this line is the note of, which it nests under at the answer's label. */
  noteOf?: KeyAction
}

/**
 * An open question's or task's command, Holds up line, context and points, then what its connector leads to. The answers hang
 * from a trunk that starts under the text over them and ends at the last line of buttons under them. Answers that
 * `answerRow` lets sit side by side and that fit `width` share one branch, with the recommendation's reason under
 * them. A task's steps and results wrap, with a branch to each line. The terminal draws the trunk with box
 * characters, and `paneDesktopCard` with hairlines.
 */
export function paneAskTree(
  { Box, Text, pal, space }: Pick<PaneBase, 'Box' | 'Text' | 'pal' | 'space'>,
  { branch }: Pick<PaneRowLines, 'branch'>,
  keyedButton: (rowId: string, isFollowUp?: boolean, width?: number) => (action: KeyAction) => JSX.Element,
  { answersFit, resultLines }: Pick<PaneRowKeys, 'answersFit' | 'resultLines'>,
) {
  const sideBySide = (answers: KeyAction[], recLine: string | null): AskEntry[] => [
    { key: 'options', part: 'answers', pos: 'mid', rest: '', options: answers },
    ...(recLine
      ? [
          {
            key: 'reason-options',
            part: 'reason' as const,
            pos: 'pass' as const,

            rest: recLine,
            noteOf: answers[0]!,
          },
        ]
      : []),
  ]
  const stacked = (answers: KeyAction[]) =>
    answers.flatMap((option, n): AskEntry[] => [
      { key: `option-${n}`, part: 'answer', pos: 'mid', rest: '', option },
      ...(option.note
        ? [
            {
              key: `reason-${n}`,
              part: 'note' as const,
              pos: 'pass' as const,

              rest: option.note,
              noteOf: option,
            },
          ]
        : []),
    ])
  const branchesOf = (
    { options, results, answerRow }: Pick<RowKeyActions, 'options' | 'results' | 'answerRow'>,
    width: number,
  ): AskEntry[] => {
    if (results.length > 0)
      return resultLines(results, width).map((line, n) => ({
        key: `results-${n}`,
        part: 'answers',
        pos: 'mid',
        rest: '',
        options: line,
      }))

    return answerRow && answersFit(options, width) ? sideBySide(options, answerRow.recLine) : stacked(options)
  }
  /**
   * An open row's lines, its answers in `width`, points on desktop and cells in the terminal. `under` is what the
   * connector passes or leads to under the answers. A row with no connector has only its lines of text.
   */
  const rowEntries = (
    view: RowView,
    actions: Pick<RowKeyActions, 'options' | 'results' | 'answerRow' | 'connector'>,
    under: AskEntry[],
    width: number,
  ): AskEntry[] => {
    if (view.type === 'finding' || view.state.is === 'settled') return []
    const holdsUp = view.state.is === 'open' ? view.holdsUpLine : null
    const texts: AskEntry[] = [
      ...(view.commandLine ? [{ key: 'command', part: 'command' as const, pos: null, rest: view.commandLine }] : []),
      ...(holdsUp ? [{ key: 'holds-up', part: 'holdsUp' as const, pos: null, rest: holdsUp }] : []),
      ...(view.contextLine ? [{ key: 'context', part: 'context' as const, pos: null, rest: view.contextLine }] : []),
      ...(view.pointLines ? [{ key: 'points', part: 'detail' as const, pos: null, rest: view.pointLines }] : []),
    ]
    if (actions.connector === null) return texts
    const onTrunk = [...branchesOf(actions, width), ...under]
    const last = onTrunk.findLastIndex(o => o.pos === 'mid')

    return [...texts, ...onTrunk.map((o, n): AskEntry => (n < last ? o : { ...o, pos: n === last ? 'last' : null }))]
  }
  const restColor = (e: AskEntry) => (isSupportingPart(e.part) ? pal.supporting : pal.muted)
  /** An entry with no button, its text wrapped. */
  const entryText = (e: AskEntry) => (
    <Box flexDirection="column">
      {e.rest.split('\n').map(line => (
        <Text wrap="wrap" color={restColor(e)}>
          {line || ' '}
        </Text>
      ))}
    </Box>
  )
  /**
   * Draws `entries` from `rowEntries`, each `partSpace` under the part above it, the first under `top`. An answer and
   * its note sit `step` cells in, in `width` cells, which an answer's label wraps to. The trunk runs on through the space
   * between two parts it passes.
   */
  const askTree = (
    viewId: string,
    entries: AskEntry[],
    { top, step, width, connector }: { top: RowPart; step: number; width: number; connector: Connector },
    partSpace: (above: RowPart, below: AskEntry['part']) => number,
  ) => {
    if (entries.length === 0) return null

    return (
      <Box flexDirection="column">
        {entries.map((e, n) => {
          const above = entries[n - 1]
          const spaceAbove = partSpace(above?.part ?? top, e.part)
          const isTrunkAbove = above !== undefined && above.pos !== null && e.pos !== null

          return (
            <Box
              key={e.key}
              flexDirection="row"
              position="relative"
              overflow="hidden"
              {...(isTrunkAbove ? { paddingTop: spaceAbove } : { marginTop: spaceAbove })}
            >
              {e.pos
                ? branch(e.pos, isTrunkAbove ? spaceAbove : 0, 0, pal.selectionLine ?? pal.line, 0, `tree-${e.key}`)
                : null}
              <Box
                flexShrink={1}
                paddingLeft={
                  (isSteppedIn(e.part, connector) ? step : 0) + (e.noteOf ? terminalLabelCells(e.noteOf) : 0)
                }
              >
                {e.options ? (
                  <Box flexDirection="row" columnGap={space.buttonGap}>
                    {e.options.map(keyedButton(viewId, false, width))}
                  </Box>
                ) : e.option ? (
                  keyedButton(viewId, false, width)(e.option)
                ) : (
                  (e.drawn ?? entryText(e))
                )}
              </Box>
            </Box>
          )
        })}
      </Box>
    )
  }

  return { askTree, rowEntries, entryText }
}

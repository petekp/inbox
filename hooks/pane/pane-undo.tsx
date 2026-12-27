import type { UiPressArgument } from 'claude-code'
import type { RowPress } from '../../core/domain/presses'
import { UNDO_KEY } from '../../core/view/help'
import { pressRowId, type PrPress } from '../../core/view/pr-press'
import type { SettledState, UndoLabel } from '../../core/view/rows'
import { SETTLED_MS } from '../../core/view/timing'
import { pressedOf } from '../../core/view/tones'
import { undoSvg } from './desktop-svg'
import type { PaneHandlers, PaneRowPartsCtx } from './pane-context'
import { followUpPresses } from './pane-keys'
import { DESKTOP_CELL_PT, DESKTOP_LINE_PT, desktopPad, UNDO_CELLS, UNDO_HEIGHT_PT } from './pane-sizes'
import type { PressAreaProps } from './press-client'
import { terminalUndoText, undoText } from './terminal-text'

/** How far Undo reaches into the row's padding above and below its line, so a row with Undo is as tall as one without. */
const UNDO_REACH_PT = (UNDO_HEIGHT_PT - DESKTOP_LINE_PT) / 2

/** Undo's fill under the pointer. One alpha serves both of the app's themes. */
const UNDO_HOVER = 'rgba(128, 128, 128, 0.12)'

/** The button that takes a press back, Undo or Cancel, and the place a desktop row keeps for it. */
export function paneUndo(
  { hasClient, elements, look, Text, pal, Box, now, Button }: PaneRowPartsCtx,
  { runPress }: Pick<PaneHandlers, 'runPress'>,
) {
  const svgClientElements = hasClient && 'Svg' in elements ? elements : null
  const undoButton = (undo: RowPress | PrPress, undoLabel: UndoLabel, at: number | null) => {
    const key = `undo-${pressRowId(undo)}`
    const onPress = (press: UiPressArgument) => runPress(undo, press)
    if (svgClientElements) {
      followUpPresses.set(key, onPress)
      const leftMs = at === null ? 0 : Math.max(0, SETTLED_MS - (now - at))
      return (
        <Box key={`${key}-${at}`} width={UNDO_CELLS} height={UNDO_HEIGHT_PT / DESKTOP_LINE_PT}>
          <svgClientElements.Svg
            source={undoSvg(undoText(undoLabel), leftMs / SETTLED_MS, leftMs)}
            alt={undoLabel}
            width={UNDO_CELLS * DESKTOP_CELL_PT}
            height={UNDO_HEIGHT_PT}
          />
          <Box position="absolute" top={0} left={0}>
            <svgClientElements.Client
              key={key}
              module="./press-client.tsx"
              width={UNDO_CELLS}
              height={UNDO_HEIGHT_PT / DESKTOP_LINE_PT}
              props={{ pressKey: key, hover: UNDO_HOVER, pressed: pressedOf(UNDO_HOVER) } satisfies PressAreaProps}
            />
          </Box>
        </Box>
      )
    }
    if (look !== 'terminal' || at === null) return <Button key={key} label={undoText(undoLabel)} onPress={onPress} />
    const cells = [...terminalUndoText(undoLabel)]
    const keyAt = cells.indexOf(UNDO_KEY)
    const filled = Math.ceil((Math.max(0, SETTLED_MS - (now - at)) / SETTLED_MS) * cells.length)

    return (
      <Button key={key} onPress={onPress}>
        {cells.map((cell, n) => (
          <Text
            key={`${key}-${n}`}
            {...(n < filled ? { backgroundColor: pal.divider } : {})}
            {...(n === keyAt ? { color: pal.key } : {})}
          >
            {cell}
          </Text>
        ))}
      </Button>
    )
  }
  // A desktop result is cut beside the button, so the button's place keeps its size after it ends and the words stay.
  const undoPlace = (
    id: string,
    undo: RowPress | PrPress | null,
    { at, offersUndo, undoLabel }: Pick<SettledState, 'at' | 'offersUndo' | 'undoLabel'>,
  ) =>
    svgClientElements && offersUndo ? (
      <Box
        key={`undo-place-${id}`}
        width={UNDO_CELLS}
        height={UNDO_HEIGHT_PT / DESKTOP_LINE_PT}
        marginY={-desktopPad(UNDO_REACH_PT)}
      >
        {undo ? undoButton(undo, undoLabel, at) : null}
      </Box>
    ) : undo ? (
      undoButton(undo, undoLabel, at)
    ) : null

  return { undoButton, undoPlace }
}

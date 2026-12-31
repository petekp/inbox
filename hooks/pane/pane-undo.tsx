import type { UiPressArgument } from 'claude-code'
import type { RowPress } from '../../core/domain/presses'
import { UNDO_KEY } from '../../core/view/help'
import { pressRowId, type PrPress } from '../../core/view/pr-press'
import type { UndoLabel } from '../../core/view/rows'
import { SETTLED_MS } from '../../core/view/timing'
import { desktopButtonPt } from './desktop-metrics'
import { undoSvg } from './desktop-svg'
import type { PaneHandlers, PaneRowPartsCtx } from './pane-context'
import { followUpPresses } from './pane-keys'
import { DESKTOP_ANSWER_BUTTON_PT, DESKTOP_CELL_PT, DESKTOP_LINE_PT } from './pane-sizes'
import type { PressAreaProps } from './press-client'
import { terminalUndoText, undoText } from './terminal-text'

/** Undo's fill under the pointer, and held down. One alpha serves both of the app's themes. */
export const UNDO_FILL = { hover: 'rgba(128, 128, 128, 0.12)', pressed: 'rgba(128, 128, 128, 0.16)' }

/** The button's height on desktop, in lines: a native answer Button's. */
const DESKTOP_UNDO_LINES = DESKTOP_ANSWER_BUTTON_PT / DESKTOP_LINE_PT

/** Draws the button that takes a press back, Undo or Cancel, and the space it leaves. */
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
      const label = undoText(undoLabel)
      const widthPt = desktopButtonPt(label, false)
      const cells = widthPt / DESKTOP_CELL_PT
      const leftMs = at === null ? 0 : Math.max(0, SETTLED_MS - (now - at))
      return (
        <Box key={`${key}-${at}`} width={cells} height={DESKTOP_UNDO_LINES}>
          <svgClientElements.Svg
            source={undoSvg(label, widthPt, leftMs / SETTLED_MS, leftMs)}
            alt={undoLabel}
            width={widthPt}
            height={DESKTOP_ANSWER_BUTTON_PT}
          />
          <Box position="absolute" top={0} left={0}>
            <svgClientElements.Client
              key={key}
              module="./press-client.tsx"
              width={cells}
              height={DESKTOP_UNDO_LINES}
              props={{ pressKey: key, rows: DESKTOP_UNDO_LINES, ...UNDO_FILL } satisfies PressAreaProps}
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

  /** The button's space once it is gone, which `state.keepsUndoSpace` keeps while the person uses the list. */
  const undoSpace = <Box key="undo-space" height={svgClientElements ? DESKTOP_UNDO_LINES : 1} />

  return { undoButton, undoSpace }
}

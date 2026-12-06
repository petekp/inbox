import type { PaneBase } from './pane-context'
import { CONTROL_GAP_PT, TEXT_FIELD_MAX_WIDTH_PT } from '../../core/view/layout'
import {
  DESKTOP_CELL_PT,
  DESKTOP_EMPTY_SUBMIT_PT,
  DESKTOP_FIELD_BUTTON_GAP_PT,
  DESKTOP_FIELD_RING_PT,
  desktopPad,
} from './pane-sizes'

/**
 * The desktop Input's `submitLabel`. Its submit draws on the row under the field with the field's other buttons, so
 * the empty button the Input still draws beside the field is clipped away.
 */
export const DESKTOP_NO_SUBMIT = ''

const cells = (pt: number) => pt / DESKTOP_CELL_PT

/**
 * A desktop field `fieldPt` wide. Its Box is as much wider as the Input's empty submit button and its gap take, and a
 * Box around it clips them off, leaving room for the field's focus ring on every side.
 */
function clippedDesktopField(Box: PaneBase['Box'], field: JSX.Element, fieldPt: number) {
  const ring = DESKTOP_FIELD_RING_PT

  return (
    <Box
      overflow="hidden"
      flexShrink={0}
      width={cells(fieldPt + 2 * ring)}
      marginLeft={-cells(ring)}
      paddingLeft={cells(ring)}
      marginY={-desktopPad(ring)}
      paddingY={desktopPad(ring)}
    >
      <Box
        flexDirection="column"
        flexShrink={0}
        width={cells(fieldPt + DESKTOP_FIELD_BUTTON_GAP_PT + DESKTOP_EMPTY_SUBMIT_PT)}
      >
        {field}
      </Box>
    </Box>
  )
}

/** The width a desktop field and its buttons draw on a line `linePt` wide, in whole cells. */
export const desktopFieldPt = (linePt: number) =>
  Math.floor(Math.min(linePt, TEXT_FIELD_MAX_WIDTH_PT) / DESKTOP_CELL_PT) * DESKTOP_CELL_PT

/**
 * A text field over the row of its buttons, which sit at the row's right edge. On desktop both span `desktopPt`, from
 * `desktopFieldPt`. On the terminal the buttons' row spans `textColumns`, and the field `fieldColumns`, which run to the
 * pane's edge: Claude Code wraps a focused field of several rows at the pane's width less its hint, whatever its Box's width, and
 * draws only one row of it in a narrower Box.
 */
export function fieldOverButtons(
  { look, Box }: Pick<PaneBase, 'look' | 'Box'>,
  key: string,
  field: JSX.Element,
  buttons: JSX.Element,
  { desktopPt, textColumns, fieldColumns }: { desktopPt: number; textColumns: number; fieldColumns: number },
) {
  const isDesktop = look === 'desktop'

  return (
    <Box key={key} flexDirection="column" {...(isDesktop ? { width: cells(desktopPt) } : {})}>
      {isDesktop ? (
        clippedDesktopField(Box, field, desktopPt)
      ) : (
        <Box width={fieldColumns} flexShrink={0}>
          {field}
        </Box>
      )}
      <Box
        flexDirection="row"
        width={isDesktop ? cells(desktopPt) : textColumns}
        marginTop={isDesktop ? desktopPad(CONTROL_GAP_PT) : 0}
      >
        <Box flexGrow={1} />
        {buttons}
      </Box>
    </Box>
  )
}

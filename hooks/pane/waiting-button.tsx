import type { PaneBase } from './pane-context'
import type { KeyAction } from './pane-keys'
import { desktopTextPt } from './desktop-metrics'
import { DESKTOP_CELL_PT, DESKTOP_FRAME_BORDER_CELLS, DESKTOP_FRAME_BORDER_LINES } from './pane-sizes'

/**
 * How much wider a primary Button's bolder label draws than a default one's, as a share of it. Measured in the inbox-ui
 * VM's Claude app on 2026-12-31.
 */
const PRIMARY_LABEL_GAIN = 0.023
/** The app's page color, which its theme keys name for text on a filled control. */
const PAGE = 'inverseText'

/**
 * A desktop button whose press is out: the app's default Button with its label dimmed. Its fill is translucent, and over an
 * open row's fill in the dark theme the label reads under `WAITING_TEXT_CONTRAST`, so the page's color stands behind it.
 * The Box needs a border for the app to round its corners.
 */
export const desktopWaitingButton = (
  { Box, Button }: Pick<PaneBase, 'Box' | 'Button'>,
  button: { key: string; label: string; isPrimary: boolean; onPress: KeyAction['onPress'] },
) => {
  const { key, label, isPrimary, onPress } = button
  const boldPt = isPrimary ? (desktopTextPt(label) * PRIMARY_LABEL_GAIN) / 2 : 0

  return (
    <Box
      key={`waiting-${key}`}
      borderStyle="single"
      borderColor={PAGE}
      backgroundColor={PAGE}
      paddingX={boldPt / DESKTOP_CELL_PT}
      paddingY={0}
      marginX={-DESKTOP_FRAME_BORDER_CELLS}
      marginY={-2 * DESKTOP_FRAME_BORDER_LINES}
    >
      <Button key={key} dimColor label={label} onPress={onPress} />
    </Box>
  )
}

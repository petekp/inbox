import type { PaneBase } from './pane-context'
import {
  DESKTOP_FRAME_BORDER_CELLS,
  DESKTOP_FRAME_BORDER_SPACE,
  DESKTOP_MARK_CELLS,
  DESKTOP_SIDE_CELLS,
} from './pane-sizes'

export function paneRowFrame({ space, Box }: Pick<PaneBase, 'space' | 'Box'>) {
  const desktopFrame = ({
    key,
    mark = null,
    side = null,
    fill,
    padY = space.rowPad,
    padBelow = padY,
    isSideCentered = false,
    indent = 0,
    isMarkHung = true,
    markCells = DESKTOP_MARK_CELLS,
    gapY = 0,
    tree = null,
    hasSide = true,
    isBordered = true,
    children,
    below = null,
  }: {
    key?: string
    mark?: JSX.Element | null
    side?: JSX.Element | null
    /** Whether it keeps the side column, so its text lines up with rows that show an age there. */
    hasSide?: boolean
    /** An absolute Box in the mark column, which the frame stretches to the row's height. */
    tree?: JSX.Element | null
    fill?: string | undefined
    /** False inside a Box that draws the border and fill around several frames, so the app rounds that Box once. */
    isBordered?: boolean
    padY?: number
    /** The padding under its text, where it differs from `padY` above. */
    padBelow?: number
    /** Centers the side and the mark with its text on each other, for a side taller than a line of text, as Undo is. */
    isSideCentered?: boolean
    indent?: number
    isMarkHung?: boolean
    markCells?: number
    /** Space above and below the frame, in the hooks tree's half lines. */
    gapY?: number
    children: JSX.Element | (JSX.Element | null)[]
    /** Drawn under the text, from its left edge across the side column, for a line that needs the row's whole width. */
    below?: JSX.Element | null
  }) => {
    const markWidth = indent + markCells + (isMarkHung ? 0 : 1)
    const markColumn = (
      <Box key="mark" width={markWidth} flexShrink={0} paddingLeft={indent}>
        {tree}
        {mark ? (
          <Box position="absolute" top={0} left={isMarkHung ? indent - 1 : indent}>
            {mark}
          </Box>
        ) : null}
      </Box>
    )
    const textColumn = (
      <Box key="text" flexDirection="column" flexShrink={1} flexGrow={1} minWidth={0}>
        {children}
      </Box>
    )
    const alignItems = isSideCentered ? 'center' : tree ? 'stretch' : 'flex-start'
    const main = isSideCentered ? (
      <Box flexDirection="row" alignItems="flex-start" flexShrink={1} flexGrow={1} minWidth={0}>
        {markColumn}
        {textColumn}
      </Box>
    ) : (
      [markColumn, textColumn]
    )
    const sideColumn = hasSide ? (
      <Box
        minWidth={DESKTOP_SIDE_CELLS}
        flexShrink={0}
        flexDirection="row"
        justifyContent="flex-end"
        alignItems="flex-start"
        paddingLeft={1}
      >
        {side}
      </Box>
    ) : null
    const frame = {
      marginY: gapY,
      ...(isBordered ? { borderStyle: 'single', borderColor: '#0000' } : {}),
      paddingTop: padY,
      paddingBottom: padBelow,
      ...(fill ? { backgroundColor: fill } : {}),
    }
    return below ? (
      <Box key={key} flexDirection="column" {...frame}>
        <Box key="line" flexDirection="row" alignItems={alignItems}>
          {main}
          {sideColumn}
        </Box>
        <Box key="below" flexDirection="column" paddingLeft={markWidth}>
          {below}
        </Box>
      </Box>
    ) : (
      <Box key={key} flexDirection="row" alignItems={alignItems} {...frame}>
        {main}
        {sideColumn}
      </Box>
    )
  }

  /**
   * An open row's title line inside its card, whose border has no padding at the sides or top. The line reaches over
   * the card's 1 pt border at the sides and top, so the title's Client spans the whole card and its fill meets the
   * card's edges, as a closed row's Client does. The mark and the tree's piece from it lie in a frame laid out as the
   * Client's, drawn over its empty mark column. `tree` is a `desktopTreeLine` piece.
   */
  const openTitleLine = ({
    key,
    title,
    mark,
    tree = null,
  }: {
    key: string
    title: JSX.Element
    mark: JSX.Element | null
    tree?: JSX.Element | null
  }) => (
    <Box
      key={key}
      flexDirection="row"
      position="relative"
      marginX={-DESKTOP_FRAME_BORDER_CELLS}
      marginTop={-DESKTOP_FRAME_BORDER_SPACE}
    >
      {mark || tree ? (
        <Box position="absolute" top={0} bottom={0} left={0} right={0} flexDirection="row" alignItems="stretch">
          {desktopFrame({
            key: 'mark',
            mark,
            tree,
            padY: space.rowPad,
            padBelow: 0,
            hasSide: false,
            children: [],
          })}
        </Box>
      ) : null}
      <Box position="relative" width="100%">
        {title}
      </Box>
    </Box>
  )
  /**
   * The rest of an open row's card under its title line. Its own border gives it the frame inset the card's border
   * leaves out, and it reaches over the card's border so that inset starts where a closed row's does.
   */
  const openCardBody = (key: string, children: (JSX.Element | null)[]) => (
    <Box
      key={key}
      flexDirection="column"
      marginX={-DESKTOP_FRAME_BORDER_CELLS}
      marginTop={-2 * DESKTOP_FRAME_BORDER_SPACE}
    >
      <Box flexDirection="column" borderStyle="single" borderColor="#0000" paddingY={0}>
        {children}
      </Box>
    </Box>
  )

  return { desktopFrame, openTitleLine, openCardBody }
}

export type PaneRowFrame = ReturnType<typeof paneRowFrame>

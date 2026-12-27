import { RESPONSE_NAME, responseLeadCells } from '../../core/view/response'
import { responseSvg, svgColorsOf } from './desktop-svg'
import type { PaneBase } from './pane-context'

/** How a press's result draws once it wraps, and the arrow before what the person sent. */
export function paneResultText(
  { Box, Text }: Pick<PaneBase, 'Box' | 'Text'>,
  svgCell: (source: string, alt: string, key?: string, cells?: number) => JSX.Element | null,
) {
  /** The arrow as an icon, or null in the terminal, whose text holds it. */
  const responseArrow = (color: string) => {
    const { source, cells } = responseSvg(svgColorsOf(color))
    return svgCell(source, RESPONSE_NAME, 'response', cells)
  }
  /** A press's result with `age` after it. The words of what the person sent wrap after its arrow. */
  const resultText = (text: string, color: string, age: JSX.Element | null = null) => {
    const lead = responseLeadCells(text)
    const words = (
      <Text color={color} wrap="wrap">
        {text.slice(lead)}
        {age}
      </Text>
    )
    if (lead === 0) return words

    return (
      <Box flexDirection="row" alignItems="flex-start">
        {responseArrow(color) ?? (
          <Box flexShrink={0}>
            <Text color={color}>{text.slice(0, lead)}</Text>
          </Box>
        )}
        <Box flexShrink={1}>{words}</Box>
      </Box>
    )
  }

  return { responseArrow, resultText }
}

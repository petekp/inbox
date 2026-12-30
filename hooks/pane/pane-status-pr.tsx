import type { PaneStatusCtx, StatusTarget } from './pane-context'
import { desktopTextPt } from './desktop-metrics'
import { linksRegionWidth } from './links-client'
import type { LinksProps } from './links-client'
import type { KeyAction } from './pane-keys'
import { followUpPresses } from './pane-keys'
import { linksClient } from './pane-row-clients'
import { roundedFill } from './client-copy'
import { DESKTOP_CELL_PT, DESKTOP_LINK_GAP_CELLS, DESKTOP_LINK_SLACK_CELLS, DESKTOP_PILL_PAD_CELLS } from './pane-sizes'
import { stackedIn } from './pane-status-tops'
import type { Drawn } from './pane-status-tops'
import type { StatusRowLine } from './pane-status-row'
import { levelSpan } from './terminal-text'
import type { TerminalSpan } from './terminal-text'
import { cellWidth } from '../../core/domain/text'
import { ITEM_GAP_PT } from '../../core/view/layout'
import { OPENED_MARK, OPENS_MARK } from '../../core/view/marks'
import type { PrLine } from '../../core/view/pr-line'
import { prLineKeys } from '../../core/view/pr-line-parts'
import type { PrPart } from '../../core/view/pr-line-parts'
import type { NameLevel } from '../../core/view/status-page-parts'
import type { OtherPrs } from '../../core/view/steps-other'

const numberText = ({ number, open, opening }: PrLine) =>
  open === null ? number : `${number} ${opening === 'opened' ? OPENED_MARK : OPENS_MARK}`

/** The PRs of the Status page's rows, in the terminal and desktop looks. */
export function paneStatusPr(
  ctx: PaneStatusCtx,
  {
    statusRowLine,
    keysRow,
    statusKeys,
  }: {
    statusRowLine: StatusRowLine
    keysRow: (id: string, keys: KeyAction[], width: number) => Drawn[]
    statusKeys: (t: StatusTarget) => KeyAction[]
  },
) {
  const { look, Box, Button, Text, pal, statusKeyRow, statusTextIn, statusTextWidth } = ctx
  const cell = look === 'desktop' ? DESKTOP_CELL_PT : 1
  const widthOf = look === 'desktop' ? desktopTextPt : cellWidth
  /** The least space between a line's text and the number at its right end, and between two numbers. */
  const numberGapCells = look === 'desktop' ? ITEM_GAP_PT / DESKTOP_CELL_PT : 2
  const isPrSelected = (pr: PrLine) => look === 'terminal' && statusKeyRow?.id === pr.id
  /** A row whose PR has the keys is the row the keys work on. */
  const hasSelectedPr = (prs: readonly PrLine[] = []) => prs.some(isPrSelected)
  /** The number as a desktop `Client`, since a native Button draws a frame and is taller than the line. */
  const desktopNumber = (pr: PrLine, label: string, key: KeyAction): JSX.Element | null => {
    if (!ctx.hasClient) return null
    followUpPresses.set(key.key, key.onPress)
    const width = desktopTextPt(label) / DESKTOP_CELL_PT
    const props: LinksProps = {
      links: [{ key: key.key, label, width, ...(key.isOut ? { isOut: true } : {}) }],
      gap: DESKTOP_LINK_GAP_CELLS,
      pad: DESKTOP_PILL_PAD_CELLS,
      fill: roundedFill(DESKTOP_PILL_PAD_CELLS),
      slack: DESKTOP_LINK_SLACK_CELLS,
      fallbackColumns: width,
      isGuarded: false,
      isAtEnd: true,
      colors: { rest: pal.muted, hover: null, pressed: pal.pressed ?? null },
    }
    const regionWidth = linksRegionWidth(props)
    // The region is wider than the number it holds at its right end. The margins take that room back.
    const spare = regionWidth - width - 2 * props.pad

    return (
      <Box width={regionWidth} marginLeft={-props.pad - spare} marginRight={-props.pad}>
        {linksClient(ctx.elements, `links-number-${pr.id}`, props)}
      </Box>
    )
  }
  const numberEl = (pr: PrLine): JSX.Element => {
    const label = numberText(pr)
    const muted = <Text color={pal.muted}>{label}</Text>
    const key = statusKeys({ id: pr.id, keys: prLineKeys(pr) }).find(k => k.key.startsWith('pr-open-'))
    if (!key) return muted
    if (look === 'desktop')
      return desktopNumber(pr, label, key) ?? <Button plain key={key.key} label={label} onPress={key.onPress} />
    const hover = { color: pal.muted, inverse: true }

    return (
      <Button
        plain
        key={key.key}
        label={label}
        {...(key.isOut ? { dimColor: true } : {})}
        hover={hover}
        onPress={key.onPress}
      >
        <Text {...(isPrSelected(pr) ? {} : { color: pal.muted })} hover={hover}>
          {label}
        </Text>
      </Button>
    )
  }
  /** What `text` draws in the width left beside `number`, with the number at the right end of its first line. */
  const numbered = (key: string, number: PrLine | null, width: number, text: (width: number) => Drawn): Drawn => {
    if (number === null) return text(width)
    const drawn = text(width - widthOf(numberText(number)) - numberGapCells * cell)

    return {
      ...drawn,
      el: (
        <Box key={key} flexDirection="row" alignItems="flex-start">
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            {drawn.el}
          </Box>
          <Box flexShrink={0} marginLeft={numberGapCells}>
            {numberEl(number)}
          </Box>
        </Box>
      ),
    }
  }
  /** The gray lines under a name, each with its PR's button on the line below. */
  const prPartLines = (key: string, parts: PrPart[], depth: number, level: NameLevel = 'muted'): Drawn[] =>
    parts.flatMap(({ id, text, tone, number, button }) => {
      const width = statusTextWidth(depth)
      const span: TerminalSpan = tone === 'error' ? { text: text ?? '', isError: true } : levelSpan(text ?? '', level)
      const line = numbered(`${key}-${id}-line`, number, width, w => statusTextIn(`${key}-${id}`, [span], w))

      return [
        ...(text === null && number === null ? [] : [line]),
        ...(button === null ? [] : keysRow(button.prId, statusKeys({ id: button.prId, keys: [button.key] }), width)),
      ]
    })
  /** The open PRs that no step or work on the page has, their numbers at the right edge. */
  const otherPrsLine = ({ text, prs }: OtherPrs, pad: { padY: number; padBelow: number }): Drawn => {
    const width = statusTextWidth(0)
    const numbersWidth = prs.reduce((sum, pr) => sum + widthOf(numberText(pr)) + numberGapCells * cell, 0)
    const isBeside = widthOf(text) + numbersWidth <= width
    const label = statusTextIn('other-prs-text', [levelSpan(text, 'muted')], isBeside ? width - numbersWidth : width)
    const numbers = (
      <Box flexDirection="row" flexWrap="wrap" justifyContent="flex-end" flexShrink={0} columnGap={numberGapCells}>
        {prs.map(pr => (
          <Box key={`number-${pr.id}`} flexShrink={0}>
            {numberEl(pr)}
          </Box>
        ))}
      </Box>
    )
    const lines = Math.max(1, Math.ceil(numbersWidth / width))
    const content = isBeside
      ? {
          ...label,
          el: (
            <Box key="other-prs" flexDirection="row" alignItems="flex-start">
              <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
                {label.el}
              </Box>
              {numbers}
            </Box>
          ),
        }
      : stackedIn(
          <Box key="other-prs" flexDirection="column">
            {label.el}
            {numbers}
          </Box>,
          [label, { el: numbers, lines: { least: 1, most: lines + 1 } }],
        )

    return statusRowLine({
      key: 'status-other-prs',
      mark: null,
      content: [content],
      isSelected: hasSelectedPr(prs),
      ...pad,
    })
  }

  return { numbered, prPartLines, otherPrsLine, hasSelectedPr }
}

export type PaneStatusPr = ReturnType<typeof paneStatusPr>

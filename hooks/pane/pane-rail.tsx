import { HELP_COPY } from '../../core/view/help'
import { cellWidth } from '../../core/domain/text'
import type { ShownTab } from '../../core/view/tabs'
import type { PaneBase } from './pane-context'
import { RAIL_GUTTER, TAB_PAD } from './pane-sizes'
import { countHover, nameHover, selectedCountColor } from './palettes'

/** The inline terminal pane's tabs, in a column at the left. */
export function paneRail({
  e,
  tabList,
  badgeOf,
  pal,
  Box,
  Text,
  Button,
  tabText,
  tabTone,
  raise,
  railWidth,
  isHelpShown,
  isTabSelected,
  showTab,
  toggleHelp,
}: Pick<
  PaneBase,
  | 'e'
  | 'tabList'
  | 'badgeOf'
  | 'pal'
  | 'Box'
  | 'Text'
  | 'Button'
  | 'tabText'
  | 'tabTone'
  | 'raise'
  | 'railWidth'
  | 'isHelpShown'
> & {
  isTabSelected: (id: ShownTab) => boolean
  showTab: (id: ShownTab) => unknown
  toggleHelp: () => void
}) {
  const helpFill = ' '.repeat(railWidth - cellWidth(HELP_COPY.icon) - TAB_PAD.length)

  // The pane scrolls its whole tree, so the rail moves down by the window's offset to stay in view.
  return (
    <Box
      flexDirection="column"
      flexShrink={0}
      paddingLeft={1}
      marginRight={RAIL_GUTTER}
      position="relative"
      top={e.props.scroll.offset}
    >
      {tabList.map(({ id, label }) => {
        const badge = badgeOf(id)
        const fill = ' '.repeat(railWidth - cellWidth(tabText(id, label)) - TAB_PAD.length)
        if (isTabSelected(id))
          return (
            <Text key={`rail-${id}`} backgroundColor={pal.raised}>
              {TAB_PAD}
              <Text bold color={pal.raisedText} backgroundColor={pal.raised}>
                {label}
              </Text>
              {badge !== null ? (
                <Text bold color={selectedCountColor(pal, id, tabTone(id))} backgroundColor={pal.raised}>
                  {' '}
                  {badge}
                </Text>
              ) : null}
              {fill}
            </Text>
          )
        const show = () => void showTab(id)

        return (
          <Box key={`rail-${id}`} flexDirection="row">
            <Button plain key={`tab-${id}-before`} label={TAB_PAD} hover={raise} onPress={show} />
            <Button plain key={`tab-${id}`} label={label} hover={raise} onPress={show}>
              <Text color={pal.muted} hover={nameHover(pal)}>
                {label}
              </Text>
            </Button>
            {badge !== null ? (
              <Button plain key={`tab-${id}-count`} hover={raise} onPress={show}>
                <Text color={tabTone(id)} hover={countHover(pal, id)}>
                  {' '}
                  {badge}
                </Text>
              </Button>
            ) : null}
            <Button plain key={`tab-${id}-after`} label={fill} hover={raise} onPress={show} />
          </Box>
        )
      })}
      <Box key="rail-help" flexDirection="row" marginTop={1}>
        {[
          ['tab-help-before', TAB_PAD],
          ['tab-help', HELP_COPY.icon],
          ['tab-help-after', helpFill],
        ].map(([key, label]) => (
          <Button plain key={key} label={label} {...(isHelpShown ? {} : { hover: raise })} onPress={toggleHelp}>
            {isHelpShown ? (
              <Text bold={key === 'tab-help'} color={pal.raisedText} backgroundColor={pal.raised}>
                {label}
              </Text>
            ) : key === 'tab-help' ? (
              <Text color={pal.muted} hover={nameHover(pal)}>
                {label}
              </Text>
            ) : null}
          </Button>
        ))}
      </Box>
    </Box>
  )
}

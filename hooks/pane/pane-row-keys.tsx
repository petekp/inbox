import { actionLines, answersFitLine } from '../../core/view/action-plan'
import { opensLabel } from '../../core/view/marks'
import { desktopButtonPt, desktopTextPt } from './desktop-metrics'
import { linksRegionWidth, type LinksProps } from './links-client'
import { linksClient } from './pane-row-clients'
import type { PaneBase, PaneClient, PaneHandlers, Row } from './pane-context'
import { followUpPresses, type KeyAction, type RowKeyActions } from './pane-keys'
import { maySendBeHeld } from '../mod/mod-consent'
import {
  DESKTOP_CELL_PT,
  DESKTOP_BUTTON_PAD_CELLS,
  DESKTOP_LINK_GAP_CELLS,
  DESKTOP_PILL_PAD_CELLS,
  DESKTOP_LINK_SLACK_CELLS,
  DESKTOP_MARK_CELLS,
  DESKTOP_SIDE_CELLS,
  FRAME_INSET_PT,
} from './pane-sizes'
import { actionLabel, fieldExit, ROW_COPY } from '../../core/view/rows'
import { FIELD_EMPHASIS, inFieldOrder } from '../../core/view/field-buttons'
import { wrapped } from './terminal-text'
import { cellWidth, cutLine } from '../../core/domain/text'
import { roundedFill } from './client-copy'
import { BUTTON_LABEL } from '../../core/view/tones'
import { desktopWaitingButton } from './waiting-button'

const NO_BRANCHES = { options: [], results: [], answerRow: null, connector: null }

export const HOTKEY_SEPARATOR = ': '

/** Cells a terminal button's label starts in from the button's edge, after its hotkey and the separator. */
export const terminalLabelCells = (k: Pick<KeyAction, 'hotkey'>) =>
  k.hotkey ? k.hotkey.length + HOTKEY_SEPARATOR.length : 0

/** A terminal button's label wrapped to fit `width` cells with its hotkey, each line after the first starting under the first. */
const terminalLabelLines = (label: string, k: Pick<KeyAction, 'hotkey'>, width: number) =>
  cellWidth(label) + terminalLabelCells(k) <= width ? [label] : wrapped(label, width - terminalLabelCells(k))

export function paneRowKeys(
  {
    hasClient,
    elements,
    listColumns,
    isRowGuarded,
    look,
    Button,
    Box,
    pal,
    Text,
    space,
    Input,
    typing,
    lastActions,
  }: PaneClient &
    Pick<
      PaneBase,
      | 'listColumns'
      | 'isRowGuarded'
      | 'look'
      | 'Button'
      | 'Box'
      | 'pal'
      | 'Text'
      | 'space'
      | 'Input'
      | 'typing'
      | 'lastActions'
    >,
  {
    unlessGuarded,
    sendDraft,
    discardReply,
    closeField,
  }: Pick<PaneHandlers, 'unlessGuarded' | 'sendDraft' | 'discardReply' | 'closeField'>,
) {
  const shownLabel = (a: Pick<KeyAction, 'label' | 'variant' | 'isOut'>) =>
    actionLabel({ label: a.label, isPrimary: a.variant === 'primary', isOut: a.isOut })
  const desktopTextColumns = (markCells: number) => listColumns - markCells - DESKTOP_SIDE_CELLS
  const desktopColumnPt = (markCells: number) => desktopTextColumns(markCells) * DESKTOP_CELL_PT - 2 * FRAME_INSET_PT
  const desktopRowTextPt = desktopColumnPt(DESKTOP_MARK_CELLS)
  /** The width a button's line has: `widthPt`, or the title's text column when none is given. */
  const desktopLinePt = (widthPt: number) => (Number.isFinite(widthPt) ? widthPt : desktopRowTextPt)
  const desktopLabel = (a: Pick<KeyAction, 'label' | 'variant' | 'icon' | 'isOut'>) =>
    a.icon ? `${a.icon} ${shownLabel(a)}` : shownLabel(a)
  /**
   * A native Button grows to its whole label and widens its row with it, so a label wider than its line is cut here.
   */
  const fittedDesktopLabel = (a: Pick<KeyAction, 'label' | 'variant' | 'icon' | 'isOut'>, widthPt: number) => {
    const icon = a.icon ? `${a.icon} ` : ''
    const room = desktopLinePt(widthPt)
    const fits = (label: string) => desktopButtonPt(icon + label, a.variant === 'primary') <= room
    const label = actionLabel({ label: a.label, isPrimary: a.variant === 'primary', isOut: a.isOut }, fits)

    return icon + cutLine(label, fits)
  }
  /** A terminal button's label, with the mark of a step that opens something after it. */
  const terminalText = (a: Pick<KeyAction, 'label' | 'variant' | 'isOut' | 'opens'>) =>
    a.opens ? opensLabel(shownLabel(a)) : shownLabel(a)
  /** `terminalText`, wrapped to `width` cells when it is given and the label is wider. */
  const terminalLabel = (a: Pick<KeyAction, 'label' | 'variant' | 'hotkey' | 'isOut' | 'opens'>, width = Infinity) =>
    terminalLabelLines(terminalText(a), a, width).join(`\n${' '.repeat(terminalLabelCells(a))}`)
  /** A row's button, its label wrapped or cut to `width`, points on desktop and cells in the terminal. */
  const keyedButton =
    (rowId: string, isFollowUp = false, width = Infinity, isPrimaryBold = false) =>
    ({ hotkey, kind: _kind, emphasis, icon, isOut = false, note: _note, opens = false, ...action }: KeyAction) => {
      const { label: _label, ...unlabeled } = action
      const isGuarded = isRowGuarded(rowId)
      const label = terminalLabel({ ...action, isOut, opens, ...(hotkey ? { hotkey } : {}) }, width)

      const desktopText = fittedDesktopLabel({ ...action, isOut, ...(icon ? { icon } : {}) }, width)
      const onPress: KeyAction['onPress'] = press => unlessGuarded(rowId, press, action.onPress)
      if (look === 'desktop' && isOut && !isFollowUp)
        return desktopWaitingButton(
          { Box, Button },
          { key: action.key, label: desktopText, isPrimary: emphasis === 'primary', onPress },
        )

      return look === 'desktop' ? (
        <Button
          {...action}
          {...(isFollowUp ? { plain: true } : emphasis === 'primary' ? { variant: 'primary' as const } : {})}
          label={desktopText}
          {...(isGuarded || isFollowUp ? { dimColor: true } : {})}
          onPress={onPress}
        />
      ) : (
        <Box key={`keyed-${action.key}`} flexDirection="row">
          <Button
            plain
            {...unlabeled}
            {...(isGuarded ? { dimColor: true } : {})}
            hover={{ color: pal.muted, inverse: true }}
            onPress={onPress}
          >
            {hotkey ? (
              <Text
                color={isOut ? pal.muted : pal.key}
                dimColor={isGuarded}
                hover={{ color: pal.muted, inverse: true }}
              >
                {hotkey}
              </Text>
            ) : null}
            {isOut ? (
              <Text color={pal.muted}>{hotkey ? `${HOTKEY_SEPARATOR}${label}` : label}</Text>
            ) : hotkey ? (
              `${HOTKEY_SEPARATOR}${label}`
            ) : isPrimaryBold && emphasis === 'primary' ? (
              <Text bold>{label}</Text>
            ) : (
              label
            )}
          </Button>
        </Box>
      )
    }
  // Emptied here, after the drawing's reads, so a click that lands while they run still finds the last presses.
  if (hasClient) followUpPresses.clear()
  const followUpLinks = (rowId: string, more: KeyAction[], widthPt: number, line: number) => {
    if (!hasClient || maySendBeHeld(lastActions, rowId)) return null
    for (const a of more) followUpPresses.set(a.key, press => unlessGuarded(rowId, press, a.onPress))
    const props: LinksProps = {
      links: more.map(a => {
        const label = desktopLabel(a)
        return {
          key: a.key,
          label,
          width: desktopTextPt(label) / DESKTOP_CELL_PT,
          ...(a.isOut ? { isOut: true } : {}),
        }
      }),
      gap: DESKTOP_LINK_GAP_CELLS,
      pad: DESKTOP_PILL_PAD_CELLS,
      fill: roundedFill(DESKTOP_PILL_PAD_CELLS),
      slack: DESKTOP_LINK_SLACK_CELLS,
      fallbackColumns: desktopLinePt(widthPt) / DESKTOP_CELL_PT,
      isGuarded: isRowGuarded(rowId),
      colors: { rest: pal[BUTTON_LABEL.quietLevel], hover: null, pressed: pal.pressed ?? null },
    }

    // A Client takes no flexShrink or minWidth, so this Box gives it the room left on its line. In the Claude app,
    // the wrapping row moves a Box this wide to the next line whole when the room left is narrower, and then shrinks
    // it to the line.
    return (
      <Box flexGrow={1} flexShrink={1} minWidth={0} width={linksRegionWidth(props)} marginLeft={-props.pad}>
        {linksClient(elements, line === 0 ? `links-${rowId}` : `links-${rowId}-${line}`, props)}
      </Box>
    )
  }
  /** A row's buttons and follow-ups. `line` counts the lines `buttonLines` splits them into, each drawn on its own. */
  const keyRow = (rowId: string, keys: KeyAction[], more: KeyAction[] = [], width = Infinity, line = 0) => {
    // A click on a Client gives that Client the keys, so a field opened from one never gets the typing.
    const reply = hasClient && look === 'desktop' && more[0]?.key.startsWith('typekey-') ? more[0] : null
    const links = reply ? more.slice(1) : more

    return (
      <Box
        flexDirection="row"
        flexWrap="wrap"
        alignItems="center"
        columnGap={space.buttonGap}
        rowGap={look === 'desktop' ? 1 : 0}
      >
        {keys.map(keyedButton(rowId, false, width))}
        {look === 'terminal' && keys.length > 0 && more.length > 0 ? <Text color={pal.muted}>·</Text> : null}
        {reply || links.length > 0 ? (
          <Box
            flexDirection="row"
            flexWrap="wrap"
            alignItems="center"
            minWidth={0}
            columnGap={look === 'desktop' && hasClient ? DESKTOP_LINK_GAP_CELLS : space.buttonGap}
          >
            {reply ? (
              <Box marginLeft={-DESKTOP_BUTTON_PAD_CELLS} marginRight={-DESKTOP_BUTTON_PAD_CELLS}>
                {keyedButton(rowId, true, width)(reply)}
              </Box>
            ) : null}
            {links.length > 0
              ? (followUpLinks(rowId, links, width, line) ?? links.map(keyedButton(rowId, true, width)))
              : null}
          </Box>
        ) : null}
      </Box>
    )
  }
  /** An open field's buttons on one line. On the terminal the primary one is bold, as desktop draws it filled. */
  const fieldKeyRow = (rowId: string, keys: KeyAction[]) => (
    <Box flexDirection="row" columnGap={space.buttonGap}>
      {keys.map(keyedButton(rowId, false, Infinity, true))}
    </Box>
  )
  const keyBindings = (keys: KeyAction[], suffix = '') =>
    keys.flatMap(
      ({
        key,
        hotkey,
        kind: _kind,
        emphasis: _emphasis,
        icon: _icon,
        isOut: _isOut,
        note: _note,
        opens: _opens,
        ...k
      }) => (hotkey ? [<Button key={`${key}${suffix}`} plain hotkey={hotkey} {...k} label={shownLabel(k)} />] : []),
    )
  const terminalKeyCells = (k: KeyAction) => terminalLabelCells(k) + cellWidth(terminalText(k))
  /** A button wider than `width` wraps its label to fill the line. */
  const terminalActionLines = (keys: KeyAction[], more: KeyAction[], width: number) =>
    actionLines(
      keys.map(k => Math.min(width, terminalKeyCells(k))),
      more.map(k => Math.min(width, terminalKeyCells(k))),
      {
        width,
        gap: space.buttonGap,
        // keyRow's `·` and the gap after it.
        separator: 1 + space.buttonGap,
      },
    )
  /** The lines a row's buttons take, each line as tall as its button whose label wraps to the most lines. */
  const keyLines = (keys: KeyAction[], more: KeyAction[], width: number) => {
    const buttons = [...keys, ...more]

    return terminalActionLines(keys, more, width).lines.reduce(
      (sum, line) =>
        sum + Math.max(...line.map(at => terminalLabelLines(terminalText(buttons[at]!), buttons[at]!, width).length)),
      0,
    )
  }
  /**
   * The desktop lines a row's buttons take in `widthPt`. A follow-up's width stands for what its line gives it, so a line
   * never wraps again as it draws: the gap between follow-ups in place of the one between buttons, and the slack.
   */
  const desktopActionLines = (keys: KeyAction[], more: KeyAction[], widthPt: number) => {
    const gap = space.buttonGap * DESKTOP_CELL_PT
    const buttonPad = hasClient ? 0 : 2 * DESKTOP_BUTTON_PAD_CELLS
    const besideLabel = (DESKTOP_LINK_GAP_CELLS + DESKTOP_LINK_SLACK_CELLS + buttonPad) * DESKTOP_CELL_PT - gap

    return actionLines(
      keys.map(k => Math.min(widthPt, desktopButtonPt(desktopLabel(k), k.variant === 'primary'))),
      more.map(k => desktopTextPt(desktopLabel(k)) + besideLabel),
      { width: widthPt - DESKTOP_CELL_PT, gap, separator: 0 },
    )
  }
  /** A row's buttons and follow-ups split into the lines that fit `width`, points on desktop and cells in the terminal. */
  const buttonLines = (keys: KeyAction[], more: KeyAction[], width: number) => {
    const { lines } = (look === 'desktop' ? desktopActionLines : terminalActionLines)(keys, more, width)

    return lines.map(line => ({
      keys: line.flatMap(at => keys[at] ?? []),
      more: line.flatMap(at => more[at - keys.length] ?? []),
    }))
  }
  /** A task's steps and results split into the lines that fit `width`. */
  const resultLines = (results: KeyAction[], width: number) => buttonLines(results, [], width).map(line => line.keys)
  // Desktop's links Box wraps as a whole by its own width, so only the terminal draws a second row.
  const actionRows = (rowId: string, keys: KeyAction[], more: KeyAction[], width: number) =>
    look === 'terminal' && terminalActionLines(keys, more, width).isFollowUpLineNew ? (
      <Box flexDirection="column">
        {keyRow(rowId, keys, [], width)}
        {keyRow(rowId, [], more, width)}
      </Box>
    ) : (
      keyRow(rowId, keys, more, width)
    )
  const pressable = (keys: KeyAction[]) => keys.filter(k => Input || !k.key.startsWith('typekey-'))
  /** Whether a question's answers fit side by side on one line of `width`, points on desktop and cells in the terminal. */
  const answersFit = (answers: KeyAction[], width: number) =>
    look === 'desktop'
      ? answersFitLine(
          answers.map(a => desktopButtonPt(shownLabel(a), a.variant === 'primary')),
          space.buttonGap * DESKTOP_CELL_PT,
          width,
        )
      : answersFitLine(answers.map(terminalKeyCells), space.buttonGap, width)
  const withoutHotkey = ({ hotkey: _hotkey, ...a }: KeyAction): KeyAction => a
  const rowActions = (row: Row): RowKeyActions => {
    const { options, results, answerRow, connector } = row.branches?.() ?? NO_BRANCHES
    // The open field takes the keys, so what it leaves drawn on the connector takes clicks only.
    if (Input && row.typeHint && typing === row.id)
      return {
        options: options.map(withoutHotkey),
        results: results.map(withoutHotkey),
        keys: [],
        more: [],
        answerRow,
        connector,
      }

    return {
      options,
      results,
      answerRow,
      connector,
      keys: pressable(row.keys()),
      more: pressable(row.moreKeys?.() ?? []),
    }
  }
  const fieldActions = (row: Row): KeyAction[] =>
    inFieldOrder<KeyAction>({
      submit: {
        key: `send-${row.id}`,
        label: ROW_COPY.send,
        kind: 'handoff',
        emphasis: FIELD_EMPHASIS.submit,
        onPress: press => sendDraft(row.id, press.surface),
      },
      leave:
        row.view && fieldExit(row.view) === 'discard'
          ? {
              key: `discard-${row.id}`,
              label: ROW_COPY.discard,
              kind: 'view',
              emphasis: FIELD_EMPHASIS.leave,
              onPress: () => void discardReply(row.id),
            }
          : {
              key: `cancel-${row.id}`,
              label: ROW_COPY.cancel,
              kind: 'view',
              emphasis: FIELD_EMPHASIS.leave,
              onPress: () => void closeField(row.id),
            },
    })

  return {
    desktopColumnPt,
    desktopRowTextPt,
    desktopLabel,
    keyRow,
    keyBindings,
    keyLines,
    terminalKeyCells,
    actionRows,
    buttonLines,
    resultLines,
    rowActions,
    fieldActions,
    fieldKeyRow,
    keyedButton,
    answersFit,
  }
}

export type PaneRowKeys = ReturnType<typeof paneRowKeys>

import { entryId, rowsIn } from '../../core/view/action-plan'
import { asksStop, bannerOf, isResumable, READING_TEXT, resumeOf, stopBanner } from '../../core/view/banners'
import { DESKTOP_CHARS_PER_CELL } from './desktop-metrics'
import { EMPTY_STATE_MAX_WIDTH_PT } from '../../core/view/layout'
import { emptyTab, type EmptyTab } from '../../core/view/empty-tab'
import { shownGroups } from '../../core/view/shown-groups'
import { RUNNING_MARK } from '../../core/view/help'
import { RUNNING_SVG_CELLS } from './desktop-svg'
import { READ_FAILED_TEXT } from '../mod/mod-sessions'
import { resumeNoteHere, sessionState } from '../mod/mod-state'
import type { PaneBase, PaneHandlers, Row } from './pane-context'
import type { PaneFrame } from './pane-frame'
import { NO_APP_MARGIN, type PaneNestedRows, withNested } from './pane-nested-rows'
import { partSpace } from './pane-part-space'
import { childPos, type PaneRowLines } from './pane-row-lines'
import type { PaneRowParts } from './pane-row-parts'
import type { PaneRows } from './pane-rows'
import { DESKTOP_CELL_PT, ROW_COLUMNS } from './pane-sizes'
import {
  DOT,
  isHandedOffDone,
  replyHint,
  resumeLabel,
  ROW_COPY,
  rowTitle,
  treeRowMark,
  type RowView,
  waitingCount,
} from '../../core/view/rows'
import { type TerminalSpan, terminalTextLines } from './terminal-text'
import { ago } from '../../core/domain/text'
import { resultGlyph } from '../../core/view/timing'

export function paneAskRows(
  {
    now,
    look,
    isInline,
    Text,
    pal,
    optionsShown,
    Box,
    terminalText,
    inlineText,
  }: Pick<
    PaneBase,
    'now' | 'look' | 'isInline' | 'Text' | 'pal' | 'optionsShown' | 'Box' | 'terminalText' | 'inlineText'
  >,
  { rowKeyActions }: Pick<PaneHandlers, 'rowKeyActions'>,
) {
  /** The terminal's mark column. Desktop draws its own from the row's view. */
  const handleOf = (r: RowView): Pick<Row, 'handle' | 'handleTone' | 'isMarkDone'> => {
    if (look !== 'terminal') return { handle: '' }
    const mark = treeRowMark(r)

    return {
      handle: resultGlyph(mark, now),
      ...(mark.tone ? { handleTone: mark.tone } : {}),
      isMarkDone: isHandedOffDone(r),
    }
  }
  const itemRow = (r: RowView): Row => {
    const asked = r.at === null ? undefined : `${DOT}${ago(now - r.at)}`
    const isHandedOff = r.state.is === 'handedOff'

    return {
      id: r.id,
      view: r,
      ...handleOf(r),
      ...(isHandedOff ? { fold: {} } : {}),
      title: rowTitle(r, look),
      titleAfter: asked,
      ...(r.at === null ? {} : { at: r.at }),
      body: null,
      branches: () => rowKeyActions(r, optionsShown.includes(r.id)),
      keys: () => rowKeyActions(r, optionsShown.includes(r.id)).keys,
      moreKeys: () => rowKeyActions(r, optionsShown.includes(r.id)).more,
      ...(r.type === 'pr' ? {} : { typeHint: replyHint(r, 'Claude') }),
    }
  }
  const findingBody = (detail: string, path: string | null, fitted?: TerminalSpan[][]) => (
    <Box flexDirection="column" rowGap={partSpace(look, isInline)('detail', 'file')}>
      <Box key="detail">
        <Text color={pal.supporting} wrap="wrap">
          {fitted ? terminalText(fitted) : inlineText(detail)}
        </Text>
      </Box>
      {path ? (
        <Box key="file">
          <Text wrap="wrap">
            <Text color={pal.muted}>{ROW_COPY.relevantFile}</Text>
            <Text color="permission">{path}</Text>
          </Text>
        </Box>
      ) : null}
    </Box>
  )
  const findingRow = (r: RowView): Row => ({
    id: r.id,
    view: r,
    at: r.at ?? undefined,
    ...handleOf(r),
    ...(r.state.is === 'handedOff' ? { fold: {} } : {}),
    title: r.title,
    titleAfter: `${DOT}${ago(now - (r.at ?? now))}`,
    line: { text: r.title },
    body: findingBody(r.detail ?? '', r.fileName),
    bodyEnd: r.fileName ? 'file' : 'detail',
    clippedBody: (lines, width) =>
      lines < 1
        ? null
        : findingBody(
            r.detail ?? '',
            lines > 1 ? r.fileName : null,
            terminalTextLines(r.detail ?? '', width, Math.max(1, lines - (r.fileName && lines > 1 ? 1 : 0))),
          ),
    typeHint: replyHint(r, 'Claude'),
    keys: () => rowKeyActions(r, true).keys,
    moreKeys: () => rowKeyActions(r, true).more,
  })

  return { itemRow, findingRow }
}

export function paneAskTabs(
  {
    listColumns,
    look,
    isInline,
    Box,
    Text,
    blankLine,
    pal,
    needsYouGroups,
    view,
    isUnread,
    Button,
    stop,
    glued,
    now,
    findingEntries,
    lists,
    divided,
    listRow,
    settledRow,
    section,
    groupTitle,
    titleGap,
    sections,
    banner,
    runningDot,
    nestedRows,
  }: Pick<
    PaneBase,
    | 'listColumns'
    | 'look'
    | 'isInline'
    | 'Box'
    | 'Text'
    | 'blankLine'
    | 'pal'
    | 'needsYouGroups'
    | 'view'
    | 'isUnread'
    | 'Button'
    | 'stop'
    | 'glued'
    | 'now'
    | 'findingEntries'
    | 'lists'
  > &
    Pick<PaneRowLines, 'divided' | 'runningDot'> &
    Pick<PaneRows, 'listRow'> &
    Pick<PaneRowParts, 'settledRow' | 'section' | 'groupTitle' | 'titleGap' | 'sections'> &
    Pick<PaneFrame, 'banner'> & { nestedRows: PaneNestedRows },
  { readAgain, resume }: Pick<PaneHandlers, 'readAgain' | 'resume'>,
) {
  /** A tab's empty state from `emptyTab`, centred in the docked pane, with `below`, its drawn `under`, under it. */
  const emptyState = ({ title, hint, titleMark }: EmptyTab, below: JSX.Element[] = []) => {
    const text = hint ?? ''
    const wrap = (width: number) => {
      const lines: string[] = []
      for (const word of text.split(' ').filter(Boolean)) {
        const last = lines.at(-1)
        if (last !== undefined && last.length + 1 + word.length <= width) lines[lines.length - 1] = `${last} ${word}`
        else lines.push(word)
      }

      return lines
    }
    const room = listColumns - 4
    const desktopMost = Math.floor((EMPTY_STATE_MAX_WIDTH_PT / DESKTOP_CELL_PT) * DESKTOP_CHARS_PER_CELL)
    const most =
      look === 'desktop' ? Math.min(desktopMost, Math.floor(room * DESKTOP_CHARS_PER_CELL)) : Math.min(46, room)
    const count = wrap(most).length
    let width = Math.ceil(text.length / Math.max(count, 1))
    while (width < most && wrap(width).length > count) width++
    const lines = wrap(width)
    const mostCells = look === 'desktop' ? Math.floor(most / DESKTOP_CHARS_PER_CELL) : most
    const align = isInline ? 'flex-start' : 'center'

    return (
      <Box flexDirection="column" flexGrow={1} justifyContent={align} alignItems={align}>
        <Box flexDirection="column" alignItems={align} paddingLeft={isInline ? 1 : 0}>
          {titleMark ? (
            <Box flexDirection="row" gap={1}>
              {isInline ? null : titleMarkPlace('empty-title-balance')}
              <Text bold>{title}</Text>
              {emptyTitleMark(titleMark.isRunning)}
            </Box>
          ) : (
            <Text bold>{title}</Text>
          )}
          {lines.length > 0 ? (
            <Box flexDirection="column" alignItems={align} marginTop={blankLine}>
              {lines.map(line => (
                <Text color={pal.muted}>{line}</Text>
              ))}
            </Box>
          ) : null}
          {below.length > 0 ? (
            <Box flexDirection="column" alignItems={align} width={mostCells} marginTop={blankLine}>
              {below}
            </Box>
          ) : null}
        </Box>
      </Box>
    )
  }
  /**
   * The room the running mark takes after an empty tab's title. A centred title gets the same room before it, so the
   * title, not the title and its mark, sits at the centre.
   */
  const titleMarkPlace = (key: string) => (
    <Box key={key} width={look === 'desktop' ? RUNNING_SVG_CELLS : 1} height={1} flexShrink={0} />
  )
  /** The running mark after an empty tab's title while the inbox checks the asks, or its place while it does not. */
  const emptyTitleMark = (isRunning: boolean) =>
    isRunning ? runningDot('empty-title', RUNNING_MARK, pal.muted) : titleMarkPlace('empty-title-place')
  const needsYouView = () => {
    const shown = shownGroups(needsYouGroups, g => g.entries.length)
    const groups = shown.flatMap(g => {
      const { entries } = g
      if (isUnread) return []
      const blocks = withNested(entries)
      const open = divided(
        blocks.map(({ entry, nested }, n) => {
          const pos = childPos(n, blocks.length)
          const drawn = 'row' in entry ? listRow(entry.row, pos) : settledRow(entry, pos)

          return nested.length === 0 ? (
            drawn
          ) : (
            <Box key={`with-nested-${entryId(entry)}`} flexDirection="column">
              <Box key="parent" flexDirection="column" {...(look === 'desktop' ? NO_APP_MARGIN : {})}>
                {drawn}
              </Box>
              {nestedRows(nested, pos, entryId(entry))}
            </Box>
          )
        }),
        g.kind,
        ROW_COLUMNS.tree.handleAt,
      )

      return [section([groupTitle(g.title, waitingCount(g.rows.map(r => r.view))), ...titleGap(), ...open])]
    })
    const drawn = needsYouGroups.reduce((sum, g) => sum + g.entries.length, 0)
    const unread = isUnread
      ? [
          section(
            banner(bannerOf('read-failed', READ_FAILED_TEXT), {
              ...(sessionState.isReadingAgain ? { lead: <Text color={pal.muted}>{READING_TEXT}</Text> } : {}),
              action: <Button key="read-again" label="Try again" onPress={() => void readAgain()} />,
            }),
          ),
        ]
      : []
    const shownStop = asksStop(stop)
    const resumed = resumeOf(shownStop, view.lastActions, view.turns.turnsStarted)
    const note = shownStop ? resumeNoteHere(shownStop.at, view.turns.turnsStarted, resumed) : null
    const hasBlocker = shownStop !== null || isUnread
    const empty = emptyTab(view, { tab: 'needsYou', agent: 'Claude', drawn, hasBlocker })
    if (empty) return emptyState(empty)
    const outside = shownStop
      ? [
          section(
            banner(stopBanner(shownStop, 'claude-code'), {
              after: <Text color={pal.muted}>{glued(`${DOT}${ago(now - shownStop.at)}`)}</Text>,
              isBodyBelow: true,
              extra:
                note !== null ? (
                  <Text color={note.tone === 'error' ? pal.tone.error : pal.muted} wrap="wrap">
                    {note.text}
                  </Text>
                ) : null,
              action: isResumable(shownStop) ? (
                <Button key="resume" label={resumeLabel(resumed.isSent)} onPress={() => void resume()} />
              ) : null,
            }),
          ),
        ]
      : []

    return sections([...outside, ...unread, ...groups])
  }
  const findingsView = () => {
    const empty = emptyTab(view, {
      tab: 'findings',
      agent: 'Claude',
      drawn: findingEntries.length,
      hasBlocker: false,
    })
    if (empty) return emptyState(empty)
    const groups = shownGroups(lists.findingGroups, g => g.entries.length).map(g =>
      section([
        groupTitle(g.title, waitingCount(rowsIn(g.entries).map(r => r.view))),
        ...titleGap(),
        ...divided(
          g.entries.map((x, n) =>
            'row' in x ? listRow(x.row, childPos(n, g.entries.length)) : settledRow(x, childPos(n, g.entries.length)),
          ),
          g.kind,
          ROW_COLUMNS.tree.handleAt,
        ),
      ]),
    )

    return sections(groups)
  }

  return { emptyState, needsYouView, findingsView }
}

export type PaneAskTabs = ReturnType<typeof paneAskTabs>

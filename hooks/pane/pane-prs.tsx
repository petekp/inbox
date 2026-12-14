import { prNumberText } from '../../core/domain/forge'
import type { PrView } from '../../types'
import { bannerOf } from '../../core/view/banners'
import { emptyTab, noOpenPrsText } from '../../core/view/empty-tab'
import { closedLineView } from '../../core/view/closed-line'
import { drawnPrIds } from '../../core/view/pr-closed'
import type { PaneAskTabs } from './pane-asks'
import type { PaneBase, Row } from './pane-context'
import type { PaneFrame } from './pane-frame'
import type { PaneRowFrame } from './pane-row-frame'
import type { PaneRowKeys } from './pane-row-keys'
import { childPos, type PaneRowLines } from './pane-row-lines'
import type { PaneRowParts } from './pane-row-parts'
import type { PaneRows } from './pane-rows'
import { OTHER_PRS_TEXT, otherPrsStart } from '../../core/view/pr-order'
import type { PrPress } from '../../core/view/pr-press'
import {
  ghNoticeOf,
  PR_GROUP_TITLES,
  PR_TONES,
  prMarkId,
  prRefreshFailedText,
  prSyncOf,
  shownReadiness,
  PR_REFRESH_ID,
  RANK_AGAIN_ID,
  CLEAR_FINISHED_ID,
  isBlockPressShown,
} from '../../core/view/pr-rows'
import { prBlockActions } from '../../core/view/pr-tab'
import { type DrawnPr, isDismissed } from '../../core/view/pr-views'
import { closedShown, closedTotal, DOT, earlierPresses, settledMark, type SettledState } from '../../core/view/rows'
import { desktopTextPt } from './desktop-metrics'
import { desktopSettledLine, glued, partedLines } from './terminal-text'
import { cellWidth } from '../../core/domain/text'
import { prStoppedWarningOf } from '../../core/view/feedback'
import { partSpace } from './pane-part-space'
import type { PanePrRows } from './pane-pr-rows'

export function panePrBlocks({
  look,
  isInline,
  pal,
  Text,
  Box,
  blankLine,
  isThreadSent,
  isSendHeld,
  lastActions,
  prState,
  presses,
  space,
  Button,
  view,
  prOrderKeys,
  prRefreshKeys,
  prClearKeys,
  prGroups,
  section,
  undoPlace,
  settledContent,
  groupTitle,
  titleGap,
  sections,
  desktopFrame,
  markGlyph,
  divided,
  pressLine,
  feedbackLabel,
  listRow,
  isRowOpen,
  prKeyAction,
  desktopLabel,
  desktopRowTextPt,
  listColumns,
  keyRow,
  emptyState,
  banner,
  closedFold,
  unfolded,
  closedAll,
}: Pick<
  PaneBase,
  | 'unfolded'
  | 'closedAll'
  | 'listColumns'
  | 'look'
  | 'isInline'
  | 'pal'
  | 'Text'
  | 'Box'
  | 'blankLine'
  | 'isThreadSent'
  | 'isSendHeld'
  | 'lastActions'
  | 'prState'
  | 'presses'
  | 'space'
  | 'Button'
  | 'view'
  | 'prOrderKeys'
  | 'prRefreshKeys'
  | 'prClearKeys'
  | 'prGroups'
> &
  Pick<
    PaneRowParts,
    'section' | 'undoPlace' | 'settledContent' | 'groupTitle' | 'titleGap' | 'sections' | 'closedFold'
  > &
  Pick<PaneRowFrame, 'desktopFrame'> &
  Pick<PaneRowLines, 'markGlyph' | 'divided' | 'pressLine' | 'feedbackLabel'> &
  Pick<PaneRows, 'listRow' | 'isRowOpen'> &
  Pick<PanePrRows, 'prKeyAction'> &
  Pick<PaneRowKeys, 'desktopLabel' | 'desktopRowTextPt' | 'keyRow'> &
  Pick<PaneAskTabs, 'emptyState'> &
  Pick<PaneFrame, 'banner'>) {
  const settledPrBlock = (pr: PrView, state: SettledState) => {
    const what = `${prNumberText(pr.ref, pr.number)} ${pr.title}`
    const undo: PrPress | null = state.canUndo ? { action: 'pr-undo', ref: pr.ref } : null
    const key = `settled-pr:${pr.ref}`
    const mark = settledMark(state)
    if (look === 'desktop') {
      const desktopLine = desktopSettledLine(what, state, listColumns)

      return section(
        desktopFrame({
          key,
          mark: markGlyph(mark, key, pal.muted),
          side: undoPlace(prMarkId(pr.ref), undo, state.at, state.offersUndo),
          padY: 0,
          isSideCentered: true,
          children: [
            <Text wrap="wrap">
              {desktopLine.title}
              {desktopLine.after.isUnder ? null : <Text color={pal.muted}>{desktopLine.after.text}</Text>}
            </Text>,
            desktopLine.after.isUnder ? (
              <Text key="label" wrap="wrap" color={pal.muted}>
                {desktopLine.after.text}
              </Text>
            ) : null,
          ],
        }),
      )
    }

    return section(
      <Box key={key} paddingLeft={1}>
        {settledContent(what, state, undo, mark, listColumns - 2)}
      </Box>,
    )
  }
  const prRowGroup = (title: string, group: Row[], key: string) =>
    group.length === 0
      ? []
      : [
          <Box key={`group-${key}`} marginTop={blankLine}>
            {groupTitle(title, group.length, undefined, true)}
          </Box>,
          ...titleGap(),
          ...divided(
            group.map((r, n) => listRow(r, childPos(n, group.length))),
            key,
          ),
        ]
  const prBlock = (b: DrawnPr & { rows: Row[]; checks: Row[]; cancelled: Row[]; threads: Row[] }) => {
    if (b.state.is === 'settled') return settledPrBlock(b.pr, b.state)
    const { pr, checks, cancelled, threads } = b
    const sync = prSyncOf(view.sync, pr.ref)
    const shown = shownReadiness(pr, sync, isThreadSent, 'Claude')
    const statusHead = shown?.head ?? ''
    const tone = shown ? PR_TONES[shown.status] : null
    const isPrLastShown = !isDismissed(lastActions, pr.ref) && isBlockPressShown(pr, lastActions)
    const prLast = isPrLastShown ? pressLine(prMarkId(pr.ref)) : null
    const prActions = prBlockActions(pr, isThreadSent, prState.branchRef, presses, sync).actions.map(a =>
      prKeyAction(a, pr.ref),
    )
    const shownPress = isPrLastShown ? (feedbackLabel(prMarkId(pr.ref))?.text ?? null) : null
    const warning = prStoppedWarningOf(isSendHeld, prActions, shownPress)

    const fits = (text: string) =>
      look === 'desktop' ? desktopTextPt(text) <= desktopRowTextPt : cellWidth(text) <= listColumns - 2
    const statusParts = shown ? [shown.head, ...shown.unlisted] : []
    const isStatusBeside =
      statusParts.length > 0 &&
      fits(`${prNumberText(pr.ref, pr.number)}\u2002${pr.title}\u2002${statusParts.join(DOT)}`)
    const statusLines =
      statusParts.length === 0 ? [] : isStatusBeside ? [statusParts.join(glued(DOT))] : partedLines(statusParts, fits)
    const besideLine = isStatusBeside ? statusLines[0] : undefined
    const statusText = (line: string, n: number) => [
      <Text color={tone ? (pal.tone[tone] ?? pal.mark[tone]) : pal.muted}>
        {n === 0 ? line.slice(0, statusHead.length) : ''}
      </Text>,
      <Text color={pal.muted}>{n === 0 ? line.slice(statusHead.length) : line}</Text>,
    ]
    const titleLine = (
      <Box flexDirection="column">
        <Text wrap="wrap">
          <Text
            color={look === 'desktop' ? pal.mark.prs : pal.tone.prs}
          >{`${prNumberText(pr.ref, pr.number)}\u2002`}</Text>
          <Text bold>{pr.title}</Text>
          {besideLine === undefined ? null : ['\u2002', ...statusText(besideLine, 0)]}
        </Text>
        {isStatusBeside ? null : statusLines.map((line, n) => <Text wrap="wrap">{statusText(line, n)}</Text>)}
      </Box>
    )
    const statusBlock = (
      <Box flexDirection="column">
        {pr.error ? (
          <Box flexDirection="column">
            <Text color={pal.tone.error} wrap="wrap">
              {prRefreshFailedText(pr.error)}
            </Text>
          </Box>
        ) : null}
        {warning ? (
          <Box marginTop={blankLine}>
            <Text color={pal.tone.error} wrap="wrap">
              {warning}
            </Text>
          </Box>
        ) : null}
        <Box
          flexDirection="row"
          flexWrap="wrap"
          columnGap={space.buttonGap}
          rowGap={look === 'desktop' ? 1 : 0}
          marginTop={warning ? partSpace(look, isInline)('status', 'buttons') : blankLine}
        >
          {prActions.map(a =>
            a.emphasis === 'quiet' ? (
              <Button key={a.key} plain dimColor label={a.label} onPress={a.onPress} />
            ) : look === 'desktop' ? (
              <Button
                key={a.key}
                label={desktopLabel(a)}
                {...(a.emphasis === 'primary' ? { variant: 'primary' as const } : {})}
                {...(a.isOut ? { dimColor: true } : {})}
                onPress={a.onPress}
              />
            ) : (
              <Button key={a.key} label={a.label} {...(a.isOut ? { dimColor: true } : {})} onPress={a.onPress} />
            ),
          )}
        </Box>
        {prLast ? <Box marginTop={look === 'desktop' ? 1 : 0}>{prLast}</Box> : null}
      </Box>
    )

    return section([
      ...(look === 'desktop'
        ? [
            desktopFrame({ key: `pr-title-${pr.ref}`, padY: 0, hasSide: false, children: titleLine }),
            desktopFrame({ key: `pr-status-${pr.ref}`, padY: 0, hasSide: false, children: statusBlock }),
          ]
        : [<Box paddingLeft={1}>{titleLine}</Box>, <Box paddingLeft={1}>{statusBlock}</Box>]),
      ...prRowGroup(PR_GROUP_TITLES.threads, threads, `${pr.ref}-threads`),
      ...prRowGroup(PR_GROUP_TITLES.checks, checks, `${pr.ref}-checks`),
      ...prRowGroup(PR_GROUP_TITLES.cancelled, cancelled, `${pr.ref}-cancelled`),
    ])
  }
  const ghNotice = ghNoticeOf(view.prs.gh)
  const prTabLine = (key: string, content: JSX.Element) => [
    section(
      look === 'desktop' ? desktopFrame({ key, padY: 0, children: content }) : <Box paddingLeft={1}>{content}</Box>,
    ),
  ]
  const mutedLine = (text: string) => (
    <Text color={pal.muted} wrap="wrap">
      {text}
    </Text>
  )
  const olderPrs = () => (view.prs.olderText ? prTabLine('older-prs', mutedLine(view.prs.olderText)) : [])
  /** The muted line above the first PR the agent's order does not rank, in that PR's section. */
  const otherPrsLine = () =>
    look === 'desktop' ? (
      desktopFrame({ key: 'other-prs', padY: 0, children: mutedLine(OTHER_PRS_TEXT) })
    ) : (
      <Box key="other-prs" paddingLeft={1} marginBottom={blankLine}>
        {mutedLine(OTHER_PRS_TEXT)}
      </Box>
    )
  const othersStart = otherPrsStart(prGroups)
  const prBlockIn = (g: (typeof prGroups)[number]) =>
    g === othersStart ? (
      <Box flexDirection="column" paddingTop={look === 'desktop' ? blankLine : 0}>
        {otherPrsLine()}
        {prBlock(g)}
      </Box>
    ) : (
      prBlock(g)
    )
  /** The order's title, the agent's reason under it, and the changed line with Rank again and its press status. */
  const prOrderLines = () => {
    const order = view.prs.order
    if (!order) return []
    const changed = order.changed
    const pressed = changed?.showsPress ? pressLine(RANK_AGAIN_ID) : null
    const shownRank = changed?.showsPress ? (feedbackLabel(RANK_AGAIN_ID)?.text ?? null) : null
    const warning = changed ? prStoppedWarningOf(isSendHeld, changed.actions, shownRank) : null
    const lines = (
      <Box flexDirection="column">
        <Text wrap="wrap">{order.title}</Text>
        {order.why ? mutedLine(order.why) : null}
        {changed ? (
          <Box flexDirection="column" marginTop={look === 'desktop' ? 1 : 0}>
            {warning ? (
              <Box marginBottom={partSpace(look, isInline)('status', 'buttons')}>
                <Text color={pal.tone.error} wrap="wrap">
                  {warning}
                </Text>
              </Box>
            ) : null}
            <Box flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={space.buttonGap}>
              {changed.text ? <Text wrap="wrap">{changed.text}</Text> : null}
              {prOrderKeys.length > 0 ? keyRow(RANK_AGAIN_ID, prOrderKeys) : null}
            </Box>
            {pressed}
          </Box>
        ) : null}
      </Box>
    )

    return prTabLine('pr-order', lines)
  }
  const refresh = view.prs.refresh
  const isRefreshInBanner = ghNotice !== null && refresh !== null && refresh.text === null
  const prRefreshButtons = () => (prRefreshKeys.length > 0 ? keyRow(PR_REFRESH_ID, prRefreshKeys) : null)
  const prRefreshStatus = () => {
    return refresh?.showsPress ? pressLine(PR_REFRESH_ID) : null
  }
  /**
   * The line under the notices while a PR could not be read: which ones, Refresh PRs, and its press status. While a
   * notice names the cause, the notice holds Refresh PRs and its status instead.
   */
  const prRefreshLines = () => {
    if (!refresh) return []
    const lines = (
      <Box flexDirection="column">
        <Box flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={space.buttonGap}>
          {refresh.text ? <Text wrap="wrap">{refresh.text}</Text> : null}
          {prRefreshButtons()}
        </Box>
        {prRefreshStatus()}
      </Box>
    )

    return prTabLine('pr-refresh', lines)
  }
  const prClearLines = () =>
    prClearKeys.length === 0 ? [] : prTabLine('pr-clear', keyRow(CLEAR_FINISHED_ID, prClearKeys))
  const closedPrs = view.prs.closed
  const drawnIds = drawnPrIds(prGroups)
  const closedPrTotal = closedTotal(closedPrs, drawnIds)
  /** The PRs tab's Closed fold, after every PR, its label at the PR titles' edge. */
  const closedPrLines = () => {
    const shown = closedShown(closedPrs, drawnIds, earlierPresses(closedAll, 'pr')).map(d => closedLineView(d))
    const fold = closedFold('pr', shown, closedPrTotal, unfolded.includes('pr'), true, 1)
    return fold.length === 0 ? [] : [section(fold)]
  }
  const noOpenPrs = () =>
    prGroups.length === 0 ? prTabLine('no-open-prs', mutedLine(noOpenPrsText(prState.isFetching))) : []
  const emptyPrs = emptyTab(view, {
    tab: 'prs',
    place: 'session',
    drawn: prGroups.length + closedPrTotal,
    isFetchingPrs: prState.isFetching,
  })
  /** The space a PR draws under its last row: on desktop the row's padding, and in the terminal an open row's blank row. */
  const prPadBelow = (g: (typeof prGroups)[number]) => {
    const last = g.state.is === 'settled' ? undefined : [...g.threads, ...g.checks, ...g.cancelled].at(-1)
    if (!last) return 0
    return look === 'desktop' ? space.rowPad : isRowOpen(last.id) ? blankLine : 0
  }
  const prsSections = () => {
    const above = [
      ...(ghNotice
        ? [
            section(
              banner(
                bannerOf(ghNotice.kind, ghNotice.text),
                isRefreshInBanner ? { action: prRefreshButtons(), extra: prRefreshStatus() } : {},
              ),
            ),
          ]
        : []),
      ...(isRefreshInBanner ? [] : prRefreshLines()),
      ...prClearLines(),
      ...prOrderLines(),
      ...noOpenPrs(),
    ]
    const trims = [0, ...above.map(() => 0), ...prGroups.map(prPadBelow)]

    return sections([...above, ...prGroups.map(prBlockIn), ...olderPrs(), ...closedPrLines()], [], trims)
  }
  const prsView = () =>
    emptyPrs ? (
      <Box flexDirection="column" flexGrow={1}>
        {emptyState(emptyPrs, emptyPrs.under?.is === 'pr-refresh' ? prRefreshLines() : [])}
      </Box>
    ) : (
      prsSections()
    )

  return { prsView }
}

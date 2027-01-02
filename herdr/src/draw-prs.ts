import { prNumberText } from '../../core/domain/forge'
import type { PrCheck, PressKind, PrThread, PrView } from '../../types'
import { feedbackOf, feedbackText, feedbackTone, hasAge, markedFeedbackText } from '../../core/view/feedback'
import type { PressState } from '../../core/view/feedback'
import { prStoppedWarningOf, stoppedWarningOf } from '../../core/view/stopped-warning'
import { rowStatus } from './row-status'
import { prPressEffect } from '../../core/view/pr-press'
import type { PrAction, PrPress } from '../../core/view/pr-press'
import type { SessionView } from '../../core/view/session-view'
import { OTHER_PRS_TEXT, otherPrsStart, rankAgainPlan } from '../../core/view/pr-order'
import {
  PR_GROUP_TITLES,
  PR_QUOTE_CHARS,
  PR_REFRESH_ID,
  PR_TONES,
  RANK_AGAIN_ID,
  CLEAR_FINISHED_ID,
  checkRowText,
  ghNoticeOf,
  prSyncOf,
  shownReadiness,
  isBlockPressShown,
  prBlockRows,
  prCheckId,
  prMarkId,
  prRefreshFailedText,
  prThreadId,
  splitFollowUps,
  threadRowText,
  threadSentIn,
} from '../../core/view/pr-rows'
import { shownComments } from '../../core/view/pr-ask-row'
import type { RowView } from '../../core/view/rows'
import type { PrRowMark } from '../../core/view/pr-rows'
import { checkActions, prBlockActions, threadActions } from '../../core/view/pr-tab'
import { isDismissed } from '../../core/view/pr-views'
import type { DrawnPr } from '../../core/view/pr-views'
import { checkKey, commentParts, readableComment, threadWhere } from '../../core/domain/prs'
import { bannerOf } from '../../core/view/banners'
import { emptyTab } from '../../core/view/empty-tab'
import { runPrs, withPrSessions } from './draw-coordinator'
import { listedCount } from './draw-project-list'
import type { PrRefreshView } from '../../core/view/pr-refresh'
import { DOT, ROW_COPY, settledLabel, settledMark, shortAgo } from '../../core/view/rows'
import type { OutsideSession } from '../../core/view/rows'
import { SETTLED_MS } from '../../core/view/timing'
import { clipLabel } from '../../core/domain/text'
import { button, emptyBlock, sessionButtons } from './blocks'
import { controlLines } from './control-lines'
import { agedText } from './press-line'
import type { Block, Button, Does, Mark, RowBlock, Tone } from './blocks'
import type { LineBlock } from './note-block'
import type { LookScreen, LookUi } from './draw'
import { spansOf } from './styled-words'

const LOOK = 'herdr'

/** The place an empty PRs tab names, as the desktop look's. */
const PLACE = 'session'

const PR_TONE: Record<Exclude<(typeof PR_TONES)[keyof typeof PR_TONES], null>, Tone> = {
  needsYou: 'needsYou',
  success: 'success',
  findings: 'findings',
  error: 'error',
}

/** What a PR's blocks are built from besides the PR. An input added here joins `prInputs`. */
type PrScreen = Pick<LookScreen, 'agent' | 'isSendHeld' | 'now'> & {
  view: Pick<SessionView, 'lastActions' | 'turns' | 'sync' | 'collapsed'> & {
    prs: Pick<SessionView['prs'], 'branchRef'>
  }
}

export const outsideOf = (screen: Pick<LookScreen, 'isSendHeld'>): OutsideSession => ({ isSendHeld: screen.isSendHeld })

/** What a PR's press does, which runs its open or refresh first. */
function prDoes(pr: PrView | null, press: PrAction['press'], kind: PressKind | null): Does {
  const effect = prPressEffect(pr, press)

  return { is: 'press', press, effects: effect ? [effect] : [], kind }
}

/** What a PR's press on a row in Asks does. */
export const askPrDoes = (view: SessionView, press: PrPress, kind: PressKind): Does =>
  prDoes(('ref' in press && view.prs.drawn.find(d => d.pr.ref === press.ref)?.pr) || null, press, kind)

function prButton(pr: PrView | null, a: PrAction, id: string): Button {
  const b = button(id, a.label, a.emphasis, prDoes(pr, a.press, a.kind), a.hotkey)

  return { ...b, isOut: a.isOut }
}

/** The press status of a PR row, block or tab line, with its age when it has one. */
function prFeedback(
  screen: PrScreen,
  id: string,
  { last } = { last: screen.view.lastActions[id] },
): RowBlock['feedback'] {
  const { view, now } = screen
  const f = feedbackOf(id, last, undefined, view.turns, now)
  if (!f) return null
  const tone = feedbackTone(f)
  if (!hasAge(f)) return { text: feedbackText(f, LOOK), tone, source: f }
  const aged = { lead: markedFeedbackText(f, false, LOOK), at: f.at }

  return { text: agedText(aged, now), tone, source: f, aged }
}

/** `line` on a row, which has a place for each part of it. */
const placed = (line: RowBlock['feedback']): RowBlock['feedback'] =>
  line?.source?.is === 'local' ? rowStatus(line.source, part => feedbackText(part, LOOK)) : line

const markOf = (m: PrRowMark): Mark => ({
  text: m.text,
  tone: m.tone,
  isRunning: m.isRunning,
})

type PrRow = Omit<RowBlock, 'isSelected' | 'warning'> & { warning: string | null; canPutOff: boolean }

/** `r` as the look draws it, with its body, and its buttons on a line under it, while it is selected and not collapsed. */
function rowOf(r: PrRow, selected: string | null, collapsed: readonly string[]): RowBlock {
  const isSelected = r.isSelectable && r.id === selected
  const isCollapsed = collapsed.includes(r.id)
  const isOpen = isSelected && !isCollapsed
  const { warning, canPutOff, ...row } = r
  const controls = { id: r.id, kind: 'plain' as const, isTyping: false, isShown: () => false, reasons: [], canPutOff }
  const lines = controlLines(r.buttons, controls)

  return {
    ...row,
    isSelected,
    ...(isCollapsed && { isCollapsed }),
    body: isOpen ? [...r.body, ...lines.body] : [],
    buttons: isOpen ? lines.buttons : [],
    ...(isOpen && warning && { warning }),
  }
}

function threadRow(screen: PrScreen, pr: PrView, t: PrThread, presses: PressState, isUnderAsk = false): PrRow {
  const id = prThreadId(pr, t)
  const text = threadRowText(pr, t, screen.view.lastActions, screen.now, isUnderAsk)
  const { rest } = commentParts(t.body)
  const plan = threadActions(pr, t, presses, outsideOf(screen), isUnderAsk)
  const { keys, more } = splitFollowUps(plan.actions)
  const reply = t.reply ? `@${t.reply.author}: ${clipLabel(readableComment(t.reply.body), PR_QUOTE_CHARS)}` : null
  const quote = rest ? clipLabel(rest, PR_QUOTE_CHARS) : ''
  const feedback = prFeedback(screen, id, text)

  return {
    kind: 'row',
    id,
    depth: 0,
    mark: markOf(text.mark),
    title: text.title,
    age: t.at === null ? null : shortAgo(screen.now - t.at),
    feedback: placed(feedback) ?? (text.fold?.note ? { text: text.fold.note, tone: 'muted', source: null } : null),
    settled: null,
    isDim: text.mark.isDone,
    isSelectable: text.fold === null,
    canPutOff: !isUnderAsk && !text.mark.isDone,
    body: [
      ...(quote ? [{ part: 'prText' as const, text: quote, ...spansOf(quote), tone: null }] : []),
      { part: 'prText', text: `${threadWhere(t)}${DOT}@${t.author}`, tone: 'muted' as const },
      ...(reply ? [{ part: 'prText' as const, text: reply, ...spansOf(reply), tone: null }] : []),
    ],
    buttons: [
      ...sessionButtons(id, plan.sessionKey),
      ...[...keys, ...more].map((a, n) => prButton(pr, a, `${id} ${n}`)),
    ],
    field: null,
    warning: stoppedWarningOf(screen.isSendHeld, plan.actions, feedback?.text ?? null),
  }
}

/** The open comments of `row`, the PR's row in Asks, each hung on a connector from it. */
export function commentBlocks(
  screen: LookScreen,
  row: RowView,
  { optionsShown, selected }: Pick<LookUi, 'optionsShown' | 'selected'>,
): RowBlock[] {
  const { lastActions, turns, collapsed, prs } = screen.view
  const presses: PressState = { lastActions, turns, now: screen.now }

  return shownComments(row, prs.drawn, { optionsShown, collapsed }, (pr, t, isLast) => ({
    ...rowOf(threadRow(screen, pr, t, presses, true), selected, collapsed),
    depth: 1,
    tree: [{ depth: 0, is: isLast ? 'last' : 'mid' }],
  }))
}

function checkRow(screen: PrScreen, pr: PrView, c: PrCheck, presses: PressState): PrRow {
  const id = prCheckId(pr, c)
  const plan = checkActions(pr, c, presses, outsideOf(screen))
  const text = checkRowText(pr, c, plan.actions)
  const feedback = prFeedback(screen, id)

  return {
    kind: 'row',
    id,
    depth: 0,
    mark: markOf(text.mark),
    title: text.lead ? `${text.lead} / ${text.title}` : text.title,
    age: c.finishedAt === undefined ? null : shortAgo(screen.now - c.finishedAt),
    feedback: placed(feedback) ?? (text.fold?.note ? { text: text.fold.note, tone: 'muted', source: null } : null),
    settled: null,
    isDim: false,
    isSelectable: text.fold === null,
    canPutOff: true,
    body: [{ part: 'prText', text: text.meta, tone: 'muted' }],
    buttons: [
      ...sessionButtons(id, plan.sessionKey),
      ...plan.actions.map((a, n) => prButton(pr, a, `${pr.ref} ${checkKey(c)} ${n}`)),
    ],
    field: null,
    warning: stoppedWarningOf(screen.isSendHeld, plan.actions, feedback?.text ?? null),
  }
}

function settledPr(d: DrawnPr & { state: { is: 'settled' } }): RowBlock {
  const { pr, state } = d
  const id = prMarkId(pr.ref)
  const undo: Button = {
    ...button(`${id} undo`, ROW_COPY.undo, 'normal', {
      is: 'press',
      press: { action: 'pr-undo', ref: pr.ref },
      effects: [],
      kind: null,
    }),
    runsOutAt: state.at + SETTLED_MS,
  }

  return {
    kind: 'row',
    id,
    depth: 0,
    mark: null,
    isAtEdge: true,
    title: pr.title,
    age: prNumberText(pr.ref, pr.number),
    feedback: null,
    settled: {
      label: settledLabel(state),
      labelMark: settledMark(state).text,
      markTint: null,
      at: state.at,
      keepsUndoSpace: state.keepsUndoSpace === true,
    },
    isDim: false,
    isSelectable: false,
    isSelected: false,
    body: [],
    buttons: state.canUndo ? [undo] : [],
    field: null,
  }
}

/** A PR's blocks: its title and status line with its buttons, then its threads, failing and cancelled checks. */
function prBlocks(screen: PrScreen, d: DrawnPr, presses: PressState, selected: string | null): Block[] {
  if (d.state.is === 'settled') return [settledPr({ ...d, state: d.state })]
  const { pr } = d
  const { lastActions } = screen.view
  const isSent = threadSentIn(lastActions)
  const sync = prSyncOf(screen.view.sync, pr.ref)
  const shown = shownReadiness(pr, sync, isSent, screen.agent)
  const tone = shown ? PR_TONES[shown.status] : null
  const isLastShown = !isDismissed(lastActions, pr.ref) && isBlockPressShown(pr, lastActions)
  const plan = prBlockActions(pr, isSent, screen.view.prs.branchRef, presses, sync, outsideOf(screen))
  const feedback = isLastShown ? prFeedback(screen, prMarkId(pr.ref)) : null
  const warning = prStoppedWarningOf(screen.isSendHeld, plan.actions, feedback?.text ?? null)
  const groups = prBlockRows(pr, false, {
    thread: t => threadRow(screen, pr, t, presses),
    check: c => checkRow(screen, pr, c, presses),
  })
  const rowsOf = (title: string, rows: PrRow[], key: string): Block[] =>
    rows.length === 0
      ? []
      : [
          {
            kind: 'heading',
            id: `${pr.ref} ${key}`,
            text: title,
            count: rows.length,
            mark: null,
            buttons: [],
            isLabel: false,
          },
          ...rows.map(r => rowOf(r, selected, screen.view.collapsed)),
        ]

  return [
    {
      kind: 'pr',
      id: prMarkId(pr.ref),
      number: prNumberText(pr.ref, pr.number),
      title: pr.title,
      status: shown && { text: shown.head, tone: tone ? PR_TONE[tone] : 'muted' },
      unlisted: shown?.unlisted ?? [],
      error: pr.error ? prRefreshFailedText(pr.error) : null,
      warning,
      buttons: [
        ...sessionButtons(pr.ref, plan.sessionKey),
        ...plan.actions.map((a, n) => prButton(pr, a, `${pr.ref} ${n}`)),
      ],
      feedback,
    },
    ...rowsOf(PR_GROUP_TITLES.threads, groups.threads, 'threads'),
    ...rowsOf(PR_GROUP_TITLES.checks, groups.checks, 'checks'),
    ...rowsOf(PR_GROUP_TITLES.cancelled, groups.cancelled, 'cancelled'),
  ]
}

const prInputs = ({ view, agent, isSendHeld }: PrScreen, selected: string | null): readonly unknown[] => [
  view.lastActions,
  view.turns,
  view.sync,
  view.prs.branchRef,
  agent,
  isSendHeld,
  selected,
  ...view.collapsed,
]

const built = new WeakMap<DrawnPr[], { inputs: readonly unknown[]; blocks: Block[] }>()

/**
 * The blocks of the PRs `drawn`, built once for a view, since a page is worked out several times before all its blocks
 * are measured. `ViewCache` builds a new view, with a new list of PRs, when the clock changes what a PR shows.
 */
function drawnPrBlocks(screen: PrScreen, drawn: DrawnPr[], presses: PressState, selected: string | null): Block[] {
  const inputs = prInputs(screen, selected)
  const last = built.get(drawn)
  const isSame = last?.inputs.length === inputs.length && last.inputs.every((input, i) => input === inputs[i])
  if (last && isSame) return last.blocks
  const othersStart = otherPrsStart(drawn)
  const caption: Block = { kind: 'caption', id: 'other prs', text: OTHER_PRS_TEXT }
  const blocks = drawn.flatMap((d, n) => [
    ...(n > 0 ? [ruleBetween(d.pr.ref)] : []),
    ...(d === othersStart ? [caption] : []),
    ...prBlocks(screen, d, presses, selected),
  ])
  built.set(drawn, { inputs, blocks })

  return blocks
}

/** A muted line of the PRs tab, at the edge where a PR's title starts. */
const note = (id: string, text: string, tone: Tone): Block => ({
  kind: 'note',
  id,
  text,
  tone,
  isHead: true,
  isAtEdge: true,
  isStrong: false,
  depth: 0,
})

/** Refresh PRs and its press's result, while a PR could not be read. */
function refreshParts(
  screen: LookScreen,
  refresh: PrRefreshView | null = screen.view.prs.refresh,
): Pick<LineBlock, 'text' | 'buttons' | 'feedback'> | null {
  if (!refresh) return null
  const buttons = refresh.actions.map((a, n) => prButton(null, a, `refresh ${n}`))
  const feedback = refresh.showsPress ? prFeedback(screen, PR_REFRESH_ID) : null

  return { text: refresh.text, buttons, feedback }
}

const refreshLine = (screen: LookScreen): Block[] => {
  const refresh = refreshParts(screen)
  return refresh ? [{ kind: 'line', id: PR_REFRESH_ID, under: null, ...refresh }] : []
}

/**
 * The GitHub notice, and Refresh PRs. While the notice gives the problem Refresh PRs acts on, the button draws at the
 * notice's end, and the notice takes the refresh's id so the press's result shows there.
 */
function noticeBlocks(screen: LookScreen, notice: ReturnType<typeof ghNoticeOf>): Block[] {
  if (!notice) return refreshLine(screen)
  const banner = bannerOf(notice.kind, notice.text)
  const refresh = refreshParts(screen)
  if (!refresh || refresh.text !== null)
    return [{ kind: 'banner', id: 'gh notice', banner, buttons: [], feedback: null }, ...refreshLine(screen)]

  return [{ kind: 'banner', id: PR_REFRESH_ID, banner, buttons: refresh.buttons, feedback: refresh.feedback }]
}

/** The agent's order: its title and reason, then the changed line with Rank again. */
function orderLines(screen: LookScreen, presses: PressState): Block[] {
  const order = screen.view.prs.order
  if (!order) return []
  const changed = order.changed
  const lines: Block[] = [
    { kind: 'line', id: 'pr order', text: order.title, under: order.why, buttons: [], feedback: null },
  ]
  if (!changed) return lines
  const plan = rankAgainPlan(changed.actions, presses, outsideOf(screen))
  const buttons = [
    ...sessionButtons(RANK_AGAIN_ID, plan.sessionKey),
    ...plan.actions.map((a, n) => prButton(null, a, `order ${n}`)),
  ]
  const feedback = changed.showsPress ? prFeedback(screen, RANK_AGAIN_ID) : null
  const warning = prStoppedWarningOf(screen.isSendHeld, plan.actions, feedback?.text ?? null)
  const line: Block = { kind: 'line', id: RANK_AGAIN_ID, text: changed.text, under: null, buttons, feedback }

  return [...lines, warning ? { ...line, warning } : line]
}

/** Clear merged and closed, on its own line under the notice and Refresh PRs, with its button at the line's end. */
function clearLine(screen: LookScreen): Block[] {
  const buttons = screen.view.prs.clear.map((a, n) => prButton(null, a, `clear ${n}`))

  return buttons.length === 0
    ? []
    : [{ kind: 'line', id: CLEAR_FINISHED_ID, text: null, under: null, buttons, feedback: null }]
}

/** The rule that separates two PRs, in the middle of a section's space. */
const ruleBetween = (ref: string): Block => ({ kind: 'rule', id: `rule ${ref}`, text: null })

/** The PRs tab as the look draws it, from the shared PR plans in the desktop look's order. */
export function prTabBlocks(screen: LookScreen, ui: Pick<LookUi, 'selected'>): Block[] {
  const { view } = screen
  const { selected } = ui
  const prs = view.prs
  const { under } = screen
  const ownRefs = prs.drawn.map(d => d.pr.ref)
  const runs = runPrs(under, ownRefs)
  const shownCount = prs.drawn.length + runs.length
  const empty = emptyTab(view, {
    tab: 'prs',
    place: PLACE,
    drawn: shownCount,
    isFetchingPrs: screen.isFetchingPrs,
    unreadSessions: under?.page.unreadSessions ?? 0,
    listedProjects: listedCount(screen.projects),
  })
  if (empty) {
    const refresh = empty.under?.is === 'pr-refresh' ? refreshParts(screen, empty.under.refresh) : null

    const parts = refresh && { id: PR_REFRESH_ID, ...refresh, field: null }

    return [emptyBlock('prs', empty, parts, screen.projects?.isWhole)]
  }
  const presses: PressState = { lastActions: view.lastActions, turns: view.turns, now: screen.now }
  const notice = ghNoticeOf(prs.gh)

  return [
    ...noticeBlocks(screen, notice),
    ...clearLine(screen),
    ...orderLines(screen, presses),
    ...withPrSessions(drawnPrBlocks(screen, prs.drawn, presses, selected), under, ownRefs),
    ...runs.flatMap(({ ref, block }, n) => [
      ...(prs.drawn.length + n > 0 ? [ruleBetween(ref)] : []),
      ...(block ? [block] : []),
    ]),
    ...(prs.olderText
      ? [...(shownCount > 0 ? [ruleBetween('older prs')] : []), note('older prs', prs.olderText, 'muted')]
      : []),
  ]
}

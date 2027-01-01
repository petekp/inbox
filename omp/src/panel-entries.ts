import { prNumberText } from '../../core/domain/forge'
import { checkActions, prBlockActions, threadActions } from '../../core/view/pr-tab'
import {
  ghNoticeOf,
  prRefreshFailedText,
  PR_GROUP_TITLES,
  PR_TONES,
  checkRowText,
  RANK_AGAIN_ID,
  PR_REFRESH_ID,
  CLEAR_FINISHED_ID,
  prCheckId,
  isBlockPressShown,
  prBlockRows,
  prMarkId,
  PR_QUOTE_CHARS,
  prRowWaits,
  prThreadId,
  threadMeta,
  threadRowText,
  treeThreadMark,
  threadSentIn,
  prSyncOf,
  shownReadiness,
} from '../../core/view/pr-rows'
import { isDismissed, openPrViews } from '../../core/view/pr-views'
import { OTHER_PRS_TEXT, otherPrsStart } from '../../core/view/pr-order'
import type { PrRowMark } from '../../core/view/pr-rows'
import type { PrCheck, PrThread, PrView } from '../../types'
import { shownComments } from '../../core/view/pr-ask-row'
import type { RowView } from '../../core/view/rows'
import type { PrOrderView } from '../../core/view/pr-order'
import type { PrRefreshView } from '../../core/view/pr-refresh'
import { commentParts } from '../../core/domain/prs'
import { nothingMark } from '../../core/view/band'
import { capitalized } from '../../core/domain/press-labels'
import { cellWidth, clipLabel } from '../../core/domain/text'
import { NEEDS_YOU_GROUPS, settledMark, settledLabel, resumeLabel } from '../../core/view/rows'
import { settledLabels } from '../../core/view/settled-state'
import { asksStop, bannerOf, isResumable, resumeOf, stopFix, stopText } from '../../core/view/banners'
import { resumeNote } from '../../core/view/scoped-resume'
import { emptyTab, type EmptyTab } from '../../core/view/empty-tab'
import { shownGroups } from '../../core/view/shown-groups'
import { FINDING_GROUPS, HELP_COPY, helpKeys, helpVersionText, MARK_LEGEND } from '../../core/view/help'
import { isDrawnInPlace, runningMark } from '../../core/view/timing'
import { isRowTab } from '../../core/view/tabs'
import { goalEditOf } from '../../core/view/status-keys'
import { setGoal } from './panel-goal'
import { PAGE_TEXT_AT } from './panel-page'
import { stepsEntries } from './panel-steps'
import type { ShownTab } from '../../core/view/tabs'
import {
  AGENT,
  STOP_ID,
  blankLine,
  doneAt,
  groupEntries,
  onTree,
  LEAD_AT,
  prButtons,
  pressFeedback,
  withUnshownPress,
} from './panel-lines'
import type { Button, Entry, Group, Lead, Line } from './panel-lines'
import { rowErrorOf } from '../../core/view/ui-controller'
import { unsavedResponses } from '../../core/view/ui-controller-sent-reply'
import type { PanelScreen, PanelUi } from './panel'

function stopEntries(screen: PanelScreen, ui: PanelUi): Entry[] {
  const stop = asksStop(screen.stop)
  if (!stop) return []
  const canResume = isResumable(stop)
  const resumed = resumeOf(stop, screen.view.lastActions, screen.view.turns.turnsStarted, screen.sent)
  const isPressedHere = ui.resuming?.stopAt === stop.at
  const note = isPressedHere ? null : resumeNote(stop.at, resumed, ui.resumeFailure)
  const isResumeOut = isPressedHere || resumed.isSent
  const resume: Button = {
    label: resumeLabel(isResumeOut),
    key: null,
    press: { action: 'resume' },
    isRecommended: false,
    isFollowUp: false,
    isOut: isResumeOut,
  }

  return [
    {
      kind: 'row',
      line: {
        ...blankLine(STOP_ID),
        lead: { text: '!', tone: 'error' },
        title: 'Stopped',
        status: { text: `${capitalized(stopText(stop))}.`, tone: 'error', rest: '' },
        age: stop.at,
        detail: canResume ? null : stopFix(stop, 'omp'),
        feedback: note && { text: note.text, tone: note.tone === 'error' ? 'error' : null, source: null },
        buttons: canResume ? [resume] : [],
        isStatic: !canResume,
        isWaiting: canResume,
        isDetailShown: true,
      },
    },
  ]
}

/** The cells a PR's sections draw in, so their headings start at the PR's number, as a heading's text starts at 1. */
const PR_SECTION_AT = LEAD_AT - 1

/** A tab's empty state from `emptyTab`: its title, its hint, and `under`, the drawn parts its `under` names. */
function emptyEntries(empty: EmptyTab, now: number, under: Entry[] = []): Entry[] {
  const mark = empty.titleMark ? nothingMark(empty.titleMark.isRunning, now) : ''

  return [
    { kind: 'note', text: empty.title + mark, isStrong: true },
    ...(empty.hint ? [{ kind: 'note' as const, text: empty.hint, isWhole: true }] : []),
    ...under,
  ]
}

function rowEntries(screen: PanelScreen, ui: PanelUi, tab: 'needsYou' | 'findings', now: number): Entry[] {
  const { view } = screen
  const groups: Group[] =
    tab === 'needsYou'
      ? NEEDS_YOU_GROUPS.map(g => ({
          title: g.title,
          rows: view.needsYou[g.list].filter(r => isDrawnInPlace(r, ui.shownSince)),
        }))
      : (Object.keys(FINDING_GROUPS) as (keyof typeof FINDING_GROUPS)[]).map(kind => ({
          title: FINDING_GROUPS[kind].title,
          rows: view.findings.rows.filter(r => r.finding?.kind === kind && isDrawnInPlace(r, ui.shownSince)),
        }))
  const stops = tab === 'needsYou' ? stopEntries(screen, ui) : []
  const drawn = groups.reduce((sum, g) => sum + g.rows.length, 0)
  const empty = emptyTab(view, {
    tab,
    agent: AGENT,
    drawn,
    hasBlocker: stops.length > 0,
  })
  if (empty) return emptyEntries(empty, now)

  const folds = { optionsShown: ui.optionsShown, collapsed: view.collapsed }
  const commentsUnder = (row: RowView) =>
    shownComments(row, view.prs.drawn, folds, (pr, t) => threadEntryOf(screen, pr, t, now, true))

  return [...stops, ...shownGroups(groups, g => g.rows.length).flatMap(g => groupEntries(g, ui, now, commentsUnder))]
}

const markLead = (mark: PrRowMark, now: number): Lead => ({
  text: mark.isRunning ? runningMark(now) : mark.text,
  tone: mark.tone ?? (mark.isRunning || !mark.text ? 'sep' : 'dim'),
  isDone: mark.isDone,
})

/** Whether the comment or check `id` waits on the person, and whether they responded to it. */
function waitOf({ view }: PanelScreen, id: string): Pick<Line, 'isWaiting' | 'hasResponse'> {
  const wait = prRowWaits(openPrViews(view.prs.drawn), view.lastActions).find(w => w.id === id)

  return { isWaiting: wait?.isWaiting === true, hasResponse: wait?.hasResponse === true }
}

/** A review comment's row, on the PRs tab or under its PR's row in Asks. */
function threadEntryOf(screen: PanelScreen, pr: PrView, t: PrThread, now: number, isUnderAsk = false): Entry {
  const { lastActions, turns } = screen.view
  const id = prThreadId(pr, t)
  const text = threadRowText(pr, t, lastActions, now, isUnderAsk)
  const feedback = pressFeedback(screen, id, now, text.mark.isDone, text)

  return {
    kind: 'row',
    line: {
      ...blankLine(id),
      depth: 1,
      lead: markLead(treeThreadMark(text.mark), now),
      title: text.title,
      isDim: text.fold !== null,
      body: clipLabel(commentParts(t.body).rest, PR_QUOTE_CHARS) || null,
      detail: [threadMeta(t, false), text.fold?.note].filter(Boolean).join(' · ') || null,
      age: doneAt(feedback) ?? t.at,
      feedback,
      buttons: prButtons(threadActions(pr, t, { lastActions, turns, now }, null, isUnderAsk).actions),
      ...waitOf(screen, id),
      isFolded: text.fold !== null,
    },
  }
}

function prEntries(screen: PanelScreen, ui: PanelUi, now: number): Entry[] {
  const { prs, lastActions, turns } = screen.view
  const isSent = threadSentIn(lastActions)
  const presses = { lastActions, turns, now }
  const out: Entry[] = []
  const empty = emptyTab(screen.view, {
    tab: 'prs',
    place: 'session',
    drawn: prs.drawn.length,
    isFetchingPrs: screen.isFetchingPrs,
  })
  if (empty)
    return emptyEntries(
      empty,
      now,
      empty.under?.is === 'pr-refresh' ? refreshEntries(screen, empty.under.refresh, now) : [],
    )
  const ghNotice = ghNoticeOf(prs.gh)
  if (ghNotice) out.push({ kind: 'banner', banner: bannerOf(ghNotice.kind, ghNotice.text) })
  if (prs.refresh) out.push(...refreshEntries(screen, prs.refresh, now))
  const clearButtons = prButtons(prs.clear)
  if (clearButtons.length > 0)
    out.push({
      kind: 'row',
      line: {
        ...blankLine(CLEAR_FINISHED_ID),
        lead: null,
        buttons: clearButtons,
        isWaiting: false,
        isTabButtons: true,
      },
    })
  if (prs.order) out.push(...orderEntries(screen, prs.order, now))
  const shown = prs.drawn.filter(d => isDrawnInPlace(d, ui.shownSince))
  const othersStart = otherPrsStart(shown)
  for (const d of shown) {
    const { pr, state } = d
    const markId = prMarkId(pr.ref)
    const lead: Lead = { text: prNumberText(pr.ref, pr.number), tone: 'prs' }
    if (d === othersStart) out.push({ kind: 'note', text: '' }, { kind: 'note', text: OTHER_PRS_TEXT })
    if (state.is === 'settled') {
      out.push({
        kind: 'row',
        line: {
          ...blankLine(markId),
          lead,
          isPrHead: true,
          title: pr.title,
          settled: {
            label: settledLabel(state),
            labels: settledLabels(state),
            mark: settledMark(state),
            markTint: null,
            undo: state.canUndo ? { action: 'pr-undo', ref: pr.ref } : null,
            undoLabel: state.undoLabel,
            keepsUndoSpace: state.keepsUndoSpace === true,
            at: state.at,
          },
        },
      })
      continue
    }
    const sync = prSyncOf(screen.view.sync, pr.ref)
    const shown = shownReadiness(pr, sync, isSent, AGENT)
    const isPrLastShown = !isDismissed(lastActions, pr.ref) && isBlockPressShown(pr, lastActions)
    const f = isPrLastShown ? pressFeedback(screen, markId, now) : null
    out.push({
      kind: 'row',
      line: {
        ...blankLine(markId),
        lead,
        isPrHead: true,
        title: pr.title,
        status: shown && {
          text: shown.head,
          tone: PR_TONES[shown.status],
          rest: shown.unlisted.map(r => ` · ${r}`).join(''),
        },
        age: doneAt(f),
        feedback: f,
        detail: pr.error ? prRefreshFailedText(pr.error) : null,
        buttons: prButtons(prBlockActions(pr, isSent, prs.branchRef, presses, sync).actions),
        isWaiting: false,
      },
    })
    const threadEntry = (t: PrThread): Entry => threadEntryOf(screen, pr, t, now)
    const checkEntry = (c: PrCheck): Entry => {
      const id = prCheckId(pr, c)
      const { actions } = checkActions(pr, c, presses)
      const text = checkRowText(pr, c, actions)
      const feedback = pressFeedback(screen, id, now, text.mark.isDone)
      return {
        kind: 'row',
        line: {
          ...blankLine(id),
          depth: 1,
          lead: markLead(text.mark, now),
          title: text.lead ? `${text.lead} / ${text.title}` : text.title,
          isDim: text.fold !== null,
          isFolded: text.fold !== null,
          detail: [text.meta, text.fold?.note].filter(Boolean).join(' · '),
          age: doneAt(feedback) ?? c.finishedAt ?? null,
          feedback,
          buttons: prButtons(actions),
          ...waitOf(screen, id),
        },
      }
    }
    const rows = prBlockRows(pr, false, { thread: threadEntry, check: checkEntry })
    const groups = [
      { title: PR_GROUP_TITLES.threads, entries: rows.threads },
      { title: PR_GROUP_TITLES.checks, entries: rows.checks },
      { title: PR_GROUP_TITLES.cancelled, entries: rows.cancelled },
    ]
    for (const { title, entries } of groups) {
      if (entries.length > 0) out.push({ kind: 'heading', text: title, count: entries.length, at: PR_SECTION_AT })
      out.push(...onTree(entries).map(e => (e.kind === 'row' ? { ...e, at: PR_SECTION_AT } : e)))
    }
  }
  if (prs.olderText) out.push({ kind: 'note', text: prs.olderText, indent: LEAD_AT })

  return out
}

/** The line under the notices while a PR could not be read: which ones, Refresh PRs, and its press status. */
function refreshEntries(screen: PanelScreen, refresh: PrRefreshView, now: number): Entry[] {
  const buttons = prButtons(refresh.actions)
  const refreshFeedback = refresh.showsPress ? pressFeedback(screen, PR_REFRESH_ID, now) : null

  return [
    {
      kind: 'row',
      line: {
        ...blankLine(PR_REFRESH_ID),
        lead: null,
        title: refresh.text ?? '',
        feedback: refreshFeedback,
        age: doneAt(refreshFeedback),
        buttons,
        isStatic: buttons.length === 0,
        isWaiting: false,
        isTabButtons: buttons.length > 0,
      },
    },
  ]
}

/** The order's title, the agent's reason under it, and the changed line with Rank again and its press status. */
function orderEntries(screen: PanelScreen, order: PrOrderView, now: number): Entry[] {
  const out: Entry[] = [{ kind: 'note', text: order.title, isPlain: true }]
  if (order.why) out.push({ kind: 'note', text: order.why })
  const changed = order.changed
  if (!changed) return out
  const buttons = prButtons(changed.actions)
  const rankFeedback = changed.showsPress ? pressFeedback(screen, RANK_AGAIN_ID, now) : null
  out.push({
    kind: 'row',
    line: {
      ...blankLine(RANK_AGAIN_ID),
      lead: null,
      title: changed.text ?? '',
      feedback: rankFeedback,
      age: doneAt(rankFeedback),
      buttons,
      isStatic: buttons.length === 0,
      isWaiting: false,
      isTabButtons: buttons.length > 0,
    },
  })

  return out
}

function pageEntries(screen: PanelScreen, ui: PanelUi, now: number): Entry[] {
  const { view } = screen
  const isGoalFieldOpen = goalEditOf(ui) === 'typing'
  const empty = emptyTab(view, { tab: 'overview', isGoalFieldOpen })
  if (empty) return emptyEntries(empty, now, empty.under?.is === 'set-goal' ? setGoal(empty.under) : [])

  return stepsEntries(screen, ui)
}

/** Help in place of the tab's lines: the keys the panel takes, what each mark means, then each tab's symbol. Which inbox build this is sits at the right end of the Keys title. */
function helpEntries(screen: PanelScreen): Entry[] {
  const keys = helpKeys('omp')
  const column = Math.max(...keys.map(k => cellWidth(k.keys))) + 2
  const at = PAGE_TEXT_AT
  const textAt = at + column

  return [
    {
      kind: 'heading',
      text: HELP_COPY.keys,
      ...(screen.version ? { aside: helpVersionText(screen.version, screen.isNextBuild === true) } : {}),
    },
    ...keys.map((key): Entry => ({ kind: 'key', key, at, column })),
    { kind: 'note', text: '' },
    { kind: 'heading', text: HELP_COPY.indicators },
    ...MARK_LEGEND.map((entry): Entry => ({ kind: 'legend', entry, at, textAt })),
  ]
}

/** A tab's entries. */
export function entriesOf(screen: PanelScreen, ui: PanelUi, tab: ShownTab, now: number): Entry[] {
  if (ui.isHelpShown && tab === ui.tab) return helpEntries(screen)
  if (!isRowTab(tab)) return pageEntries(screen, ui, now)

  const collapsed = new Set(screen.view.collapsed)
  const responses = unsavedResponses(ui, screen.view)
  const entries = tab === 'prs' ? prEntries(screen, ui, now) : rowEntries(screen, ui, tab, now)
  // A refused press's text shows on its row in place of the row's status, as long as the controller keeps it.
  const shown = (drawn: Line): Line => {
    const error = rowErrorOf(ui, drawn.id, now)
    const line = error === null ? withUnshownPress(drawn, screen, ui) : drawn
    const feedback = error === null ? line.feedback : { text: error, tone: 'error' as const, source: null }

    const hasResponse = line.hasResponse || responses.has(line.id)

    return { ...line, feedback, hasResponse, ...(collapsed.has(line.id) ? { isCollapsed: true } : {}) }
  }

  return entries.map(e => (e.kind === 'row' ? { ...e, line: shown(e.line) } : e))
}

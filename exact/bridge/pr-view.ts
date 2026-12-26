import { prNumberText, prPageOf } from '../../core/domain/forge'
import { pendingResult } from '../../core/view/pressed'
import { openPrViews } from '../../core/view/pr-views'
import { latestUndo, steppedIndex } from '../../core/view/action-plan'
import { createHash } from 'node:crypto'
import { pressRowId } from '../../core/view/pr-press'
import { toneColor } from './row-view'
import type { AllowedAction, ViewIdentity } from './row-view'
import { prBlockActions, threadActions, checkActions } from '../../core/view/pr-tab'
import type { PrAction } from '../../core/view/pr-press'
import type { Effect } from '../../core/view/press-reducer'
import { commentEffect, logEffect, prPageEffect } from '../../core/view/pr-press'
import {
  prBlockRows,
  prRowWaits,
  prMarkId,
  prThreadId,
  prCheckId,
  threadRowText,
  checkRowText,
  threadSentIn,
  ghNoticeOf,
  prRefreshFailedText,
  prSyncOf,
  shownReadiness,
  PR_GROUP_TITLES,
  PR_TONES,
  isBlockPressShown,
  PR_QUOTE_CHARS,
} from '../../core/view/pr-rows'
import { readiness, commentParts, readableComment, threadWhere } from '../../core/domain/prs'
import { otherPrsStart, OTHER_PRS_TEXT, rankAgainPlan } from '../../core/view/pr-order'
import {
  feedbackOf,
  feedbackText,
  hasAge,
  isFailure,
  prStoppedWarningOf,
  stoppedWarningOf,
} from '../../core/view/feedback'
import { settledLabel, shortAgo, type OutsideSession } from '../../core/view/rows'
import { drawnPrIds } from '../../core/view/pr-closed'
import { closedShown, closedTotal, earlierLabel, foldLabel } from '../../core/view/closed-fold'
import { closedLineView } from '../../core/view/closed-line'
import { clipLabel } from '../../core/domain/text'
import { parseInline } from '../../core/view/inline'
import { emptyTab, noOpenPrsText } from '../../core/view/empty-tab'
import type { SessionView } from '../../core/view/session-view'
import type { PrViews } from '../../types'
import type { Result } from '../app.contract'

type Line = Result<'loadInbox'>['prLines'][number]
type ClosedRow = Result<'loadInbox'>['prClosed'][number]
const safeLink = (text: string) => {
  try {
    const url = new URL(text)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''
  } catch {
    return ''
  }
}
const effectLink = (effect: Effect) => (effect.kind === 'open' ? safeLink(effect.target) : '')
const parts = (text: string): Line['quote'] =>
  parseInline(text).map((s, n) => ({
    id: String(n),
    text: s.text,
    bold: !!s.bold,
    italic: !!s.italic,
    code: !!s.code,
    strike: !!s.strike,
    href: safeLink(s.link ?? ''),
  }))

export function projectPrs(
  view: SessionView,
  source: PrViews,
  agent: string,
  now = Date.now(),
  collapse: (id: string) => string = () => '',
  command?: {
    binding: ViewIdentity
    version: string
    versions: Map<string, string>
    allowed: Map<string, AllowedAction>
    actions: readonly string[]
  },
  isSendHeld = false,
  earlier: readonly string[] = [],
) {
  const outside: OutsideSession | null = isSendHeld ? { isSendHeld: true } : null
  const controls = (actions: PrAction[], effect: Effect | null = null): Line['controls'] =>
    actions.map(a => {
      const row = pressRowId(a.press)
      const local = ['pr-open', 'thread-open', 'log'].includes(a.press.action)
      const opening = effect?.kind === 'open' ? effect : null
      const href = local && opening ? safeLink(opening.target) : ''
      const key = command
        ? createHash('sha256')
            .update(JSON.stringify([command.binding, command.version, a.press]))
            .digest('hex')
        : ''
      const disabled = a.isOut || !command || (local ? href === '' : !command.actions.includes(a.press.action))
      const localEffects = local && href && opening ? [{ ...opening, target: href }] : undefined
      if (command && key) {
        command.versions.set(row, command.version)
        command.allowed.set(key, { press: a.press, disabled, ...(localEffects ? { localEffects } : {}) })
      }
      return {
        command: local ? 'local' : a.press.action === 'pr-undo' ? 'undo' : 'press',
        label: a.label,
        href,
        key,
        row,
        emphasis: a.emphasis,
        out: a.isOut,
        disabled,
        primary: a.emphasis === 'primary',
        version: command?.version ?? '',
        scope: !('ref' in a.press) ? 'tab' : 'thread' in a.press || 'check' in a.press ? 'row' : 'block',
        hotkey: a.hotkey ?? '',
        icon: a.icon ?? '',
        pendingText: localEffects ? feedbackText({ is: 'local', result: pendingResult(localEffects, 0) }, 'codex') : '',
      }
    })
  const presses = { lastActions: view.lastActions, turns: view.turns, now: now }
  const line = (id: string, title: string, values: Partial<Line> = {}): Line => ({
    id,
    latestUndo: false,
    version: command?.version ?? '',
    waiting: false,
    next: '',
    previous: '',
    openDetail: '',
    collapse: collapse(id),
    title,
    kind: 'text',
    number: '',
    isFirstBlock: false,
    detail: '',
    unlisted: '',
    age: '',
    quote: [],
    reply: [],
    mark: '',
    color: toneColor(null),
    running: false,
    folded: false,
    href: '',
    feedback: '',
    failed: false,
    controls: [],
    ...values,
  })
  const feedback = (id: string, shown = true): Pick<Line, 'feedback' | 'failed'> => {
    const value = shown ? feedbackOf(id, view.lastActions[id], undefined, view.turns, now) : null
    return {
      feedback: value ? feedbackText(value, 'codex') + (hasAge(value) ? ` · ${shortAgo(now - value.at)}` : '') : '',
      failed: isFailure(value),
    }
  }
  const undo = latestUndo(
    view.prs.drawn.flatMap(drawn =>
      drawn.state.is === 'settled' && drawn.state.canUndo ? [{ ref: drawn.pr.ref, at: drawn.state.at }] : [],
    ),
  )
  const rows: Line[] = []
  if (view.prs.refresh)
    rows.push(
      line('pr:refresh', view.prs.refresh.text ?? '', {
        controls: controls(view.prs.refresh.actions),
        ...feedback('pr:refresh', view.prs.refresh.showsPress),
      }),
    )
  if (view.prs.clear.length) rows.push(line('pr:finished', '', { controls: controls(view.prs.clear) }))
  if (view.prs.order) {
    const orderPlan = view.prs.order.changed ? rankAgainPlan(view.prs.order.changed.actions, presses, outside) : null
    const orderFeedback = feedback('pr:order', !!view.prs.order.changed?.showsPress)
    const orderWarning = orderPlan
      ? prStoppedWarningOf(isSendHeld, orderPlan.actions, orderFeedback.feedback || null)
      : null
    rows.push(
      line('pr:order', view.prs.order.title, {
        kind: 'heading',
        detail: [view.prs.order.why, view.prs.order.changed?.text].filter(Boolean).join(' · '),
        openDetail: orderWarning ?? '',
        controls: controls(orderPlan?.actions ?? []),
        ...orderFeedback,
      }),
    )
  }
  const other = otherPrsStart(view.prs.drawn)
  const sent = threadSentIn(view.lastActions)
  for (const drawn of view.prs.drawn) {
    const { pr, state } = drawn
    if (drawn === other) rows.push(line('other-prs', OTHER_PRS_TEXT, { kind: 'heading' }))
    const sync = prSyncOf(view.sync, pr.ref)
    const shown = shownReadiness(pr, sync, sent, agent)
    const ready = shown ?? readiness(pr, sent, agent)
    const settled = state.is !== 'open'
    const blockPlan = settled ? null : prBlockActions(pr, sent, view.prs.branchRef, presses, sync, outside)
    const blockFeedback = feedback(prMarkId(pr.ref), isBlockPressShown(pr, view.lastActions))
    const blockWarning = blockPlan
      ? prStoppedWarningOf(isSendHeld, blockPlan.actions, blockFeedback.feedback || null)
      : null
    rows.push(
      line(prMarkId(pr.ref), pr.title, {
        kind: 'block',
        number: prNumberText(pr.ref, pr.number),
        isFirstBlock: drawn === view.prs.drawn[0],
        latestUndo: undo?.ref === pr.ref,
        href: prPageOf(pr.url, pr.ref, ['https:']),
        color: toneColor(PR_TONES[ready.status]),
        detail: settled ? settledLabel(state.label, state.delivery, state.reply) : (shown?.head ?? ''),
        unlisted: settled ? '' : (shown?.unlisted.join(' · ') ?? ''),
        controls: settled
          ? state.offersUndo
            ? controls([
                {
                  label: 'Undo',
                  press: { action: 'pr-undo', ref: pr.ref },
                  kind: 'mark',
                  emphasis: 'normal',
                  isOut: !state.canUndo,
                },
              ])
            : []
          : controls(blockPlan?.actions ?? [], prPageEffect(pr)),
        openDetail: blockWarning ?? '',
        ...blockFeedback,
      }),
    )
    if (pr.error) rows.push(line(`${pr.ref}-error`, prRefreshFailedText(pr.error), { failed: true }))
    const grouped = prBlockRows(pr, settled, {
      thread: t => {
        const text = threadRowText(pr, t, view.lastActions, now)
        const plan = threadActions(pr, t, presses, outside)
        const fb = feedback(prThreadId(pr, t))
        const warning = stoppedWarningOf(isSendHeld, plan.actions, fb.feedback || null)
        return line(prThreadId(pr, t), text.title, {
          kind: 'thread',
          detail: [text.meta, text.fold?.note].filter(Boolean).join(' · '),
          age: t.at === null ? '' : shortAgo(now - t.at),
          folded: !!text.fold,
          quote: parts(clipLabel(commentParts(t.body).rest, PR_QUOTE_CHARS)),
          openDetail: [`${threadWhere(t)} · @${t.author}`, warning].filter(Boolean).join('\n'),
          reply: parts(
            t.reply ? `**@${t.reply.author}:** ${clipLabel(readableComment(t.reply.body), PR_QUOTE_CHARS)}` : '',
          ),
          mark: text.mark.text,
          color: toneColor(text.mark.tone),
          running: text.mark.isRunning,
          href: effectLink(commentEffect(pr, t)),
          controls: controls(plan.actions, commentEffect(pr, t)),
          ...fb,
        })
      },
      check: c => {
        const plan = checkActions(pr, c, presses, outside)
        const text = checkRowText(pr, c, plan.actions)
        const fb = feedback(prCheckId(pr, c))
        const warning = stoppedWarningOf(isSendHeld, plan.actions, fb.feedback || null)
        return line(prCheckId(pr, c), [text.lead, text.title].filter(Boolean).join(' · '), {
          kind: 'check',
          openDetail: [text.meta, warning].filter(Boolean).join('\n'),
          detail: [text.meta, text.fold?.note].filter(Boolean).join(' · '),
          age: c.finishedAt === undefined ? '' : shortAgo(now - c.finishedAt),
          folded: !!text.fold,
          mark: text.mark.text,
          color: toneColor(text.mark.tone),
          running: text.mark.isRunning,
          href: effectLink(logEffect(pr, c)),
          controls: controls(plan.actions, logEffect(pr, c)),
          ...fb,
        })
      },
    })
    for (const name of ['threads', 'checks', 'cancelled'] as const) {
      if (!grouped[name].length) continue
      rows.push(line(`${pr.ref}-${name}`, PR_GROUP_TITLES[name], { kind: 'group' }), ...grouped[name])
    }
  }
  if (view.prs.olderText) rows.push(line('older-prs', view.prs.olderText))
  const waiting = new Map(prRowWaits(openPrViews(view.prs.drawn), view.lastActions).map(row => [row.id, row.isWaiting]))
  const selectable = rows.filter(row => row.kind === 'thread' || row.kind === 'check')
  const steppedId = (at: number, by: 1 | -1) => selectable[steppedIndex(at, by, selectable.length)]?.id ?? ''
  let rowsAbove = 0
  for (const row of rows) {
    if (selectable[rowsAbove] === row) {
      row.waiting = waiting.get(row.id) ?? false
      row.next = steppedId(rowsAbove, 1)
      row.previous = steppedId(rowsAbove, -1)
      rowsAbove += 1
    } else if (row.kind === 'block') {
      row.next = steppedId(rowsAbove - 1, 1)
      row.previous = steppedId(rowsAbove, -1)
    }
  }
  const drawnClosedIds = drawnPrIds(view.prs.drawn)
  const totalClosed = closedTotal(view.prs.closed, drawnClosedIds)
  const prPresses = earlier.filter(id => id === 'pr').length
  const shownPrIds = new Set(closedShown(view.prs.closed, drawnClosedIds, prPresses).map(d => d.id))
  const prClosed: ClosedRow[] = []
  for (const d of view.prs.closed) {
    if (drawnClosedIds.has(d.id)) continue
    const { action, title, at, outcome, mark, isFailed } = closedLineView(d, outside)
    const actions: ClosedRow['actions'] = []
    if (action) {
      const row = pressRowId(action.press)
      const key = command
        ? createHash('sha256')
            .update(JSON.stringify([command.binding, command.version, action.press]))
            .digest('hex')
        : ''
      const disabled = !command || !command.actions.includes(action.press.action)
      if (command && key) {
        command.versions.set(row, command.version)
        command.allowed.set(key, { press: action.press, disabled })
      }
      actions.push({
        key,
        label: action.label,
        emphasis: 'quiet',
        primary: false,
        out: false,
        disabled,
        input: false,
        reason: '',
        command: 'press',
        icon: '',
        hotkey: '',
        pendingText: '',
      })
    }
    if (!shownPrIds.has(d.id)) continue
    prClosed.push({
      id: d.id,
      version: command?.version ?? '',
      title: parts(title),
      outcome,
      mark: mark.text,
      tone: mark.tone ?? '',
      color: toneColor(mark.tone),
      age: shortAgo(now - at),
      running: mark.isRunning,
      failed: isFailed,
      actions,
    })
  }
  const empty = emptyTab(view, {
    tab: 'prs',
    place: 'session',
    drawn: view.prs.drawn.length + totalClosed,
    isFetchingPrs: source.isFetching === true,
  })
  const notice = ghNoticeOf(view.prs.gh)
  return {
    prLines: rows,
    prNotice: notice?.text ?? '',
    prNoticeTone: notice ? 'warning' : '',
    prNoOpenText: view.prs.drawn.length === 0 && totalClosed > 0 ? noOpenPrsText(source.isFetching === true) : '',
    prEmptyTitle: empty?.title ?? '',
    prEmptyHint: empty?.hint ?? '',
    prClosed,
    prClosedLabel: totalClosed ? foldLabel(totalClosed) : '',
    prEarlierLabel: earlierLabel(totalClosed, prClosed.length) ?? '',
  }
}

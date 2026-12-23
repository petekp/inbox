import { renderVersion } from './render-version'
import { createHash } from 'node:crypto'
import { toneColor } from './row-view'
import type { AllowedAction, ViewIdentity } from './row-view'
import type { RowPress } from '../../core/domain/presses'
import { HEAD_GAP_PT, LIST_GAP_PT, MARK_PT, PATH_MARK_CLEAR_PT, SECTION_GAP_PT } from '../../core/view/layout'
import {
  laterSpacePt,
  milestoneGroupPadBelow,
  milestonePadPt,
  milestoneRowPads,
  milestoneSpacePt,
  statusRowPads,
  underLaterPt,
} from '../../core/view/status-gaps'
import { isSpacedAbove, LATER_TEXT, workJoints } from '../../core/view/status-path'
import type { GoalBar } from '../../core/view/goal-bar'
import { GOAL_HEADING, goalNotes, NO_GOAL_TEXT } from '../../core/view/status-goal-page'
import {
  countsText,
  countsUnits,
  hasTreeDown,
  milestoneRows,
  shownMilestones,
  unfoldedRows,
} from '../../core/view/status-folds'
import { goalKeyPlan, goalSubmitLabel, statusKeyRows, GOAL_FIELD } from '../../core/view/status-keys'
import type { StatusKey } from '../../core/view/status-keys'
import type { EmptyTab } from '../../core/view/empty-tab'
import type { StatusPage, StatusRow } from '../../core/view/status-page'
import { mergedLine, nameLevelOf, textLevelOf } from '../../core/view/status-page-parts'
import { seenWorkIds, WAS_PREFIX } from '../../core/view/status-page'
import type { Tab } from '../../types'
import type { Result } from '../app.contract'

type Inbox = Result<'loadInbox'>
type Line = Inbox['statusRows'][number]
export type StatusOptions = { folds: string[]; collapsed: string[] }
const noStatusOptions: StatusOptions = { folds: [], collapsed: [] }

/** The client's name for each row tab, as its address and `Place.tab` hold it. */
const CLIENT_TABS: Record<Tab, string> = { needsYou: 'asks', findings: 'findings', prs: 'prs' }

/** How much of the line's width a bar with every slot filled takes. Its count draws in the rest. */
const BAR_SHARE = 75

/** The goal's progress bar, with every slot the bar has, so a segment that comes or goes fades in its place. */
function segmentsOf(bar: GoalBar | null) {
  const slots = bar === null ? [] : Array.from({ length: bar.slots }, (_, n) => bar.segments[n])

  return {
    statusSegments: slots.map((s, n) => ({
      id: String(n),
      state: s?.state ?? 'spare',
      color: s?.tone ? toneColor(s.tone) : '',
    })),
    statusSegmentWidth: bar === null ? '' : `${BAR_SHARE / bar.slots}%`,
    statusBarCount: bar?.count ?? '',
    statusBarLabel: bar?.label ?? '',
  }
}

const targetOf = (press: StatusKey['press']): string =>
  'foldId' in press ? press.foldId : 'id' in press ? press.id : ''

const action = (
  { press, label, emphasis }: StatusKey,
  offer: (id: string) => string = () => '',
): Inbox['statusActions'][number] => ({
  collapse: press.action === 'toggle-collapse' ? offer(press.id) : '',
  key: '',
  action: press.action,
  tab: press.action === 'show-row' ? CLIENT_TABS[press.tab] : '',
  target: targetOf(press),
  text: 'text' in press ? press.text : '',
  label,
  emphasis,
  disabled: !['show-row', 'toggle-fold', 'toggle-collapse'].includes(press.action),
})

export function projectStatus(
  page: StatusPage,
  options: StatusOptions = noStatusOptions,
  command?: {
    binding: ViewIdentity
    version: string
    allowed: Map<string, AllowedAction>
    actions: readonly string[]
  },
  offer: (id: string) => string = () => '',
  empty: EmptyTab | null = null,
) {
  const unfolded = (id: string) => options.folds.includes(id)
  const collapsed = (id: string) => options.collapsed.includes(id)
  const plans = new Map(
    statusKeyRows(page, unfolded, collapsed).map(p => [p.id, p.keys.map(key => action(key, offer))]),
  )
  const line = (id: string, title: string, values: Partial<Line> = {}): Line => ({
    seen: [],
    id,
    title,
    detail: '',
    depth: 0,
    mark: '',
    kind: 'text',
    color: toneColor(),
    bold: false,
    running: false,
    was: '',
    merged: '',
    stall: '',
    level: 'muted',
    isMutedName: false,
    isPartTitle: false,
    padTop: LIST_GAP_PT / 2,
    padBottom: LIST_GAP_PT / 2,
    spaceAbove: 0,
    inset: 0,
    pathClear: PATH_MARK_CLEAR_PT,
    hasChildren: false,
    branch: '',
    pathLine: '',
    pathAbove: '',
    jointArm: '',
    jointBeside: '',
    foldOpen: false,
    foldCount: 0,
    countMarks: [],
    actions: plans.get(id) ?? [],
    ask: '',
    ...values,
  })
  const row = (r: StatusRow, extras: Partial<Line> = {}): Line => {
    if (r.kind === 'subject')
      return line(r.id, r.name, {
        kind: r.kind,
        seen: seenWorkIds(r),
        depth: r.depth,
        mark: r.mark,
        color: toneColor(r.tone),
        bold: false,
        isMutedName: nameLevelOf(r, 'plain') === 'muted',
        detail: r.text ?? '',
        stall: r.stall?.text ?? '',
        level: textLevelOf(r),
        running: r.isRunning,
        was: r.was ? WAS_PREFIX + r.was : '',
        merged: r.merged ? mergedLine(r.merged, () => true) : '',
        hasChildren: hasTreeDown(r, collapsed),
        foldCount: r.foldCount,
        foldOpen: r.foldCount > 0 && !collapsed(r.id),
        ...extras,
      })
    if (r.kind === 'ask' || r.kind === 'link')
      return line(r.id, r.text, {
        kind: r.kind,
        depth: r.depth,
        isMutedName: r.kind === 'link',
        stall: r.kind === 'link' ? (r.state?.text ?? '') : '',
        mark: r.mark,
        color: toneColor(r.tone),
        branch: r.branch ?? '',
        ...extras,
      })
    if (r.kind === 'child')
      return line(r.id, r.name, {
        kind: r.kind,
        seen: seenWorkIds(r),
        depth: r.depth,
        mark: r.mark,
        color: toneColor(r.tone),
        isMutedName: nameLevelOf(r, 'muted') === 'muted',
        detail: r.text ?? '',
        level: textLevelOf(r),
        running: r.isRunning,
        branch: r.branch ?? '',
        ...extras,
      })
    if (r.kind === 'counts')
      return line(r.id, countsText(r.counts), {
        kind: r.kind,
        depth: r.depth,
        foldOpen: unfolded(r.id),
        countMarks: countsUnits(r.counts).flatMap((unit, ui) =>
          unit.map((part, pi) => ({
            id: `${ui}-${pi}`,
            text: ui > 0 && pi === 0 ? part.text : part.text.replace(/ $/, '\u00a0'),
            color: toneColor(part.tone === 'plain' ? null : part.tone),
            isMark: ui > 0 && pi === 0,
          })),
        ),
        ...extras,
      })
    if (r.kind === 'more')
      return line(r.id, r.text, { kind: r.kind, depth: r.depth, isMutedName: true, branch: r.branch ?? '', ...extras })
    return line(r.id, r.text ?? '', {
      kind: r.kind,
      seen: seenWorkIds(r),
      depth: r.depth,
      mark: 'mark' in r ? r.mark : '',
      color: toneColor('tone' in r ? r.tone : undefined),
      bold: r.kind === 'part' && r.isTitle,
      isMutedName: 'mark' in r ? nameLevelOf(r, 'muted') === 'muted' : true,
      level: 'mark' in r ? textLevelOf(r) : 'muted',
      isPartTitle: r.kind === 'part' && r.isTitle,
      detail: r.kind === 'part' ? (r.description ?? '') : '',
      ...extras,
    })
  }
  const goal = page.goal
  const milestonesLine = goal?.milestonesLine ?? null
  const rows: Line[] = milestonesLine === null ? [] : [line('goal milestones', milestonesLine, { isMutedName: true })]
  const shown = shownMilestones(goal)
  /** A met goal's milestones and their work start at its text column, a mark in. */
  const inset = goal?.mark ? MARK_PT : 0
  let prevBelow = 0
  let prevLine = ''
  for (const [mIndex, m] of shown.entries()) {
    const mRows = milestoneRows(m, collapsed)
    const mPads = milestoneRowPads(m, mRows)
    const joints = workJoints(mRows, m.line)
    const mPad = milestonePadPt(m)
    if (m.startsLater) {
      rows.push(
        line(`later-${m.id}`, LATER_TEXT, {
          kind: 'part',
          spaceAbove: mIndex > 0 ? laterSpacePt(prevBelow) : 0,
          padTop: LIST_GAP_PT / 2,
          padBottom: LIST_GAP_PT / 2 + underLaterPt(m),
        }),
      )
    }
    const spaceAbove =
      mIndex > 0 && !m.startsLater && isSpacedAbove(shown, mIndex, collapsed) ? milestoneSpacePt(prevBelow, m) : 0
    const x = m.subject
    rows.push(
      line(m.id, m.name, {
        kind: 'milestone',
        seen: x ? seenWorkIds(x) : [],
        mark: m.mark,
        color: toneColor(m.tone),
        bold: m.isBold,
        isMutedName: nameLevelOf(m, m.isMuted ? 'muted' : 'plain') === 'muted',
        level: textLevelOf(m),
        detail: m.text ?? '',
        stall: x?.stall?.text ?? '',
        merged: x?.merged ? mergedLine(x.merged, () => true) : '',
        running: x?.isRunning ?? false,
        was: m.was ? WAS_PREFIX + m.was : '',
        padTop: mPad,
        padBottom: mPad,
        spaceAbove,
        inset,
        pathLine: m.line ?? '',
        pathAbove: m.startsLater ? '' : prevLine,
        hasChildren: mRows.length > 0 && m.line === null,
        foldCount: m.foldCount,
        foldOpen: m.foldCount > 0 && !collapsed(m.id),
      }),
    )
    for (const [rIndex, r] of mRows.entries()) {
      rows.push(
        row(r, {
          padTop: mPads[rIndex]!.above,
          padBottom: mPads[rIndex]!.below,
          jointArm: joints[rIndex]?.arm ?? '',
          jointBeside: joints[rIndex]?.beside ?? '',
          inset,
        }),
      )
    }
    prevBelow = milestoneGroupPadBelow(m, mRows)
    prevLine = m.line ?? ''
  }
  const list = unfoldedRows(page.rows, unfolded, collapsed)
  const listPads = statusRowPads(list)
  for (const [index, r] of list.entries()) {
    if (r.kind === 'part') {
      const aboveBelow = index === 0 ? prevBelow : listPads[index - 1]!.below
      const nextAbove = listPads[index + 1]?.above ?? LIST_GAP_PT / 2
      const needsSectionGap = index > 0 || shown.length > 0 || milestonesLine !== null
      rows.push(
        row(r, {
          padTop: 0,
          padBottom: Math.max(0, HEAD_GAP_PT - nextAbove),
          spaceAbove: needsSectionGap ? Math.max(0, SECTION_GAP_PT - aboveBelow) : 0,
        }),
      )
    } else {
      rows.push(row(r, { padTop: listPads[index]!.above, padBottom: listPads[index]!.below }))
    }
  }
  const mapGoalKey = (key: StatusKey) => {
    const result = action(key)
    const press: RowPress | null =
      key.press.action === 'type-goal'
        ? { action: 'type', id: 'goal', text: '' }
        : key.press.action === 'remove-goal' || key.press.action === 'restore-goal'
          ? { action: key.press.action, id: 'goal' }
          : null
    if (!command || !press) return result
    const supported = command.actions.includes(press.action) && command.actions.includes('remove-goal')
    const token = createHash('sha256')
      .update(JSON.stringify([command.binding, command.version, press]))
      .digest('hex')
    command.allowed.set(token, { press, disabled: !supported })
    return { ...result, key: token, disabled: !supported }
  }
  const goalKeys = empty?.under?.is === 'set-goal' ? empty.under.keys : goalKeyPlan(page)
  const statusHeadingActions = goalKeys.map(mapGoalKey)
  const projection = {
    statusGoalHint: GOAL_FIELD.placeholder,
    statusGoalKey: statusHeadingActions.find(a => a.action === 'type-goal' && !a.disabled)?.key ?? '',
    statusSubmitLabel: goalSubmitLabel(page),
    statusLabel: empty ? '' : (goal?.label ?? GOAL_HEADING),
    statusMark: empty ? '' : (goal?.mark?.mark ?? ''),
    statusMarkColor: !empty && goal?.mark ? toneColor(goal.mark.tone) : toneColor(),
    statusHasGoal: !empty && goal !== null,
    statusIsMet: !empty && (goal?.isMet ?? false),
    statusTitle: empty ? empty.title : (goal?.text ?? NO_GOAL_TEXT),
    statusDetail: empty ? (empty.hint ?? '') : '',
    ...segmentsOf(empty ? null : (goal?.bar ?? null)),
    statusNotes: empty
      ? []
      : goalNotes(goal).map(n => ({ kind: n.kind, text: n.kind === 'was' ? WAS_PREFIX + n.text : n.text })),
    statusHeadingActions,
    statusActions: statusHeadingActions,
    statusRows: empty ? [] : rows,
  }
  return { ...projection, statusVersion: renderVersion(projection) }
}

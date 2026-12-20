import { Icon } from './row-actions'
import type { MilestoneRow } from '../../core/view/status-goal-page'
import type { StatusRow } from '../../core/view/status-page'
import { doneFoldRows } from '../../core/view/status-folds'
import { padsWithoutLeaving } from '../../core/view/leave-hold'
import { isSpacedAbove, LATER_TEXT, workJoints } from '../../core/view/status-path'
import type { WorkJoint } from '../../core/view/status-path'
import { closingFolds, drawnRows, entering, tabState } from './tab-state'
import { clickFold, foldMotion, toggleStatusFold } from './tab-fold-all'
import { goalLineMotion, laterMotion, metFoldMotion } from './tab-status-steps'
import { connectorClass, connectorMotion, lineMotion } from './tab-line-steps'
import type { ConnectorMotion } from './tab-line-steps'
import type { DrawnStatus } from './tab-status-steps'
import { earlierPresses, rowPads, StatusLine } from './tab-status-line'
import { MilestoneLine } from './tab-status-milestone'
import type { RowPad } from './tab-status-line'
import { isParentFolded } from './tab-status-fold'
import {
  isOneLineMilestone,
  milestoneGroupPadBelow,
  milestonePadPt,
  milestoneRowPads,
  milestoneSpacePt,
} from '../../core/view/status-gaps'

/**
 * How the column beside a work row moves: `above` the row's arm, or along the whole row where it has none, and `below`
 * a tee's arm, where the column runs on to the rows after it.
 */
type ColumnMotion = { above: ConnectorMotion; below: ConnectorMotion }

/**
 * How the column beside each work row moves. A part of the column joins the arms of the rows after it, so it enters or
 * leaves only when all of those rows do, and a part between two rows that stay never fades.
 */
function columnMotions(rows: StatusRow[], joints: (WorkJoint | undefined)[]): ColumnMotion[] {
  const armsFrom = (n: number) => rows.flatMap((r, k) => (k >= n && joints[k]?.arm ? [goalLineMotion(r.id)] : []))

  return rows.map((_, n) => {
    const below = connectorMotion(armsFrom(n + 1))

    return { above: joints[n]?.arm ? connectorMotion(armsFrom(n)) : below, below }
  })
}

/** The motion keys of the rows drawn under the row at `n`: the rows after it that sit deeper, leaving rows too. */
export function rowsUnder(rows: StatusRow[], n: number, motion: (id: string) => string): string[] {
  const depth = rows[n]?.depth ?? 0
  const under: string[] = []
  for (const r of rows.slice(n + 1)) {
    if (r.depth <= depth) break
    under.push(motion(r.id))
  }

  return under
}

/**
 * A work row in its joint with the column under its milestone's mark, as `workJoints` places it. A tee draws the column
 * below its arm on its own, so that part can fade with the rows after it while the part above stays.
 */
function JointedLine({
  row,
  joint,
  motion,
  under,
  column,
  pad,
}: {
  row: StatusRow
  joint: WorkJoint | undefined
  motion?: string
  under?: string[]
  column?: ColumnMotion
  pad: RowPad | undefined
}) {
  const line = <StatusLine row={row} motion={motion} under={under} pad={pad} />
  if (!joint) return line
  const own = motion ? connectorMotion([motion]) : null
  const isTee = joint.arm === 'tee' && joint.beside === 'connector'
  const columnMotion = joint.arm === 'elbow' ? own : joint.beside === 'connector' ? (column?.above ?? null) : null
  const classes = [
    'work-joint',
    own ? `arm-${own}` : '',
    connectorClass(columnMotion),
    joint.arm ? `arm-${joint.arm}` : '',
    joint.beside === 'connector' ? 'beside-connector' : '',
  ]

  return (
    <div class={classes.filter(Boolean).join(' ')} style={pad}>
      {line}
      {isTee ? <span class={['joint-below', connectorClass(column?.below ?? null)].filter(Boolean).join(' ')} /> : null}
    </div>
  )
}

/** A milestone and the rows drawn under it, as `stepStatus` steps them, with rows still leaving in their places. */
type MilestoneGroupLines = { m: MilestoneRow; rows: StatusRow[] }

export function milestoneGroups(lines: DrawnStatus['goal']): MilestoneGroupLines[] {
  const groups: MilestoneGroupLines[] = []
  for (const l of lines) {
    if ('milestone' in l) groups.push({ m: l.milestone, rows: [] })
    else groups.at(-1)?.rows.push(l.row)
  }

  return groups
}

/** How the connector under a done milestone moves while its fold opens or shuts, as its list fades with it. */
function foldConnectorMotion(fold: string | null, motion: string): ConnectorMotion {
  if (fold === null) return null
  if (tabState.ui.statusUnfolded.includes(fold)) return entering.has(`closed-${motion}`) ? 'entering' : null

  return closingFolds.has(motion) ? 'leaving' : null
}

/** The rows a milestone's group draws: its work, or a done milestone's work while its fold is open or closing. */
function shownRows({ m, rows }: MilestoneGroupLines) {
  const fold = m.foldId
  const motion = fold === null ? null : foldMotion(fold)
  const isFoldShown =
    motion !== null && fold !== null && (tabState.ui.statusUnfolded.includes(fold) || closingFolds.has(motion))
  const shown =
    motion === null
      ? rows
      : isFoldShown && fold !== null
        ? doneFoldRows({ id: fold, depth: 0, rows: m.rows }, earlierPresses)
        : []

  return { fold, motion, isFoldShown, shown }
}

/** Whether the row drawn under the motion key `key` gives is leaving. */
export const isLeavingLine = (key: (id: string) => string) => (row: StatusRow) =>
  drawnRows.get(key(row.id))?.track.state === 'leaving'

/**
 * The padding under a group once the rows that leave it have gone, so a space computed from it, such as the space above
 * the next milestone, moves as they leave rather than after they are dropped.
 */
export function padBelowStaying(group: MilestoneGroupLines): number {
  const { motion, shown } = shownRows(group)
  const isFoldShutting = motion !== null && closingFolds.has(motion)
  const isLeaving = isLeavingLine(goalLineMotion)
  const staying = isFoldShutting ? [] : shown.filter(r => !isLeaving(r))

  return milestoneGroupPadBelow(group.m, staying)
}

/** A group's inline spacing: its space above when it stands apart, and the next group's, which its path line crosses. */
function groupStyle(next: MilestoneRow | undefined, space: number | null, nextSpace: number | null) {
  return {
    ...(next ? { '--next-row-pad': `${milestonePadPt(next)}px` } : {}),
    ...(space === null ? {} : { '--space-size': `${space}px` }),
    ...(nextSpace === null ? {} : { '--next-space': `${nextSpace}px` }),
  }
}

function MilestoneGroup({
  group,
  next,
  isSpaced,
  motion: groupMotion,
  isGapUnder,
  space,
  nextSpace,
}: {
  group: MilestoneGroupLines
  next: MilestoneRow | undefined
  isSpaced: boolean
  motion: ConnectorMotion
  isGapUnder: boolean
  space: number | null
  nextSpace: number | null
}) {
  const { m, rows } = group
  const { fold, motion, isFoldShown, shown } = shownRows(group)
  const joints = workJoints(shown, m.line)
  const columns = columnMotions(rows, joints)
  const isLeaving = isLeavingLine(goalLineMotion)
  const pads = rowPads(
    shown,
    padsWithoutLeaving(shown, isLeaving, rs => milestoneRowPads(m, rs)),
    isLeaving,
  )
  const connectorState =
    motion === null ? connectorMotion(rows.map(r => goalLineMotion(r.id))) : foldConnectorMotion(fold, motion)
  const connector = shown.length > 0 && m.line === null ? { motion: connectorState } : null
  const classes = [
    'milestone-group',
    isOneLineMilestone(m) ? '' : 'long',
    isSpaced ? 'spaced' : '',
    m.line ? `path-${m.line}` : '',
    m.line && isGapUnder ? 'gap-under' : '',
    m.line ? connectorClass(groupMotion) : '',
  ]

  return (
    <div
      class={classes.filter(Boolean).join(' ')}
      style={groupStyle(next, space, nextSpace)}
      {...(groupMotion ? { 'data-step': groupMotion } : {})}
    >
      {motion === null ? (
        <>
          <MilestoneLine m={m} motion={goalLineMotion(m.id)} connector={connector} />
          {rows.map((r, n) => (
            <JointedLine
              key={r.id}
              row={r}
              joint={joints[n]}
              motion={goalLineMotion(r.id)}
              under={rowsUnder(rows, n, goalLineMotion)}
              column={columns[n]}
              pad={pads[n]}
            />
          ))}
        </>
      ) : (
        <div class="fold-block" {...lineMotion(goalLineMotion(m.id))}>
          <MilestoneLine m={m} connector={connector} />
          {isFoldShown ? (
            <div class="fold-rows" data-motion={`closed-${motion}`}>
              {shown.map((r, n) => (
                <JointedLine key={r.id} row={r} joint={joints[n]} pad={pads[n]} />
              ))}
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}

/** The Later label's inline spacing: the padding of the group above it and of the milestone under it. */
function laterStyle(above: MilestoneGroupLines | undefined, m: MilestoneRow) {
  return {
    '--row-below-pad': `${milestonePadPt(m)}px`,
    ...(above ? { '--row-above-pad': `${padBelowStaying(above)}px` } : {}),
  }
}

export function MilestoneList({
  lines,
  later,
  isAtText,
}: {
  lines: DrawnStatus['goal']
  later: DrawnStatus['later']
  isAtText: boolean
}) {
  const isUnfolded = (id: string) => tabState.ui.statusUnfolded.includes(id)
  const groups = milestoneGroups(lines)
  const milestones = groups.map(g => g.m)
  const spaces = groups.map((g, n) => {
    const above = groups[n - 1]
    return above ? milestoneSpacePt(padBelowStaying(above), g.m) : null
  })

  return (
    <div class={isAtText ? 'list milestones at-text' : 'list milestones'}>
      {groups.flatMap((group, n) => [
        ...(later.some(l => l.id === group.m.id)
          ? [
              <div
                key={laterMotion(group.m.id)}
                class="row part-line"
                style={laterStyle(groups[n - 1], group.m)}
                {...lineMotion(laterMotion(group.m.id))}
              >
                <div class="part-rule">{LATER_TEXT}</div>
              </div>,
            ]
          : []),
        <MilestoneGroup
          key={group.m.id}
          group={group}
          next={milestones[n + 1]}
          isSpaced={n > 0 && !group.m.startsLater && isSpacedAbove(milestones, n, isUnfolded, isParentFolded)}
          motion={connectorMotion([goalLineMotion(group.m.id)])}
          isGapUnder={isSpacedAbove(milestones, n + 1, isUnfolded, isParentFolded) && n + 1 < milestones.length}
          space={spaces[n] ?? null}
          nextSpace={spaces[n + 1] ?? null}
        />,
      ])}
    </div>
  )
}

/**
 * The line a met goal's milestones fold into, at the text column, as a done milestone folded to its name draws. The
 * milestones it opens to draw in the goal's list, each growing in and leaving as a stepped line does.
 */
export function MilestonesFold({ line: { id, fold } }: { line: DrawnStatus['fold'][number] }) {
  return (
    <div class="milestones-fold" {...lineMotion(metFoldMotion(id))}>
      <button
        type="button"
        class="fold milestone-fold"
        onClick={e => clickFold(e, tabState.ui.statusUnfolded.includes(fold.id), () => toggleStatusFold(fold.id))}
      >
        {fold.text}
        <Icon name={tabState.ui.statusUnfolded.includes(fold.id) ? 'down' : 'right'} />
      </button>
    </div>
  )
}

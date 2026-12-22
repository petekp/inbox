import type { MilestoneRow } from '../../core/view/status-goal-page'
import type { StatusRow } from '../../core/view/status-page'
import { padsWithoutLeaving } from '../../core/view/leave-hold'
import { isSpacedAbove, LATER_TEXT, workJoints } from '../../core/view/status-path'
import type { WorkJoint } from '../../core/view/status-path'
import { goalLineMotion, laterMotion, metLineMotion } from './tab-status-steps'
import { connectorClass, connectorMotion, isLeavingLine, lineMotion, rowsUnder } from './tab-line-steps'
import type { ConnectorMotion } from './tab-line-steps'
import type { DrawnStatus } from './tab-status-steps'
import { rowPads, StatusLine } from './tab-status-line'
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

/**
 * The padding under a group once the rows that leave it have gone, so a space computed from it, such as the space above
 * the next milestone, moves as they leave rather than after they are dropped.
 */
export function padBelowStaying(group: MilestoneGroupLines): number {
  const isLeaving = isLeavingLine(goalLineMotion)
  const staying = group.rows.filter(r => !isLeaving(r))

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
  const joints = workJoints(rows, m.line)
  const columns = columnMotions(rows, joints)
  const isLeaving = isLeavingLine(goalLineMotion)
  const pads = rowPads(
    rows,
    padsWithoutLeaving(rows, isLeaving, rs => milestoneRowPads(m, rs)),
    isLeaving,
  )
  const connector =
    rows.length > 0 && m.line === null ? { motion: connectorMotion(rows.map(r => goalLineMotion(r.id))) } : null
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

export function MilestoneList({ lines, later }: { lines: DrawnStatus['goal']; later: DrawnStatus['later'] }) {
  const groups = milestoneGroups(lines)
  const milestones = groups.map(g => g.m)
  const spaces = groups.map((g, n) => {
    const above = groups[n - 1]
    return above ? milestoneSpacePt(padBelowStaying(above), g.m) : null
  })

  return (
    <div class="list milestones">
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
          isSpaced={n > 0 && !group.m.startsLater && isSpacedAbove(milestones, n, isParentFolded)}
          motion={connectorMotion([goalLineMotion(group.m.id)])}
          isGapUnder={isSpacedAbove(milestones, n + 1, isParentFolded) && n + 1 < milestones.length}
          space={spaces[n] ?? null}
          nextSpace={spaces[n + 1] ?? null}
        />,
      ])}
    </div>
  )
}

/** The line that names a met goal's milestones, at the text column under its text. */
export function MilestonesLine({ line }: { line: DrawnStatus['milestonesLine'][number] }) {
  return (
    <div class="milestones-line muted" {...lineMotion(metLineMotion(line.id))}>
      {line.text}
    </div>
  )
}

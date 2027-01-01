import type { Precondition } from '../../core/domain/preconditions'
import { summaryAgeAt } from '../../core/view/feedback'
import { ROW_COPY } from '../../core/view/rows'
import { NEEDS_YOU_NOW } from '../../core/view/scoped-groups'
import { scopedAskId } from '../../core/view/scoped-plan'
import { API_ERROR_STOPS, resumeAllPress } from '../../core/view/scoped-resume'
import type { ScopedAskRow } from '../../core/view/scoped-view'
import type { ScopedAskGroup } from '../../core/view/scoped-groups'
import { button, type Block } from './blocks'
import type { ScopedDrawResult, ScopedReplyTarget } from './draw-scoped'
import { askRowBlock } from './draw-scoped-ask'
import type { PageRows } from './draw-scoped-rows'
import { scopedSettledBlock } from './draw-scoped-settled'
import { RESUME_ALL_ID, resumeHeadingOf, type ResumeAllDraw } from './resume-all'
import type { RowClock } from './row-clock'
import type { RowSession } from './row-inputs'

/** Adds what a reply typed on `row` is sent with, for a question or a task. */
export function addReplyTarget(
  targets: Map<string, ScopedReplyTarget>,
  row: ScopedAskRow,
  entry: RowSession | undefined,
): void {
  if (row.ask.kind !== 'question' && row.ask.kind !== 'task') return
  const blockId = scopedAskId(row)
  const version = row.ask.rowVersion ?? entry?.view?.drawnVersions.rows[row.ask.id]
  const preconditions: Precondition[] = version ? [{ kind: 'row-version', row: row.ask.id, version }] : []
  targets.set(blockId, {
    blockId,
    sessionKey: row.sessionKey,
    rowId: row.ask.id,
    preconditions,
    label: ROW_COPY.send,
  })
}

/**
 * The heading of an ask group, with how many of its rows wait. That of the stopped turns has Resume all, and says what
 * it would send now and whether the result of its last press shows. Its button or result says how many instead of the
 * heading. `stops` is what Resume all continues.
 */
export function askGroupHeading(
  group: ScopedAskGroup,
  draw: ResumeAllDraw | undefined,
  clock: RowClock,
  stops: readonly ScopedAskRow[] = group.rows,
): { block: Extract<Block, { kind: 'heading' }>; resumeAll: ScopedDrawResult['resumeAll'] } {
  const openCount = group.rows.filter(r => !r.settled).length
  const heading = group.id === API_ERROR_STOPS.id && draw ? resumeHeadingOf(stops, draw, clock) : null
  const resume = heading?.button
  const isCountInButton = Boolean(resume || heading?.result)
  const offered = resume && !resume.isOut ? resumeAllPress(stops, resume.sessionKeys) : null

  return {
    block: {
      kind: 'heading',
      id: `scoped-group-${group.id}`,
      text: group.title,
      count: isCountInButton ? null : openCount || null,
      mark: null,
      buttons: resume
        ? [{ ...button(RESUME_ALL_ID, resume.label, 'normal'), isOut: resume.isOut, labels: resume.labels }]
        : [],
      ...(heading?.result ? { result: heading.result } : {}),
      isLabel: !group.urgent,
      isNameCut: true,
    },
    resumeAll: heading ? { offered, isResultShown: heading.isResultShown } : undefined,
  }
}

/**
 * Each of `groups` under its heading. `now` are the blocks that end the "Needs you now" group, which its heading counts.
 */
export function askGroupBlocks(
  groups: readonly ScopedAskGroup[],
  o: PageRows,
  {
    resumeAll,
    apiErrorStops,
    now = [],
  }: { resumeAll?: ResumeAllDraw; apiErrorStops?: readonly ScopedAskRow[]; now?: Block[] },
): Pick<ScopedDrawResult, 'blocks' | 'resumeAll'> {
  const rowBlock = (row: ScopedAskRow, group: ScopedAskGroup): Block => {
    if (row.settled) return scopedSettledBlock(row, row.settled, o)
    const entry = o.lookup(row.sessionKey)
    addReplyTarget(o.replyTargets, row, entry)

    return askRowBlock(row, {
      ui: o.ui,
      isSelected: scopedAskId(row) === o.ui.selectedKey,
      actions: o.actions,
      entry,
      opens: row.sessionKey,
      age: o.clock.ageOf(summaryAgeAt(row.ask)),
      context: row.goal,
      group,
    })
  }
  const drawn = groups.map(group => {
    const { block, resumeAll: resume } = askGroupHeading(group, resumeAll, o.clock, apiErrorStops)
    const after = group.id === NEEDS_YOU_NOW.id ? now : []
    const count = (block.count ?? 0) + after.length
    const opens = group.sessionKey ? { opens: group.sessionKey } : {}

    return {
      blocks: [{ ...block, ...opens, count: count || null }, ...group.rows.map(row => rowBlock(row, group)), ...after],
      resume,
    }
  })

  return { blocks: drawn.flatMap(d => d.blocks), resumeAll: drawn.find(d => d.resume !== undefined)?.resume }
}

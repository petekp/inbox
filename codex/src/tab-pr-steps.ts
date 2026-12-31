import { prMarkId } from '../../core/view/pr-rows'
import type { PrAction } from '../../core/view/pr-press'
import type { SettledState } from '../../core/view/rows'
import { earliestOf } from '../../core/view/timing'
import type { TabView as View } from './core'
import { drawsFormLeft, drawsPanel, enteredByPress, stepRow, withLeaving } from '../../core/view/row-motion'
import type { RowTarget, RowTrack } from '../../core/view/row-motion'
import { tabState, drawnRows } from './tab-state'
import { isPressedRow, isUndoing, sendingSince } from './tab-press'
import type { Row } from './tab-state'
import { drawsAtRest } from './tab-sight'
import { openRowId } from './tab-ui'
import { prPlan } from './tab-rows'
import type { PrBlockPlan } from './tab-rows'
import { prLastLine } from './tab-pr-lines'
import type { PressLine } from './tab-pr-lines'
import { keepPanelLines, stepPanelLines } from './tab-panel-lines'
import { keepUndoLine, stepUndoLine } from './tab-undo-line'

export const PR_GROUPS = ['threads', 'checks', 'cancelled'] as const
export type PrGroup = (typeof PR_GROUPS)[number]

/**
 * A PR block as the tab draws it. `drawn` holds each group's rows, with the rows still leaving in the places they
 * had, or null once the group and its title are gone. `line` is the press line under the block's buttons, which
 * shows its last text while it leaves. `wasOpen` is the block as the last draw drew it open, which a settling or
 * leaving block still draws, inert, while its height shrinks over it. `leftSettled` is the settled form an Undo takes the
 * block from, which draws over the open block as it fades out. `isLeaving` is a block the view no longer lists.
 */
export type DrawnPrBlock = PrBlockPlan & {
  drawn: Record<PrGroup, Row[] | null>
  line: PressLine | null
  wasOpen: OpenPrBlock | null
  leftSettled: SettledState | null
  isLeaving: boolean
}

/**
 * An open block's drawing, with the track each of its rows had, so it can be drawn again once its rows are not
 * stepped. A row still moving keeps that move's form, and its element finishes the move.
 */
export type OpenPrBlock = { block: DrawnPrBlock; tracks: Map<string, RowTrack> }

/**
 * The PRs tab as the tab draws it: its blocks, the rows the view lists, the open row, and Clear merged and closed, which
 * keeps its last actions while it leaves.
 */
export type DrawnPrs = {
  blocks: DrawnPrBlock[]
  rows: Row[]
  openId: string | undefined
  clear: PrAction[] | null
}

/** What a block that is not settling, coming back or leaving draws of those moves. */
const AT_REST = { wasOpen: null, leftSettled: null, isLeaving: false }

export const prBlockMotion = (blockId: string) => `block-${blockId}`
export const prGroupMotion = (blockId: string, group: PrGroup) => `group-${blockId}-${group}`
export const prLineMotion = (blockId: string) => `line-${blockId}`
export const PR_CLEAR_MOTION = 'pr-clear'

/**
 * Steps every PR block, row, group and press line the PRs tab draws through the row states, as `stepLists` does for
 * the rows of the other tabs. A block moves as a row does: open while the view lists it open, settling to its settled
 * line when it is dismissed, opening again on Undo, and leaving from its place once the view no longer lists it. A
 * row the view no longer lists leaves from its place, and its group, title and all, leaves with its last row. A
 * block's press line and the tab's own buttons grow in when they show after the last draw drew the tab, and so does a
 * block. A press line a press on its block brings shows faint at once (`enteredByPress`).
 */
export function stepPrs(v: View, now: number, changed: Set<string>, kept: Set<string>): DrawnPrs {
  const { blocks, rows } = prPlan(v)
  const openId = openRowId('prs')
  const listed = new Set(rows.map(r => r.id))
  const last = tabState.lastPrs
  const step = (id: string, target: RowTarget, isNew = false, isPressed = false): RowTrack | null => {
    const before = drawnRows.get(id)
    const stepped = stepRow(before?.track, target, now, isNew, drawsAtRest())
    const track = isPressed ? enteredByPress(stepped, now) : stepped
    if (!track) return null
    if (track !== before?.track) changed.add(id)
    drawnRows.set(id, { track })
    kept.add(id)
    return track
  }
  const stepOpen = (b: PrBlockPlan, id: string): DrawnPrBlock => {
    const lastBlock = last?.blocks.find(x => prMarkId(x.pr.ref) === id)
    const drawn: Record<PrGroup, Row[] | null> = { threads: null, checks: null, cancelled: null }
    for (const group of PR_GROUPS) {
      const entries = withLeaving(
        b[group],
        lastBlock?.drawn[group] ?? [],
        r => r.id,
        r => !listed.has(r.id) && drawnRows.has(r.id),
      )
      const shown = entries.filter(r => step(r.id, !listed.has(r.id) ? 'gone' : r.id === openId ? 'open' : 'closed'))
      for (const r of shown) {
        const track = drawnRows.get(r.id)?.track
        if (track && drawsPanel(track)) stepPanelLines(r, undefined, now, changed, kept)
      }
      drawn[group] = step(prGroupMotion(id, group), b[group].length > 0 ? 'closed' : 'gone') ? shown : null
    }
    const line = prLastLine(v, b.pr)
    const isLineShown =
      step(prLineMotion(id), line ? 'closed' : 'gone', lastBlock !== undefined, isPressedRow(id)) !== null

    return { ...b, drawn, line: isLineShown ? (line ?? lastBlock?.line ?? null) : null, ...AT_REST }
  }
  const listedBlocks = new Set(blocks.map(b => prMarkId(b.pr.ref)))
  const blockId = (b: PrBlockPlan) => prMarkId(b.pr.ref)
  const entries = withLeaving<PrBlockPlan>(blocks, last?.blocks ?? [], blockId, b =>
    drawnRows.has(prBlockMotion(blockId(b))),
  )
  const drawnBlocks = entries.flatMap((b): DrawnPrBlock[] => {
    const id = prMarkId(b.pr.ref)
    const motion = prBlockMotion(id)
    const wasOpen = drawnRows.get(motion)?.openBlock
    const target: RowTarget = !listedBlocks.has(id)
      ? 'gone'
      : b.state.is === 'open'
        ? 'open'
        : isUndoing(id)
          ? 'undoing'
          : 'settled'
    const isNew = last !== null && !last.blocks.some(x => prMarkId(x.pr.ref) === id)
    const track = step(motion, target, isNew)
    if (!track) return []
    if (target === 'open') {
      const leavesSettled = track.leavesSettled === true && drawsFormLeft(track, now)
      const before = leavesSettled ? last?.blocks.find(x => prMarkId(x.pr.ref) === id) : undefined
      const leftSettled = before?.state.is === 'settled' ? before.state : (before?.leftSettled ?? null)
      const block = { ...stepOpen(b, id), leftSettled }
      const tracks = new Map(PR_GROUPS.flatMap(g => block.drawn[g] ?? []).map(r => [r.id, drawnRows.get(r.id)!.track]))
      drawnRows.set(motion, { track, openBlock: { block, tracks } })
      return [block]
    }
    if (track.hasOpenForm && wasOpen) {
      drawnRows.set(motion, { track, openBlock: wasOpen })
      for (const r of PR_GROUPS.flatMap(g => wasOpen.block.drawn[g] ?? [])) keepPanelLines(r.id, kept)
    }
    if (target === 'gone') keepUndoLine(id, kept)
    else if (b.state.is === 'settled') {
      const wasSettled = last?.blocks.some(x => prMarkId(x.pr.ref) === id && x.state.is === 'settled') === true
      stepUndoLine(id, b.state, wasSettled, earliestOf([v.prs.pressOutSince, sendingSince()]), now, changed, kept)
    }
    const empty = { threads: null, checks: null, cancelled: null }

    const formLeft = track.hasOpenForm ? (wasOpen ?? null) : null

    return [{ ...b, drawn: empty, line: null, ...AT_REST, wasOpen: formLeft, isLeaving: target === 'gone' }]
  })
  const clear = v.prs.clear.length > 0 ? v.prs.clear : (last?.clear ?? [])
  const isClearShown = step(PR_CLEAR_MOTION, v.prs.clear.length > 0 ? 'closed' : 'gone', last !== null)

  return { blocks: drawnBlocks, rows, openId, clear: isClearShown ? clear : null }
}

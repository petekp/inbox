import { prMarkId } from '../../core/view/pr-rows'
import type { PrAction } from '../../core/view/pr-press'
import type { TabView as View } from './core'
import { drawsPanel, stepRow, withLeaving } from '../../core/view/row-motion'
import type { RowTarget, RowTrack } from '../../core/view/row-motion'
import { tabState, drawnRows, closingFolds } from './tab-state'
import { isUndoing } from './tab-press'
import type { Row } from './tab-state'
import { reducedMotion } from './tab-motion'
import { openRowId } from './tab-ui'
import { prPlan } from './tab-rows'
import type { PrBlockPlan } from './tab-rows'
import { prLastLine } from './tab-pr-lines'
import type { PressLine } from './tab-pr-lines'
import { keepPanelLines, stepPanelLines } from './tab-panel-lines'
import { stepLines } from './tab-line-steps'
import { closedShown } from '../../core/view/rows'
import { closedLineView } from '../../core/view/closed-line'
import type { ClosedLineView } from '../../core/view/closed-line'
import { drawnPrIds } from '../../core/view/pr-closed'

export const PR_GROUPS = ['threads', 'checks', 'cancelled'] as const
export type PrGroup = (typeof PR_GROUPS)[number]

/**
 * A PR block as the tab draws it. `drawn` holds each group's rows, with the rows still leaving in the places they
 * had, or null once the group and its title are gone. `line` is the press line under the block's buttons, which
 * shows its last text while it leaves. `wasOpen` is the block as the last draw drew it open, which a settling or
 * leaving block still draws, inert, while its height shrinks over it.
 */
export type DrawnPrBlock = PrBlockPlan & {
  drawn: Record<PrGroup, Row[] | null>
  line: PressLine | null
  wasOpen: OpenPrBlock | null
}

/**
 * An open block's drawing, with the track each of its rows had, so it can be drawn again once its rows are not
 * stepped. A row still moving keeps that move's form, and its element finishes the move.
 */
export type OpenPrBlock = { block: DrawnPrBlock; tracks: Map<string, RowTrack> }

/**
 * The PRs tab as the tab draws it: its blocks, the rows the view lists, the open row, Clear merged and closed, which
 * keeps its last actions while it leaves, and the lines of its Closed list while its fold is open, the lines still
 * leaving among them, or null while the list is not drawn.
 */
export type DrawnPrs = {
  blocks: DrawnPrBlock[]
  rows: Row[]
  openId: string | undefined
  clear: PrAction[] | null
  closed: ClosedLineView[] | null
}

export const prBlockMotion = (blockId: string) => `block-${blockId}`
export const prGroupMotion = (blockId: string, group: PrGroup) => `group-${blockId}-${group}`
export const prLineMotion = (blockId: string) => `line-${blockId}`
export const PR_CLEAR_MOTION = 'pr-clear'
export const prClosedMotion = (lineId: string) => `pr-closed-${lineId}`

/**
 * Steps every PR block, row, group and press line the PRs tab draws through the row states, as `stepLists` does for
 * the rows of the other tabs. A block moves as a row does: open while the view lists it open, settling to its settled
 * line when it is dismissed, opening again on Undo, and leaving from its place once the view no longer lists it. A
 * row the view no longer lists leaves from its place, and its group, title and all, leaves with its last row. A
 * block's press line and the tab's own buttons grow in when they show after the last draw drew the tab, and so does a
 * block. A line of the open Closed list moves as a line does: it grows in when it joins the list, and leaves from its
 * place when it goes, as when Reopen brings its PR back as a block.
 */
export function stepPrs(v: View, now: number, changed: Set<string>, kept: Set<string>): DrawnPrs {
  const { blocks, rows } = prPlan(v)
  const openId = openRowId('prs')
  const listed = new Set(rows.map(r => r.id))
  const last = tabState.lastPrs
  const step = (id: string, target: RowTarget, isNew = false): RowTrack | null => {
    const before = drawnRows.get(id)
    const track = stepRow(before?.track, target, now, isNew, reducedMotion.matches)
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
    const isLineShown = step(prLineMotion(id), line ? 'closed' : 'gone', lastBlock !== undefined) !== null

    return { ...b, drawn, line: isLineShown ? (line ?? lastBlock?.line ?? null) : null, wasOpen: null }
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
      const block = stepOpen(b, id)
      const tracks = new Map(PR_GROUPS.flatMap(g => block.drawn[g] ?? []).map(r => [r.id, drawnRows.get(r.id)!.track]))
      drawnRows.set(motion, { track, openBlock: { block, tracks } })
      return [block]
    }
    if (track.hasOpenForm && wasOpen) {
      drawnRows.set(motion, { track, openBlock: wasOpen })
      for (const r of PR_GROUPS.flatMap(g => wasOpen.block.drawn[g] ?? [])) keepPanelLines(r.id, kept)
    }
    const empty = { threads: null, checks: null, cancelled: null }

    return [{ ...b, drawn: empty, line: null, wasOpen: track.hasOpenForm ? (wasOpen ?? null) : null }]
  })
  const clear = v.prs.clear.length > 0 ? v.prs.clear : (last?.clear ?? [])
  const isClearShown = step(PR_CLEAR_MOTION, v.prs.clear.length > 0 ? 'closed' : 'gone', last !== null)
  const isClosedListed = tabState.ui.unfolded.includes('pr') || closingFolds.has('pr')
  const closedLines = closedShown(v.prs.closed, drawnPrIds(drawnBlocks), tabState.ui.closedAll.includes('pr')).map(d =>
    closedLineView(d),
  )
  const closed = isClosedListed
    ? stepLines(closedLines, last?.closed ?? undefined, prClosedMotion, now, changed, kept)
    : null

  return { blocks: drawnBlocks, rows, openId, clear: isClearShown ? clear : null, closed }
}

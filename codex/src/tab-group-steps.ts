import { NEEDS_YOU_GROUPS } from '../../core/view/rows'
import { entryId } from '../../core/view/action-plan'
import { stepRow } from '../../core/view/row-motion'
import type { ShownTab } from '../../core/view/tabs'
import { drawsAtRest } from './tab-sight'
import { drawnRows, entering } from './tab-state'
import type { Entry, Lists } from './tab-state'

type RowGroup = { kind: string; entries: Entry[] }

export const groupMotion = (kind: string) => `rows-${kind}`

/** The class of a group's section while it comes or goes, which fades the line between it and the next group. */
export function groupClass(kind: string): 'entering' | 'leaving' | undefined {
  const state = drawnRows.get(groupMotion(kind))?.track.state

  return state === 'entering' || state === 'leaving' ? state : undefined
}

function groupsOn(tab: ShownTab, lists: Lists): RowGroup[] {
  if (tab === 'needsYou') return NEEDS_YOU_GROUPS.map(g => ({ kind: g.kind, entries: lists[g.list] }))

  return tab === 'findings' ? lists.findingGroups : []
}

/** Steps group `kind`'s section, title and all, as `stepLists` does a row. */
function stepGroup(kind: string, isListed: boolean, isNew: boolean, now: number, changed: Set<string>) {
  const key = groupMotion(kind)
  const before = drawnRows.get(key)?.track
  const track = stepRow(before, isListed ? 'closed' : 'gone', now, isNew, drawsAtRest())
  if (track === null) drawnRows.delete(key)
  else drawnRows.set(key, { track })
  if (track !== before) changed.add(key)
}

/**
 * Steps the sections of the groups `tab` lists, before their rows step. A group leaves in the draw its last row leaves
 * in, so the two move as one. A group whose rows are all new grows in whole, so its rows do not grow in it on their own.
 */
export function stepGroups(tab: ShownTab, lists: Lists, now: number, changed: Set<string>, kept: Set<string>) {
  for (const { kind, entries } of groupsOn(tab, lists)) {
    const ids = entries.map(entryId)
    const isDrawn = drawnRows.has(groupMotion(kind))
    const isNew = !isDrawn && ids.length > 0 && ids.every(id => entering.has(id))
    if (isNew) for (const id of ids) entering.delete(id)
    stepGroup(kind, ids.length > 0, isNew, now, changed)
    kept.add(groupMotion(kind))
  }
}

/** The finding groups with the rows `lists.findings` draws, those leaving included. */
export const drawnFindingGroups = (lists: Lists): Lists['findingGroups'] =>
  lists.findingGroups.map(g => ({
    ...g,
    entries: lists.findings.filter(x => ('row' in x ? x.row.kind : x.settled.finding?.kind) === g.kind),
  }))

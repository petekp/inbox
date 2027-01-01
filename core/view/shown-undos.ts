import type { Tab } from '../../types'
import type { RowPress } from '../domain/presses'
import { askEntries } from './action-plan'
import type { DrawnEntry, DrawnLists } from './action-plan'
import { isCancelOffered } from './held-cancel'
import type { PrPress } from './pr-press'
import { prMarkId } from './pr-rows'
import type { DrawnPr } from './pr-views'
import type { SessionView } from './session-view'

export type ShownUndo = { press: RowPress | PrPress; at: number }

/** The Undo the undo key presses: the one of the shown tab's Undos whose row closed last. */
export function latestUndo<U extends { at: number }>(undos: readonly U[]): U | null {
  return undos.reduce<U | null>((latest, u) => (latest === null || u.at >= latest.at ? u : latest), null)
}

/** The Undos a row tab draws: one on each settled row or PR that still offers it, and Cancel on a PR's held message. */
export function tabUndos(
  tab: Tab,
  lists: DrawnLists<unknown>,
  prs: readonly DrawnPr[],
  lastActions: SessionView['lastActions'],
  now: number,
): ShownUndo[] {
  return tab === 'prs'
    ? prUndos(prs, lastActions, now)
    : listUndos(tab === 'needsYou' ? askEntries(lists) : lists.findings)
}

function listUndos(entries: readonly DrawnEntry<unknown>[]): ShownUndo[] {
  return entries.flatMap(x => {
    const undo = 'settled' in x ? x.settled.actions.find(a => a.press.action === 'undo') : undefined
    return undo && 'settled' in x ? [{ press: undo.press, at: x.state.at }] : []
  })
}

export function prUndos(prs: readonly DrawnPr[], lastActions: SessionView['lastActions'], now: number): ShownUndo[] {
  return prs.flatMap(({ pr: { ref }, state }): ShownUndo[] => {
    if (state.is === 'settled') return state.canUndo ? [{ press: { action: 'pr-undo', ref }, at: state.at }] : []
    const id = prMarkId(ref)
    const last = lastActions[id]

    return last && isCancelOffered(last, now) ? [{ press: { action: 'undo', id }, at: last.at }] : []
  })
}

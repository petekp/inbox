import type { PrView } from '../../types'
import { rowVersion, type Precondition } from '../domain/preconditions'
import type { RowPress } from '../domain/presses'
import { isPrPress, type PrPress } from './pr-press'

/** What a press from a view is checked against: each drawn row's version by row id, and each drawn PR's head commit by ref. */
export type DrawnVersions = { rows: Record<string, string>; prHeads: Record<string, string> }

/** The versions of rows `rowIds` in session `s`, and the head commits of `prs` that have one. */
export function drawnVersions(
  s: Parameters<typeof rowVersion>[0],
  rowIds: readonly string[],
  prs: readonly PrView[],
): DrawnVersions {
  return {
    rows: Object.fromEntries(rowIds.map(id => [id, rowVersion(s, id)])),
    prHeads: Object.fromEntries(prs.flatMap(pr => (pr.headSha === undefined ? [] : [[pr.ref, pr.headSha]]))),
  }
}

/**
 * What a press checks when the host applies it, from the view the person pressed it in: a row press, that its row is
 * as drawn, and Merge, that the PR's head is the one drawn. Other PR presses check nothing.
 */
export function drawnPreconditions(view: { drawnVersions: DrawnVersions }, p: RowPress | PrPress): Precondition[] {
  if (isPrPress(p)) {
    const sha = 'ref' in p && p.action === 'pr-merge' ? view.drawnVersions.prHeads[p.ref] : undefined

    return 'ref' in p && sha !== undefined ? [{ kind: 'pr-head-sha', ref: p.ref, sha }] : []
  }
  const version = view.drawnVersions.rows[p.id]

  return version === undefined ? [] : [{ kind: 'row-version', row: p.id, version }]
}

/**
 * Why the press of a look's file must not run, as its row reads it, or null when it may. An answer, a reply and Merge
 * need the check `missingCheck` names, and cannot carry the `result` of a press the look ran itself, since a look
 * runs only opens and copies.
 */
export function pressFileProblem(file: {
  press: RowPress | PrPress
  when?: readonly Precondition[]
  result?: unknown
}): string | null {
  const { action } = file.press
  const isRunByHostOnly = action === 'answer' || action === 'type' || action === 'pr-merge'
  if (isRunByHostOnly && file.result !== undefined)
    return 'This press says the inbox you pressed in already ran it, which only an open or a copy can say. Nothing was sent. Press again.'

  return missingCheck(file.press, file.when ?? [])
}

/**
 * Why a press must not run, as its row reads it, or null when `when` has the check its action needs:
 * an answer or a reply needs its row's version, and Merge needs its PR's head commit.
 */
export function missingCheck(p: RowPress | PrPress, when: readonly Precondition[]): string | null {
  switch (p.action) {
    case 'answer':
    case 'type':
      return when.some(c => c.kind === 'row-version' && c.row === p.id)
        ? null
        : 'This press does not name the version of its row. Nothing was sent. Update the inbox you pressed in, then press again.'
    case 'pr-merge':
      return when.some(c => c.kind === 'pr-head-sha' && c.ref === p.ref)
        ? null
        : 'This press does not name the commit to merge. Nothing was sent. Refresh the PRs tab, then press Merge again.'
    default:
      return null
  }
}

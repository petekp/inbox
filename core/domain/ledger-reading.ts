import type { Closed, Finding, Ledger } from '../../types'

/**
 * A new id in `saved` for each question, task and finding of `rows`, by the id it had in a ledger that counted apart.
 * One whose row is gone gets one too, so nothing kept under its old id reaches the saved row with that id.
 */
export function idsInSaved(saved: Ledger, rows: readonly string[]): Record<string, string> {
  const counted = rows.filter(id => /^[if]\d+$/.test(id))

  return Object.fromEntries(counted.map((id, i) => [id, `${id[0]}${saved.nextId + i}`]))
}

/**
 * The `saved` ledger once its store reads it again, under the turns the session ran `meanwhile`. Of the rows added
 * meanwhile, only those `newIds` names come along, each under its new id. The next update can add the others again.
 */
export function savedReadAgain(saved: Ledger, meanwhile: Ledger, newIds: Record<string, string>): Ledger {
  const added = <Row extends { id: string }>(rows: readonly Row[]): Row[] =>
    rows.flatMap(row => (newIds[row.id] === undefined ? [] : [{ ...row, id: newIds[row.id] ?? row.id }]))
  const later = <Row extends { turn: number }>(row: Row): Row => ({ ...row, turn: saved.turn + row.turn })
  const closed = added(meanwhile.closed).map((c): Closed =>
    c.item ? { ...c, item: later({ ...c.item, id: c.id }) } : c,
  )
  // The items these name have other ids in `saved`, or are not in it.
  const unlinked = <Row extends Finding>({ askedAs: _askedAs, ...row }: Row) =>
    row.reopenedBy === undefined ? row : { ...row, reopenedBy: null }

  return {
    ...saved,
    items: [...saved.items, ...added(meanwhile.items).map(later)],
    closed: [...saved.closed, ...closed],
    findings: [...saved.findings, ...added(meanwhile.findings).map(unlinked)],
    closedFindings: [...saved.closedFindings, ...added(meanwhile.closedFindings).map(unlinked)],
    nextId: saved.nextId + Object.keys(newIds).length,
    turn: saved.turn + meanwhile.turn,
    personTurns: [...saved.personTurns, ...meanwhile.personTurns.map(t => saved.turn + t)],
  }
}

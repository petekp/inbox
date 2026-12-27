import type { Closed, Finding, Ledger } from '../../types'

/** A close can name a row before or after the store recovers. Leave room for a burst of rows in the same millisecond. */
export function withSeparateRowIds(ledger: Ledger, now: number): Ledger {
  const idsPerMillisecond = 1_000

  return { ...ledger, nextId: Math.max(ledger.nextId, Math.trunc(now) * idsPerMillisecond) }
}

/** A hot reload can bring rows from a build that started at one, even while the store could not be read. */
export function idsInSaved(saved: Ledger, rows: readonly string[]): Record<string, string> {
  const counted = rows.filter(id => /^[if]\d+$/.test(id))
  const areSeparate = counted.every(id => Number(id.slice(1)) >= saved.nextId)
  if (areSeparate) return Object.fromEntries(counted.map(id => [id, id]))

  return Object.fromEntries(counted.map((id, i) => [id, `${id[0]}${saved.nextId + i}`]))
}

/**
 * The `saved` ledger once its store reads it again, under the turns the session ran `meanwhile`. Of the rows added
 * meanwhile, only those `newIds` names come along, each with its own id. The next update can add the others again.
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
    nextId: Math.max(saved.nextId + Object.keys(newIds).length, meanwhile.nextId),
    turn: saved.turn + meanwhile.turn,
    personTurns: [...saved.personTurns, ...meanwhile.personTurns.map(t => saved.turn + t)],
  }
}

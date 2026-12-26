import { scopedRowOrigin, type ScopedAskRow, type ScopedFindingRow } from './scoped-view'
import { DOT } from './rows'

/**
 * The line an open row of another session draws above its buttons: "From", then the session's short name, or null where
 * the heading above the row names it, then the session's agent and machine as `scopedRowOrigin` gives them.
 */
export type RowFrom = { name: string | null; origin: string | null }

export const FROM = 'From'

export const rowFrom = (
  row: Pick<ScopedAskRow | ScopedFindingRow, 'shortName' | 'host' | 'shownAgent'>,
  localHost?: string | null,
): RowFrom & { name: string } => ({
  name: row.shortName,
  origin: scopedRowOrigin(row.host, row.shownAgent, localHost),
})

/** The line's words, or null when it has neither a name nor an origin. */
export function rowFromText({ name, origin }: RowFrom): string | null {
  const parts = [name, origin].filter(part => part !== null)

  return parts.length > 0 ? `${FROM} ${parts.join(DOT)}` : null
}

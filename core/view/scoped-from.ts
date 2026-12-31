import { scopedRowOrigin, type ScopedAskRow, type ScopedFindingRow } from './scoped-view'
import { DOT } from './rows'
import type { ScopedGroup } from './scoped-groups'

/**
 * The line an open row of another session draws under its title and description: "From", then the session's name, or null
 * where the heading above the row names it, then the session's agent and machine as `scopedRowOrigin` gives them.
 */
export type RowFrom = { name: string | null; origin: string | null }

export const FROM = 'From'

/**
 * Where `row` came from. It leaves out the name of a session that the heading of the row's `group`, its page, or the
 * project's name `nameAbove` already gives.
 */
export function rowFrom(
  row: Pick<ScopedAskRow | ScopedFindingRow, 'sessionKey' | 'shortName' | 'host' | 'shownAgent'>,
  { group, nameAbove, localHost }: { group?: ScopedGroup; nameAbove?: string; localHost?: string | null } = {},
): RowFrom {
  const isNamedByGroup = group !== undefined && (group.direct === true || group.sessionKey === row.sessionKey)
  const isNamedByProject = nameAbove === row.shortName || nameAbove?.endsWith(`/${row.shortName}`) === true

  return {
    name: isNamedByGroup || isNamedByProject ? null : row.shortName,
    origin: scopedRowOrigin(row.host, row.shownAgent, localHost),
  }
}

/** The line's words, or null when it has neither a name nor an origin. */
export function rowFromText({ name, origin }: RowFrom): string | null {
  const parts = [name, origin].filter(part => part !== null)

  return parts.length > 0 ? `${FROM} ${parts.join(DOT)}` : null
}

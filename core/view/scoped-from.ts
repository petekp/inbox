import { scopedRowOrigin, type ScopedAskRow, type ScopedFindingRow } from './scoped-view'
import { DOT } from './rows'
import type { ScopedGroup } from './scoped-groups'

/**
 * What the line under the title of an open row of another session ends with: the session's name, or null where the
 * heading above the row already gives the name, then the session's agent and machine, with the same dot between each part.
 */
export type RowFrom = { name: string | null; origin: string | null }

/** Whether `line` gives `name` as one of its parts, alone or after its project's owner. */
const isNamedIn = (line: string, name: string): boolean =>
  line.split(DOT).some(part => part === name || part.endsWith(`/${name}`))

/**
 * Where `row` came from, as the end of the line under its title. It leaves out the name of a session that the heading of
 * the row's `group` already gives.
 */
export function rowFrom(
  row: Pick<ScopedAskRow | ScopedFindingRow, 'sessionKey' | 'shortName' | 'host' | 'shownAgent'>,
  { group, localHost }: { group?: ScopedGroup; localHost?: string | null } = {},
): RowFrom {
  const isNamedByGroup = group !== undefined && (group.direct === true || group.sessionKey === row.sessionKey)

  return {
    name: isNamedByGroup ? null : row.shortName,
    origin: scopedRowOrigin(row.host, row.shownAgent, localHost, DOT),
  }
}

/**
 * The parts of that line in order, each after the first led by a dot. `lead` is what the line says first, and `name` is
 * empty where `lead` already gives it. Where the line is too long, `lead` is cut first, then `name`, and `origin` stays
 * whole.
 */
export function fromParts(lead: string | null, from: RowFrom): { lead: string; name: string; origin: string } {
  const name = lead !== null && from.name !== null && isNamedIn(lead, from.name) ? null : from.name
  const after = (isFirst: boolean, text: string | null) => (text === null ? '' : isFirst ? text : `${DOT}${text}`)

  return { lead: lead ?? '', name: after(!lead, name), origin: after(!lead && name === null, from.origin) }
}

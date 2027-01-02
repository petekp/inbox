import { shownMachine, type ScopedAskRow, type ScopedFindingRow } from './scoped-view'
import { DOT } from './rows'
import type { ScopedGroup } from './scoped-groups'

/**
 * What the line under the title of an open row of another session ends with: the session's name, or null where the
 * heading above the row already gives the name, then the session's agent and machine, with the same dot between each part.
 */
export type RowFrom = { name: string | null; agent: string | null; machine: string | null }

export const FROM_NOWHERE: RowFrom = { name: null, agent: null, machine: null }

/**
 * The title of an ask's row, and the line that shows under it open or closed. A pull request's row has what it needs
 * there. A stopped session's has its name as the title and why it stopped there, unless the page gives its name above
 * the row, or the row opens with its name.
 */
export function askLines(
  { ask, stoppedName }: Pick<ScopedAskRow, 'ask' | 'stoppedName'>,
  isNamedElsewhere = false,
): { title: string; under: string | null; isNamedByTitle: boolean } {
  if (stoppedName !== null && !isNamedElsewhere) return { title: stoppedName, under: ask.title, isNamedByTitle: true }

  return { title: ask.title, under: ask.pr ? ask.context : null, isNamedByTitle: false }
}

/** Whether `line` gives `name` as one of its parts, alone or after its project's owner. */
const isNamedIn = (line: string, name: string): boolean =>
  line.split(DOT).some(part => part === name || part.endsWith(`/${name}`))

/**
 * Where `row` came from, as the end of the line under its title. It leaves out the name of a session that the heading of
 * the row's `group` or its own title already gives.
 */
export function rowFrom(
  row: Pick<ScopedAskRow | ScopedFindingRow, 'sessionKey' | 'shortName' | 'host' | 'shownAgent'>,
  {
    group,
    localHost,
    isNamedByTitle = false,
  }: { group?: ScopedGroup; localHost?: string | null; isNamedByTitle?: boolean } = {},
): RowFrom {
  const isNamedByGroup = group !== undefined && (group.direct === true || group.sessionKey === row.sessionKey)

  return {
    name: isNamedByGroup || isNamedByTitle ? null : row.shortName,
    agent: row.shownAgent,
    machine: shownMachine(row.host, localHost),
  }
}

export type FromParts = { lead: string; name: string; agent: string; machine: string }

/**
 * The parts of that line in order, each after the first led by a dot. `lead` is what the line says first, and `name` is
 * empty where `lead` already gives it. `fromLineRoom` says how they share a line too narrow for them.
 */
export function fromParts(lead: string | null, from: RowFrom): FromParts {
  const name = lead !== null && from.name !== null && isNamedIn(lead, from.name) ? null : from.name
  const after = (text: string | null, ...before: (string | null)[]) =>
    text === null ? '' : before.some(Boolean) ? `${DOT}${text}` : text

  return {
    lead: lead ?? '',
    name: after(name, lead),
    agent: after(from.agent, lead, name),
    machine: after(from.machine, lead, name, from.agent),
  }
}

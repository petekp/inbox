import type { SessionStatus, Subject } from '../../types'

/** `all` by the key each one has, in their order. One with no key is left out. */
export function byKey<T>(
  all: readonly T[],
  keyOf: (one: T) => string | null | undefined,
): ReadonlyMap<string, readonly T[]> {
  const groups = new Map<string, T[]>()
  for (const one of all) {
    const key = keyOf(one)
    if (key == null) continue
    const group = groups.get(key)
    if (group === undefined) groups.set(key, [one])
    else group.push(one)
  }

  return groups
}

/** The work of a Status by the id of the milestone it serves, finished and merged work included. */
export type ServingWork = ReadonlyMap<string, readonly Subject[]>

export const servingWork = (o: SessionStatus): ServingWork => byKey(o.subjects, x => o.serves[x.id])

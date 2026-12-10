import { normalizeSessionRole, type SessionRole } from '../domain/session-tree'

/**
 * What a Herdr app terminal says about the session that coordinates it. `labels` are the `inbox.parent` and then the
 * `fleet.parent` label, as a coordinator sets them, `herdr` is the terminal Herdr says started it, `role` is its
 * `inbox.role` label or else its `fleet.role` label, and `domain` is its `fleet.domain` label.
 */
export type ParentClaims = {
  labels: readonly string[]
  herdr: string | null
  role: SessionRole | null
  domain: string | null
}

/** Which claim named a session's coordinator. `domain`: the coordinator of its `fleet.domain`. */
type ParentFrom = 'label' | 'herdr' | 'domain'

/** A terminal as Herdr lists it, with the fields its claims come from. */
type ClaimingTerminal = {
  labels?: Readonly<Record<string, unknown>> | null
  parent?: unknown
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

export function parentClaims(t: ClaimingTerminal | null | undefined): ParentClaims {
  const label = (name: string) => text(t?.labels?.[name])

  return {
    labels: [label('inbox.parent'), label('fleet.parent')].filter((ref): ref is string => ref !== null),
    herdr: text(t?.parent),
    role: normalizeSessionRole(label('inbox.role') ?? label('fleet.role') ?? undefined),
    domain: label('fleet.domain'),
  }
}

/**
 * Whether a terminal's asks go to a coordinator rather than to the person: it names a parent or a `fleet.domain`,
 * and is no coordinator itself. A coordinator's own asks are the person's even when another session started it.
 */
export function isDelegateClaims(claims: ParentClaims): boolean {
  const namesParent = claims.labels.length > 0 || claims.herdr !== null || claims.domain !== null

  return claims.role !== 'coordinator' && namesParent
}

/**
 * The session that coordinates a terminal, and the claim that named it. The claims count in this order: the
 * `inbox.parent` label, the `fleet.parent` label, the terminal Herdr says started it, and last, for a terminal that is
 * no coordinator, the coordinator of its `fleet.domain`. `find` turns a claim into a session, told whether a label
 * or Herdr made it, since the two name a connected machine's terminals differently (`addressesOf`). A claim it cannot
 * turn into one, such as a terminal that is gone, falls through to the next. So does a claim that names `self`.
 * Routing a delegate's asks and grouping the session tree both decide here, so the two never disagree.
 */
export function sessionParent<K>(
  claims: ParentClaims,
  find: (ref: string, from: 'label' | 'herdr') => K | null,
  domainCoordinator: (domain: string) => K | null,
  self: K,
): { key: K; from: ParentFrom } | null {
  const named: [string, ParentFrom][] = [
    ...claims.labels.map((ref): [string, ParentFrom] => [ref, 'label']),
    ...(claims.herdr === null ? [] : [[claims.herdr, 'herdr'] as [string, ParentFrom]]),
  ]
  for (const [ref, from] of named) {
    const key = find(ref, from === 'herdr' ? 'herdr' : 'label')
    if (key !== null && key !== self) return { key, from }
  }
  const byDomain = claims.role !== 'coordinator' && claims.domain !== null ? domainCoordinator(claims.domain) : null

  return byDomain !== null && byDomain !== self ? { key: byDomain, from: 'domain' } : null
}

/**
 * Finds the coordinator of a `fleet.domain` among `coordinators`, the coordinators still running: the last one listed
 * on `machine`, else the only one on any machine. Null when none runs, or several run on other machines.
 */
export function domainCoordinatorFinder<K>(
  coordinators: readonly { key: K; machine: string; domain: string }[],
): (domain: string, machine: string) => K | null {
  return (domain, machine) => {
    const inDomain = coordinators.filter(c => c.domain === domain)
    const here = inDomain.filter(c => c.machine === machine).pop()
    const only = inDomain.length === 1 ? inDomain[0] : undefined

    return here?.key ?? only?.key ?? null
  }
}

/**
 * The addresses a parent label may name, in the order to try them, for a session whose terminal runs on `machine`, or
 * null on this computer. A label set on a connected machine names that machine's terminals without the `<machine>/`
 * prefix their addresses carry here, so a bare name is tried on the session's own machine first. The parent Herdr
 * gives needs no such step: herdr-core names it as the core that lists it names terminals, bare for its own machine's.
 */
export function addressesOf(ref: string, machine: string | null): string[] {
  return machine !== null && !ref.includes('/') ? [`${machine}/${ref}`, ref] : [ref]
}

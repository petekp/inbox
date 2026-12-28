import { inferTerminalRole, type SessionRole } from '../domain/session-tree'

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

  const herdr = text(t?.parent)
  const domain = label('fleet.domain')
  const labels = [label('inbox.parent'), label('fleet.parent')].filter((ref): ref is string => ref !== null)
  const role = inferTerminalRole({
    explicitRole: label('inbox.role') ?? label('fleet.role'),
    namesParent: labels.length > 0 || herdr !== null || domain !== null,
    hasTask: label('fleet.task') !== null,
  })
  return { labels, herdr, role, domain }
}

/** Whether a terminal's session is another's delegate in the Status: it has a parent or a `fleet.domain`, and is no coordinator. */
export function isDelegateClaims(claims: ParentClaims): boolean {
  const namesParent = claims.labels.length > 0 || claims.herdr !== null || claims.domain !== null

  return claims.role === 'delegate' && namesParent
}

/**
 * Whether a delegate's asks go to its parent rather than to the person, which only a label decides. A person can start an
 * agent of their own from another agent's terminal, and Herdr alone names that terminal as its parent.
 */
export function isAskingItsParent(claims: ParentClaims): boolean {
  return isDelegateClaims(claims) && (claims.labels.length > 0 || claims.domain !== null)
}

/**
 * A Herdr terminal record. Herdr core's `terminal.list` and `hc get --json` give the agent's report, such as `{ app }`,
 * as `status`. The Herdr app's `terminals()` gives `status` as a plain word and the report as `report`.
 */
export type AgentTerminal = { state?: unknown; status?: unknown; report?: unknown }

/**
 * Whether an agent runs in a terminal: it is live and its agent's report names an app. One back at its shell, or with
 * no agent, has none, even when it keeps its old `inbox.session` label. Routing a delegate's asks and the session tree
 * both pick parents among these terminals.
 */
export function isAgentRunning(t: AgentTerminal): boolean {
  return t.state === 'live' && reportedApp(t) !== null
}

/** Whether `state`, as a terminal's agent reports it, waits on the person: a question, an approval, or an error. */
export const isBlockedState = (state: unknown): boolean => state === 'blocked' || state === 'error'

/** The app a terminal's agent reports, such as `claude-code`, or null when no agent reports one. */
export function reportedApp(t: AgentTerminal): string | null {
  const report = (typeof t.status === 'object' && t.status !== null ? t.status : t.report) as {
    app?: unknown
  } | null
  return typeof report?.app === 'string' ? report.app : null
}

/**
 * The session that coordinates a terminal, and the claim that named it. The claims count in this order: the
 * `inbox.parent` label, the `fleet.parent` label, the terminal Herdr says started it, and last, for a terminal that is
 * no coordinator, the coordinator of its `fleet.domain`. `find` turns a claim into a session, told whether a label
 * or Herdr made it, since the two name a connected machine's terminals differently (`addressesOf`). A claim it cannot
 * turn into one, such as a terminal that is gone or back at its shell, falls through to the next. So does a claim that
 * names `self`. Routing the asks of a delegate that has a label and grouping the session tree both decide here, and both give `find` only the
 * terminals where an agent still runs, so the two never disagree.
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
 * on `machine`. A delegate's `hc` lists only its own machine's terminals, so a coordinator on another machine could
 * not be found from the delegate, and its asks would go elsewhere than the tree shows. Null when none runs there.
 */
export function domainCoordinatorFinder<K>(
  coordinators: readonly { key: K; machine: string; domain: string }[],
): (domain: string, machine: string) => K | null {
  return (domain, machine) => coordinators.filter(c => c.domain === domain && c.machine === machine).pop()?.key ?? null
}

/**
 * The addresses a parent label may name, in the order to try them, for a session whose terminal runs on `machine`, or
 * null on the machine of the core that lists it. A label names terminals without the `<machine>/` prefix: first one on
 * the session's own machine, then one on the machine of `herdrParent`, the terminal Herdr says started it, as the same
 * core names it. So a coordinator on one machine can label the delegates it starts on another with its own bare
 * address. A label with a prefix names one address.
 */
export function addressesOf(ref: string, machine: string | null, herdrParent: string | null): string[] {
  if (ref.includes('/')) return [ref]
  const on = (m: string | null) => (m === null ? ref : `${m}/${ref}`)
  const slash = herdrParent?.indexOf('/') ?? -1
  const parentMachine = herdrParent !== null && slash > 0 ? herdrParent.slice(0, slash) : null
  const addresses = herdrParent === null ? [on(machine)] : [on(machine), on(parentMachine)]

  return [...new Set(addresses)]
}

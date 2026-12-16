import type { SessionKey, SessionSummary } from '../../core/domain/session-tree'
import {
  addressesOf,
  domainCoordinatorFinder,
  sessionParent,
  type ParentClaims,
} from '../../core/remote/session-parent'
import type { SessionBinding } from './binding'
import type { Terminal } from './core'

/**
 * A Herdr terminal's session as the Fleet tree places it: its binding, what its terminal claims, whether it ended, and
 * its place in the order the helper first found sessions, so a later session in a reused terminal comes later.
 */
export type HerdrMember = { binding: SessionBinding; claims: ParentClaims; hasEnded: boolean; discoveryOrder: number }

/**
 * A session a parent claim can name: its full session key, and for a Herdr terminal, its session, the address it holds
 * and its machine. A session that ended holds no address, since its terminal may now run another session.
 */
type ParentCandidate = {
  sessionKey: SessionKey
  herdr: { address: string | null; session: string; machine: string } | null
}

/**
 * Finds the session a parent claim `ref` names, as the Herdr look's provider does. A full session key names the session
 * with that key only. A bare one names a Herdr terminal by its address, trying the addresses `addressesOf` gives a
 * label on `machine`. `candidates` come in the order the helper found them, so the last session to hold an address
 * holds it. Else it names a Herdr session by its id: the one on `machine`, else the only one with that id.
 */
function parentFinder(candidates: readonly ParentCandidate[]) {
  const byKey = new Set<string>()
  const byAddress = new Map<string, SessionKey>()
  const bySession = new Map<string, { key: SessionKey; machine: string }[]>()
  for (const c of candidates) {
    byKey.add(c.sessionKey)
    if (c.herdr === null) continue
    if (c.herdr.address !== null) byAddress.set(c.herdr.address, c.sessionKey)
    bySession.set(c.herdr.session, [
      ...(bySession.get(c.herdr.session) ?? []),
      { key: c.sessionKey, machine: c.herdr.machine },
    ])
  }
  return (ref: string, machine: string | null, from: 'label' | 'herdr', herdrParent: string | null) => {
    if (ref.includes(':')) return byKey.has(ref) ? ref : null
    const addresses = from === 'label' ? addressesOf(ref, machine, herdrParent) : [ref]
    const byItsAddress = addresses.map(a => byAddress.get(a)).find(key => key !== undefined)
    if (byItsAddress) return byItsAddress
    const matches = bySession.get(ref) ?? []
    const onItsMachine = matches.find(m => m.machine === (machine ?? 'local'))
    return onItsMachine?.key ?? (matches.length === 1 ? (matches[0]?.key ?? null) : null)
  }
}

/**
 * The running Herdr coordinators that name a `fleet.domain`, in the order Herdr lists their terminals in `terminals`,
 * and in one terminal, in the order the helper found them. The Herdr look takes them in that order, and
 * `domainCoordinatorFinder` picks the last one.
 */
function herdrDomainCoordinators(
  herdr: readonly { sessionKey: SessionKey; member: HerdrMember }[],
  terminals: readonly Terminal[],
): { key: SessionKey; machine: string; domain: string }[] {
  const position = new Map(terminals.map((t, i) => [t.address, i]))
  const listed = (binding: SessionBinding) => position.get(binding.terminal) ?? terminals.length
  return [...herdr]
    .sort(
      (a, b) =>
        listed(a.member.binding) - listed(b.member.binding) || a.member.discoveryOrder - b.member.discoveryOrder,
    )
    .flatMap(({ sessionKey, member: { binding, claims, hasEnded } }) =>
      !hasEnded && claims.role === 'coordinator' && claims.domain !== null
        ? [{ key: sessionKey, machine: binding.machine ?? 'local', domain: claims.domain }]
        : [],
    )
}

/**
 * `summaries` with the parents `buildSessionTree` reads, which the Fleet picker and the opened Fleet both take from
 * here. `herdrOf` gives a Herdr terminal's session. Its `nativeParentKey` is the terminal Herdr says started it, and
 * its `explicitParentKey` the parent its labels or `fleet.domain` name, found by `sessionParent`, as the Herdr look's
 * provider sets them. Another session keeps the parents its summary names, with a bare `explicitParentKey` turned
 * into the listed session it names. The result does not depend on the order of `summaries`.
 */
export function withParents(
  summaries: readonly SessionSummary[],
  herdrOf: (key: SessionKey) => HerdrMember | undefined,
  terminals: readonly Terminal[],
): SessionSummary[] {
  const herdr = summaries.flatMap(s => {
    const member = herdrOf(s.sessionKey)
    return member ? [{ sessionKey: s.sessionKey, member }] : []
  })
  const discovered = [...herdr].sort((a, b) => a.member.discoveryOrder - b.member.discoveryOrder)
  const findParent = parentFinder([
    ...summaries.filter(s => !herdrOf(s.sessionKey)).map(s => ({ sessionKey: s.sessionKey, herdr: null })),
    ...discovered.map(({ sessionKey, member: { binding, hasEnded } }) => ({
      sessionKey,
      herdr: {
        address: hasEnded ? null : binding.terminal,
        session: binding.session,
        machine: binding.machine ?? 'local',
      },
    })),
  ])
  const domainCoordinator = domainCoordinatorFinder(herdrDomainCoordinators(herdr, terminals))

  return summaries.map(s => {
    const member = herdrOf(s.sessionKey)
    if (!member) {
      const raw = s.explicitParentKey
      return raw ? { ...s, explicitParentKey: findParent(raw, null, 'label', null) ?? raw } : s
    }
    const { claims } = member
    const machine = member.binding.machine ?? null
    const parent = sessionParent(
      claims,
      (ref, from) => findParent(ref, machine, from, claims.herdr),
      domain => domainCoordinator(domain, machine ?? 'local'),
      s.sessionKey,
    )
    const herdrParent = claims.herdr ? findParent(claims.herdr, machine, 'herdr', null) : null
    return {
      ...s,
      explicitParentKey: parent !== null && parent.from !== 'herdr' ? parent.key : null,
      nativeParentKey: herdrParent !== null && herdrOf(herdrParent) ? herdrParent : null,
    }
  })
}

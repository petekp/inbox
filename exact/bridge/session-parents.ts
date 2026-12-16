import type { SessionKey, SessionSummary } from '../../core/domain/session-tree'
import {
  addressesOf,
  domainCoordinatorFinder,
  sessionParent,
  type ParentClaims,
} from '../../core/remote/session-parent'
import type { SessionBinding } from './binding'
import type { Terminal } from './core'

/** A Herdr terminal's session as the Fleet tree places it: its binding, what its terminal claims, and whether it ended. */
export type HerdrMember = { binding: SessionBinding; claims: ParentClaims; hasEnded: boolean }

/**
 * A session a parent claim can name: its key, its full session key, and for a Herdr terminal, its session and the
 * address it holds. A session that ended holds no address, since its terminal may now run another session.
 */
type ParentCandidate = {
  sessionKey: SessionKey
  herdr: { address: string | null; session: string } | null
}

/**
 * Finds the session a parent claim `ref` names. A full session key names the session with that key only. A bare one
 * names a Herdr terminal by its address, trying the addresses `addressesOf` gives a label on `machine`, else a Herdr
 * terminal by its session id.
 */
function parentFinder(candidates: readonly ParentCandidate[]) {
  const byKey = new Set<string>()
  const byAddress = new Map<string, SessionKey>()
  const bySession = new Map<string, SessionKey>()
  for (const c of candidates) {
    byKey.add(c.sessionKey)
    if (c.herdr === null) continue
    if (c.herdr.address !== null) byAddress.set(c.herdr.address, c.sessionKey)
    bySession.set(c.herdr.session, c.sessionKey)
  }
  return (ref: string, machine: string | null, from: 'label' | 'herdr', herdrParent: string | null) => {
    if (ref.includes(':')) return byKey.has(ref) ? ref : null
    const addresses = from === 'label' ? addressesOf(ref, machine, herdrParent) : [ref]
    const byItsAddress = addresses.map(a => byAddress.get(a)).find(key => key !== undefined)
    return byItsAddress ?? bySession.get(ref) ?? null
  }
}

/**
 * The running Herdr coordinators that name a `fleet.domain`, in the order Herdr lists their terminals in `terminals`.
 * The Herdr look takes them in that order, and `domainCoordinatorFinder` picks the last one.
 */
function herdrDomainCoordinators(
  herdr: readonly { sessionKey: SessionKey; member: HerdrMember }[],
  terminals: readonly Terminal[],
): { key: SessionKey; machine: string; domain: string }[] {
  const position = new Map(terminals.map((t, i) => [t.address, i]))
  const listed = (binding: SessionBinding) => position.get(binding.terminal) ?? terminals.length
  return [...herdr]
    .sort((a, b) => listed(a.member.binding) - listed(b.member.binding) || a.sessionKey.localeCompare(b.sessionKey))
    .flatMap(({ sessionKey, member: { binding, claims, hasEnded } }) =>
      !hasEnded && claims.role === 'coordinator' && claims.domain !== null
        ? [{ key: sessionKey, machine: binding.machine ?? 'local', domain: claims.domain }]
        : [],
    )
}

const bySessionKey = (a: SessionSummary, b: SessionSummary) => a.sessionKey.localeCompare(b.sessionKey)

/**
 * `summaries` with the parents `buildSessionTree` reads, which the Fleet picker and the opened Fleet both take from
 * here. `herdrOf` gives a Herdr terminal's session. Its `nativeParentKey` is the terminal Herdr says started it, and
 * its `explicitParentKey` the parent its labels or `fleet.domain` name, found by `sessionParent`, as the Herdr look's
 * provider sets them. Another session keeps the parents its summary names, with a bare `explicitParentKey` turned
 * into the listed session it names. Where a claim names two sessions, as two machines' sessions with one id, the last
 * by session key wins, whatever order `summaries` comes in.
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
  const findParent = parentFinder(
    [...summaries].sort(bySessionKey).map(s => {
      const member = herdrOf(s.sessionKey)
      const herdrSession = member && {
        address: member.hasEnded ? null : member.binding.terminal,
        session: member.binding.session,
      }
      return { sessionKey: s.sessionKey, herdr: herdrSession ?? null }
    }),
  )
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

import type { Case } from './case'
import { CODEX_SEEDS } from './seeds-codex'
import { SEEDS } from './seeds'
import { MOD_SEEDS } from './seeds-mod'

/**
 * Failures of generated cases that an open issue already describes, by look, rule and what the failure's detail holds:
 * one of `details`, where a list stands for a detail that holds every text in it, as a cut's text and its box, and a
 * pattern for a detail it matches. An entry with `isLate` matches only in a case whose look draws late (`lateMs`). A
 * run that finds only these passes, so a fixed-seed run fails only on something new.
 */
const KNOWN: {
  issue: number
  look: Case['look'] | 'codex' | 'mod'
  rule: string
  details: (string | string[] | RegExp)[]
  isLate?: true
}[] = [
  {
    issue: 1264,
    look: 'herdr',
    rule: 'connector-gap',
    details: [
      /^a connector in fit m1 breaks at y [\d.]+, where it runs into a box that has not opened \(space m1\)$/,
      /^a connector in space m2 breaks at y [\d.]+$/,
    ],
  },
  {
    issue: 1272,
    look: 'herdr',
    rule: 'vanish',
    details: [
      /^the status under the buttons "Explaining…" in d16 went from 0\.90 to gone in one frame, with no input then, and nothing came in its place$/,
    ],
  },
  {
    issue: 1273,
    look: 'herdr',
    rule: 'vanish',
    details: [
      /^the line "1" in m3 went from 1\.00 to gone in one frame, with no input then, and nothing came in its place$/,
    ],
  },
]

const openSeedIssues = () => new Set([...SEEDS, ...CODEX_SEEDS, ...MOD_SEEDS].filter(s => s.isOpen).map(s => s.issue))

/**
 * The issues `KNOWN` names that no open seed holds. Such an entry never matches, so it is dead data, and a closed
 * issue's entry goes in the PR that marks its seed closed.
 */
export const staleKnownIssues = (): number[] => {
  const open = openSeedIssues()

  return [...new Set(KNOWN.map(k => k.issue))].filter(n => !open.has(n))
}

/** The open issue a failure of the case `c` is already filed as, or null when it is new. */
export function knownIssueOf(f: { look: string; rule: string; detail: string }, c?: Case): number | null {
  const open = openSeedIssues()
  const k = KNOWN.find(
    k =>
      open.has(k.issue) &&
      k.look === f.look &&
      k.rule === f.rule &&
      (k.isLate === undefined || (c?.lateMs ?? 0) > 0) &&
      k.details.some(d =>
        d instanceof RegExp
          ? d.test(f.detail)
          : (typeof d === 'string' ? [d] : d).every(part => f.detail.includes(part)),
      ),
  )
  return k?.issue ?? null
}

/**
 * A seed's failures, less those that an open issue other than the seed's own already describes, as when a seed's moves
 * also show a cut another issue tracks, and those issues. A failure that `seen`, the rule and detail the seed's own issue
 * saw, describes stays the seed's own, so a fixed issue that comes back fails its seed. A seed with no detail owns every
 * failure of its rule.
 */
export function ownFailures<F extends { rule: string; detail: string }>(
  look: string,
  issue: number,
  failures: F[],
  seen?: { rule: string; detail?: string },
  c?: Case,
): { own: F[]; others: number[] } {
  const others = new Set<number>()
  const isSeen = (f: F) =>
    seen !== undefined && f.rule === seen.rule && (seen.detail === undefined || f.detail.includes(seen.detail))
  const own = failures.filter(f => {
    if (isSeen(f)) return true
    const known = knownIssueOf({ look, rule: f.rule, detail: f.detail }, c)
    if (known === null || known === issue) return true
    others.add(known)
    return false
  })

  return { own, others: [...others] }
}

/** How a seed's verdict names the open issues its other failures belong to. */
export const apartFrom = (others: number[]): string =>
  others.length === 0 ? '' : `, apart from ${others.map(n => `#${n}`).join(', ')}`

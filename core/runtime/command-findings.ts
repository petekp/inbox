import { linkedPrs } from '../domain/pr-fetch'
import { prRefs } from '../domain/pr-refs'
import { pathOfRef, pushedPaths } from '../domain/session-repos'
import type { Ledger } from '../../types'

const LOCAL_URL = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|[\w.-]+\.localhost)(?::\d+)?[^\s"'`)\]]*/g

const PR_CREATE = /\b(?:gh\s+pr|glab\s+mr)\s+create\b/

/**
 * What a finished shell command's output tells the inbox: an activity line for each local URL it printed, and, for
 * `gh pr create` or `glab mr create`, the PRs it named. `workPaths` are the repositories it pushed to or made a PR in.
 */
export function commandFindings(
  command: string,
  output: string,
): { lines: string[]; prRefs: string[]; workPaths: string[] } {
  const made = PR_CREATE.test(command) ? prRefs(output) : []

  return {
    lines: [...new Set(output.match(LOCAL_URL) ?? [])].map(url => `URL in output: ${url}`),
    prRefs: made,
    workPaths: [...pushedPaths(command, output), ...made.map(pathOfRef)],
  }
}

/** Links the PRs of `refs` the ledger does not track yet, as the session's own. Those it tracks keep their place. */
export function withNewPrRefs(ledger: Ledger, refs: string[]): Ledger {
  const fresh = refs.filter(ref => !ledger.prs.includes(ref))
  if (fresh.length === 0) return ledger
  const { otherPrs } = ledger

  return {
    ...ledger,
    prs: linkedPrs(ledger.prs, fresh),
    ...(otherPrs ? { otherPrs: otherPrs.filter(ref => !fresh.includes(ref)) } : {}),
  }
}

/** Links the PRs of `refs`, which a `gh pr create` or `glab mr create` of this session made, and records them as made. */
export function withMadePrs(ledger: Ledger, refs: string[]): Ledger {
  const made = ledger.madePrs ?? []
  const fresh = refs.filter(ref => !made.includes(ref))
  const linked = withNewPrRefs(ledger, refs)

  return fresh.length === 0 ? linked : { ...linked, madePrs: [...made, ...fresh] }
}

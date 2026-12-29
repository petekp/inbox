import { linkedPrs } from '../domain/pr-fetch'
import { prRefs } from '../domain/pr-refs'
import { pathOfRef, pushedPaths } from '../domain/session-repos'
import type { Ledger } from '../../types'

const LOCAL_URL = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|[\w.-]+\.localhost)(?::\d+)?[^\s"'`)\]]*/g

const REPO_OPTION = String.raw`(?:\s+(?:-R|--repo)(?:\s+|=)?\S+)?`

/** `gh pr create` or `glab mr create`, by either name, with `--repo` in any of its places. */
const PR_CREATE = new RegExp(
  String.raw`\b(?:gh${REPO_OPTION}\s+pr|glab${REPO_OPTION}\s+mr)${REPO_OPTION}\s+(?:create|new)(?![\w-])`,
)

/**
 * What a finished shell command's output tells the inbox: an activity line for each local URL it printed, and, for
 * `gh pr create` or `glab mr create`, the PRs it named. `workPaths` are the repositories it printed that it pushed
 * to, and those it made a PR in.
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

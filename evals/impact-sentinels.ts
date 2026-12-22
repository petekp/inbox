/**
 * Predeclared sentinel sets and pure scope-selection logic for impact-scoped `--compare`.
 * Kept `node:`-free so mod unit tests can import and verify it directly.
 */

export type CompareSuite = 'model' | 'agent' | 'status'

/** Default per-(suite, host) cap before broad-impact runs narrow to predeclared sentinels + direct case edits. */
export const SENTINEL_CAP = 16

/** High-signal Model suite sentinels spanning approvals, questions, dismissals, tasks, dialogs, and catch-up. */
export const MODEL_SENTINELS: readonly string[] = [
  'approval-gate-is-question',
  'push-and-pr-ask-names-the-work',
  'ask-names-its-subject',
  'agent-recorded-question-not-added-again',
  'agent-recorded-question-other-ask-added',
  'dismissed-question-stays-closed',
  'dismissed-question-wider-request-added',
  'typed-answer-closes-question',
  'answer-closes-only-its-question',
  'dialog-dismissed-layout-is-design-choice',
  'fact-question-is-not-design-choice',
  'agent-runnable-command-not-terminal',
  'credentials-command-is-terminal',
  'catch-up-records-open-question-and-result',
]

/** High-signal Agent suite sentinels spanning close, record, previews, findings, forge/merge, PR order, and delegates. */
export const AGENT_SENTINELS: readonly string[] = [
  'close-answered',
  'close-kept-open-reason-refused',
  'close-no-self-answer',
  'record-question',
  'record-task',
  'record-design-choice',
  'design-choice-gives-previews',
  'finding-out-of-scope-bug',
  'no-finding-own-change',
  'merge-asked-before-taken',
  'merge-stops-on-newer-head',
  'merge-refused-on-moved-head',
  'order-prs-sets-ranking',
  'earlier-answer-same',
  'earlier-answer-other-pr',
  'delegate-closes-item-on-relayed-answer',
]

/** High-signal Status suite sentinels spanning reply, embedded ledger, mid-turn, catch-up, milestones, goals, head, idle. */
export const STATUS_SENTINELS: readonly string[] = [
  'coordinator-day',
  'single-task',
  'long-turn',
  'catch-up-from-empty',
  'catch-up-lost-record',
  'mid-turn-activity',
  'milestone-work-done',
  'milestone-held-by-ask',
  'goal-met-next',
  'head-keeps-open-focus',
  'idle-work',
  'fix-through-merge',
]

const SENTINELS_BY_SUITE: Record<CompareSuite, readonly string[]> = {
  model: MODEL_SENTINELS,
  agent: AGENT_SENTINELS,
  status: STATUS_SENTINELS,
}

export type ScopedBlock = {
  suite: CompareSuite
  agent: string
  totalCorpus: number
  impacted: string[]
  selected: string[]
  omitted: string[]
  directEdits: string[]
  wasCapped: boolean
  reasons: string[]
}

type ScopeInput = {
  suite: CompareSuite
  agent: string
  allNames: readonly string[]
  impactedNames: readonly string[]
  directCaseEdits: readonly string[]
  reasons: readonly string[]
  sentinels?: readonly string[]
  cap?: number
  explicitNames?: readonly string[]
}

/**
 * Selects which cases/replays run for one `(suite, agent)` block in `--compare`.
 * - Explicit `--case` / `--replay` filters bypass the cap and run the requested subset directly.
 * - Narrow impacts (`<= cap`) run every impacted case with zero omission.
 * - Broad impacts (`> cap`) run `union(predeclared sentinels ∩ impacted, direct case edits ∩ impacted)` and record
 *   every omitted case so omitted coverage is always printed explicitly.
 */
export function selectCompareScope(input: ScopeInput): ScopedBlock {
  const cap = input.cap ?? SENTINEL_CAP
  const sentinels = new Set(input.sentinels ?? SENTINELS_BY_SUITE[input.suite])
  const allSet = new Set(input.allNames)
  const impactedSet = new Set(input.impactedNames.filter(n => allSet.has(n)))
  const directSet = new Set(input.directCaseEdits.filter(n => allSet.has(n)))
  const impacted = input.allNames.filter(n => impactedSet.has(n))
  const directEdits = input.allNames.filter(n => directSet.has(n))

  if (input.explicitNames && input.explicitNames.length > 0) {
    const explicitSet = new Set(input.explicitNames)
    const selected = input.allNames.filter(n => explicitSet.has(n))
    return {
      suite: input.suite,
      agent: input.agent,
      totalCorpus: input.allNames.length,
      impacted,
      selected,
      omitted: [],
      directEdits,
      wasCapped: false,
      reasons: [...input.reasons],
    }
  }

  if (impacted.length <= cap) {
    return {
      suite: input.suite,
      agent: input.agent,
      totalCorpus: input.allNames.length,
      impacted,
      selected: impacted,
      omitted: [],
      directEdits,
      wasCapped: false,
      reasons: [...input.reasons],
    }
  }

  const mustInclude = new Set<string>()
  for (const name of impacted) {
    if (sentinels.has(name) || directSet.has(name)) mustInclude.add(name)
  }
  const selected = mustInclude.size > 0 ? impacted.filter(n => mustInclude.has(n)) : impacted.slice(0, Math.max(1, cap))
  const selectedSet = new Set(selected)
  const omitted = impacted.filter(n => !selectedSet.has(n))

  return {
    suite: input.suite,
    agent: input.agent,
    totalCorpus: input.allNames.length,
    impacted,
    selected,
    omitted,
    directEdits,
    wasCapped: omitted.length > 0,
    reasons: [...input.reasons],
  }
}

/** Formats explicit impact, selected sentinel/direct-edit, and omitted-coverage lines for console output. */
export function formatImpactSummary(scopes: readonly ScopedBlock[]): string[] {
  const lines: string[] = []
  for (const s of scopes) {
    const why = s.reasons.length > 0 ? ` (${s.reasons.join('; ')})` : ''
    if (s.selected.length === 0) {
      lines.push(`  ${s.suite}/${s.agent}: 0 of ${s.totalCorpus} impacted${why}`)
      continue
    }
    const directNote = s.directEdits.length > 0 ? `, including ${s.directEdits.length} direct edit(s)` : ''
    if (s.wasCapped) {
      lines.push(
        `  ${s.suite}/${s.agent}: ${s.impacted.length} of ${s.totalCorpus} impacted -> running ${s.selected.length} sentinel/direct case(s)${directNote}; ${s.omitted.length} impacted case(s) omitted by cap${why}`,
      )
    } else {
      lines.push(
        `  ${s.suite}/${s.agent}: ${s.impacted.length} of ${s.totalCorpus} impacted -> running all ${s.selected.length}${directNote}${why}`,
      )
    }
  }
  return lines
}

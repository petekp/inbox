/**
 * Predeclared sentinel sets and pure scope-selection logic for impact-scoped `--compare`.
 * Kept `node:`-free so mod unit tests can import and verify it directly.
 */
import { createPrng } from './compare-stats'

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
  /** Cases deferred under a shared-text sentinel-only run (allowed to pass; recorded in the receipt). */
  deferred: string[]
  /** Cases whose rendered text or JSON actually differed between arms that were left out by the cap. */
  omittedDiffering: string[]
  directEdits: string[]
  differingTexts: string[]
  wasCapped: boolean
  isSentinelsOnly: boolean
  reasons: string[]
}

type ScopeInput = {
  suite: CompareSuite
  agent: string
  allNames: readonly string[]
  impactedNames: readonly string[]
  directCaseEdits: readonly string[]
  differingTextNames?: readonly string[]
  /** True when a global shared text (`systemText`, `guidanceText`, `STATUS_SYSTEM`) changed. */
  isSharedTextEdit?: boolean
  reasons: readonly string[]
  sentinels?: readonly string[]
  cap?: number
  seed?: number
  explicitNames?: readonly string[]
}

function seededShuffle(items: readonly string[], seed: number): string[] {
  const arr = [...items]
  const rand = createPrng(seed)
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    const a = arr[i]
    const b = arr[j]
    if (a !== undefined && b !== undefined) {
      arr[i] = b
      arr[j] = a
    }
  }
  return arr
}

/**
 * Selects which cases/replays run for one `(suite, agent)` block in `--compare`.
 * - Explicit `--case` / `--replay` filters bypass the cap and run the requested subset directly.
 * - Narrow impacts (`<= cap`) run every impacted case with zero omission.
 * - Cases known to differ (`directCaseEdits ∪ differingTextNames`) are never dropped when they fit within `cap`;
 *   the cap applies to code-only impacted cases (selecting `sentinels ∩ impacted` alongside all differing cases).
 * - When differing cases themselves exceed `cap`, keeps `sentinels ∩ differing`, fills up to `cap` with differing
 *   cases in a seeded random order, and records `omittedDiffering` so the caller forces verdict `'review'`.
 */
export function selectCompareScope(input: ScopeInput): ScopedBlock {
  const cap = input.cap ?? SENTINEL_CAP
  const sentinels = new Set(input.sentinels ?? SENTINELS_BY_SUITE[input.suite])
  const allSet = new Set(input.allNames)
  const directSet = new Set(input.directCaseEdits.filter(n => allSet.has(n)))
  const diffTextSet = new Set((input.differingTextNames ?? []).filter(n => allSet.has(n)))
  const mustRunSet = new Set<string>([...directSet, ...diffTextSet])
  const impactedSet = new Set<string>([...input.impactedNames.filter(n => allSet.has(n)), ...mustRunSet])
  const impacted = input.allNames.filter(n => impactedSet.has(n))
  const directEdits = input.allNames.filter(n => directSet.has(n))
  const differingTexts = input.allNames.filter(n => diffTextSet.has(n))
  const mustRun = input.allNames.filter(n => mustRunSet.has(n))
  const explicitInSuite = (input.explicitNames ?? []).filter(n => allSet.has(n))

  if (!input.isSharedTextEdit && input.explicitNames && input.explicitNames.length > 0) {
    const explicitSet = new Set(explicitInSuite)
    const selected = input.allNames.filter(n => explicitSet.has(n))
    return {
      suite: input.suite,
      agent: input.agent,
      totalCorpus: input.allNames.length,
      impacted,
      selected,
      omitted: [],
      deferred: [],
      omittedDiffering: [],
      directEdits,
      differingTexts,
      wasCapped: false,
      isSentinelsOnly: false,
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
      deferred: [],
      omittedDiffering: [],
      directEdits,
      differingTexts,
      wasCapped: false,
      isSentinelsOnly: false,
      reasons: [...input.reasons],
    }
  }

  if (input.isSharedTextEdit && mustRun.length <= cap) {
    const selectedSet = new Set<string>([
      ...input.allNames.filter(n => sentinels.has(n)),
      ...mustRun,
      ...explicitInSuite,
    ])
    if (selectedSet.size === 0) {
      for (const name of impacted.slice(0, Math.max(1, cap))) selectedSet.add(name)
    }
    const selected = impacted.filter(n => selectedSet.has(n))
    const deferred = impacted.filter(n => !selectedSet.has(n))
    return {
      suite: input.suite,
      agent: input.agent,
      totalCorpus: input.allNames.length,
      impacted,
      selected,
      omitted: deferred,
      deferred,
      omittedDiffering: [],
      directEdits,
      differingTexts,
      wasCapped: deferred.length > 0,
      isSentinelsOnly: deferred.length > 0,
      reasons: [...input.reasons],
    }
  }

  let selectedSet: Set<string>
  if (mustRun.length > cap) {
    const keptSentinels = mustRun.filter(n => sentinels.has(n))
    const baseSet = new Set<string>([...keptSentinels, ...explicitInSuite])
    const remaining = mustRun.filter(n => !baseSet.has(n))
    const slots = Math.max(0, cap - baseSet.size)
    const filled = seededShuffle(remaining, input.seed ?? 1).slice(0, slots)
    selectedSet = new Set([...baseSet, ...filled])
  } else {
    selectedSet = new Set<string>([...mustRun, ...explicitInSuite])
    for (const name of impacted) {
      if (sentinels.has(name)) selectedSet.add(name)
    }
    if (selectedSet.size === 0) {
      for (const name of impacted.slice(0, Math.max(1, cap))) selectedSet.add(name)
    }
  }

  const selected = impacted.filter(n => selectedSet.has(n))
  const omitted = impacted.filter(n => !selectedSet.has(n))
  const omittedDiffering = mustRun.filter(n => !selectedSet.has(n))

  return {
    suite: input.suite,
    agent: input.agent,
    totalCorpus: input.allNames.length,
    impacted,
    selected,
    omitted,
    deferred: [],
    omittedDiffering,
    directEdits,
    differingTexts,
    wasCapped: omitted.length > 0,
    isSentinelsOnly: false,
    reasons: [...input.reasons],
  }
}

/** Formats explicit impact, selected sentinel/differing-case, and omitted-coverage lines for console output. */
export function formatImpactSummary(scopes: readonly ScopedBlock[]): string[] {
  const lines: string[] = []
  for (const s of scopes) {
    const why = s.reasons.length > 0 ? ` (${s.reasons.join('; ')})` : ''
    if (s.selected.length === 0) {
      lines.push(`  ${s.suite}/${s.agent}: 0 of ${s.totalCorpus} impacted${why}`)
      continue
    }
    const directNote = s.directEdits.length > 0 ? `, including ${s.directEdits.length} direct edit(s)` : ''
    const diffNote =
      s.omittedDiffering.length > 0 ? ` (${s.omittedDiffering.length} differing case(s) omitted -> review)` : ''
    if (s.isSentinelsOnly) {
      lines.push(
        `  ${s.suite}/${s.agent}: ${s.impacted.length} of ${s.totalCorpus} impacted -> running ${s.selected.length} fixed sentinel case(s)${directNote}; ${s.deferred.length} deferred${why}`,
      )
    } else if (s.wasCapped) {
      lines.push(
        `  ${s.suite}/${s.agent}: ${s.impacted.length} of ${s.totalCorpus} impacted -> running ${s.selected.length} sentinel/differing case(s)${directNote}; ${s.omitted.length} impacted case(s) omitted by cap${diffNote}${why}`,
      )
    } else {
      lines.push(
        `  ${s.suite}/${s.agent}: ${s.impacted.length} of ${s.totalCorpus} impacted -> running all ${s.selected.length}${directNote}${why}`,
      )
    }
  }
  return lines
}

import type { Finding, SessionStatus } from '../../types'
import { NL } from './ledger-prompt'
import { EVIDENCE_KEPT, SUGGESTIONS_MAX } from './goal-suggestions'
import { clipWords, isFiledForLater, MILESTONES_MAX, MILESTONES_MIN } from './status-limits'

/** How many of the newest open findings, and of the last pieces filed for later, the call reads. */
const EVIDENCE_READ = 8
/** The most words of a finding the call reads. */
const FINDING_READ_WORDS = 30

/** The form of a SUGGEST line, with the example the tests check. */
export const SUGGEST_LINE_EXAMPLE =
  'SUGGEST: Alarms ring after a restart | Two users slept through a silent alarm | Cause of the silent alarm known; Alarms survive a restart'

const SUGGEST_RULE = `When your answer has GOAL: -, suggest what the person could take on next. After GOAL: -, also when that follows NO CHANGE, write up to ${SUGGESTIONS_MAX} lines, the strongest first:
SUGGEST: outcome | evidence | step; step
The outcome has a finish line someone could check, as a goal has. The evidence is one line of at most ${EVIDENCE_KEPT} words that says what in this session points to it: a problem that came back, an open finding, or work filed for later. It stays on the page for days, so use no word such as today. The steps are ${MILESTONES_MIN} to ${MILESTONES_MAX} outcomes it needs, in order, each a name of a few words, never a task: ${SUGGEST_LINE_EXAMPLE}.
Suggest only what the evidence shows. One suggestion is right when one thing points to a goal, and none is right when nothing does: never fill the list, and never write a suggestion because a kind of work is usually good to do, such as more tests or a cleanup. Work that is finished, with nothing left of it, is no evidence. Each suggestion is for different work. Work in <subjects> that is still open is on the page already, so never suggest it. Never suggest the met goal again, and never suggest a goal in <removed> or the work it covered, in any words, whatever evidence there is for it.`

const KEEP_RULE =
  'The page shows the suggestions listed here as saved. While they are still the best ones, write no SUGGEST line. Otherwise write every line again, or SUGGEST: - when none is left.'

const list = (title: string, lines: readonly string[]): string[] =>
  lines.length === 0 ? [] : [title, ...lines.map(line => `- ${line}`)]

/**
 * What asks a Status call for the goals the page suggests while no goal runs: the rule, then the evidence no other
 * block holds, which is the open findings and the work filed for later, then the saved suggestions.
 */
export function suggestAsk(o: SessionStatus | null, findings: readonly Finding[]): string {
  const found = findings.slice(-EVIDENCE_READ).map(f => clipWords(`${f.title}: ${f.detail}`, FINDING_READ_WORDS))
  const filed = (o?.subjects ?? [])
    .filter(isFiledForLater)
    .slice(-EVIDENCE_READ)
    .map(s => s.name)
  const saved = (o?.suggestions ?? []).map(s => [s.text, s.evidence, s.steps.join('; ')].join(' | '))

  return [
    SUGGEST_RULE,
    ...(saved.length === 0 ? [] : [KEEP_RULE]),
    ...list('Open findings:', found),
    ...list('Filed for later:', filed),
    ...list('Saved suggestions:', saved),
  ].join(NL)
}

import type { StatusPage, StatusRow } from '../core/view/status-page'
import { JUDGE_CHECKS } from './status-judge'
import type { JudgeCheckId } from './status-judge'

/** What a drawn page holds for the judge's checks to read. */
type PageParts = {
  hasGoal: boolean
  hasMilestones: boolean
  hasOpenMilestones: boolean
  hasSubjects: boolean
  hasChildren: boolean
  /** A Prev or merged-in line under a subject row. */
  hasSubjectPrev: boolean
}

type PageShown = Pick<StatusPage, 'goal' | 'rows'>

const flatRows = (rows: readonly StatusRow[]): StatusRow[] =>
  rows.flatMap(r => (r.kind === 'work-fold' ? flatRows(r.rows) : [r]))

/** The parts `page` shows. A finished milestone draws as a subject row in the list, so `milestoneIds` tells the two apart. */
function pageParts(page: PageShown, milestoneIds: ReadonlySet<string>): PageParts {
  const open = page.goal?.milestones ?? []
  const rows = [...open.flatMap(m => [...(m.subject ? [m.subject] : []), ...flatRows(m.rows)]), ...flatRows(page.rows)]
  const drawn = rows.flatMap(r => (r.kind === 'subject' ? [r] : []))
  const subjects = drawn.filter(r => !milestoneIds.has(r.id) || r.standsFor !== null)

  return {
    hasGoal: page.goal !== null,
    hasMilestones: open.length > 0 || (page.goal?.milestonesLine ?? null) !== null || subjects.length < drawn.length,
    hasOpenMilestones: open.length > 0,
    hasSubjects: subjects.length > 0,
    hasChildren: rows.some(r => r.kind === 'child'),
    hasSubjectPrev: subjects.some(r => r.was !== null || r.merged !== null),
  }
}

/** The lines `factsText` writes under `heading`, without its "none". */
function factLines(facts: string, heading: string): string[] {
  const lines = facts.split('\n')
  const start = lines.indexOf(heading)
  if (start < 0) return []
  const rest = lines.slice(start + 1)
  const end = rest.findIndex(l => !l.startsWith('- '))

  return (end < 0 ? rest : rest.slice(0, end)).filter(l => l !== '- none')
}

/** A piece's state is the first of these on its line. Its text may name another. */
const PIECE_STATE = /: (being worked on now|not started yet|set aside|waits on|delivered|dropped|filed for later)\b/
const CLOSED_STATES = new Set(['delivered', 'dropped', 'filed for later'])

/**
 * The checks that have something to judge on `page`, from the page and the facts alone. The judge is asked only these, so
 * it never decides that a check does not apply.
 */
export function checksToAsk(page: PageShown, milestoneIds: ReadonlySet<string>, facts: string): JudgeCheckId[] {
  const has = pageParts(page, milestoneIds)
  const pieces = factLines(facts, 'Pieces of work:')
  const hasOpenPiece = pieces.some(l => !CLOSED_STATES.has(PIECE_STATE.exec(l)?.[1] ?? ''))
  const hasReplacedPlan = pieces.some(l => l.includes(' Plan changed; it was ') || l.includes(' Merged into it: '))
  const hasLinkedPiece = pieces.some(l => /serves (?:the|a) milestone|the goal does not need it/i.test(l))
  const hasAskOrFinding =
    factLines(facts, 'Open asks:').length > 0 ||
    factLines(facts, 'Not work:').some(l => l.startsWith('- finding:') || l.startsWith('- ask:'))
  const applies: Record<JudgeCheckId, boolean> = {
    head: true,
    'rows-are-work': has.hasSubjects,
    'each-once': has.hasSubjects,
    marks: has.hasSubjects || hasOpenPiece,
    'where-it-stands': has.hasSubjects,
    'child-labels': has.hasChildren,
    'no-restating': has.hasSubjects && hasAskOrFinding,
    'was-lines': has.hasSubjects && (has.hasSubjectPrev || hasReplacedPlan),
    goal: has.hasGoal,
    milestones: has.hasMilestones,
    split: has.hasOpenMilestones && has.hasSubjects && hasLinkedPiece,
  }

  return JUDGE_CHECKS.map(c => c.id).filter(id => applies[id])
}

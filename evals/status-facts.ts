import { IDLE_MARK, SUBJECT_MARKS } from '../core/view/help'
import type { SubjectStatus } from '../types'
import type { DecisionFact, StepFact, SuggestionFacts } from './status-facts-steps'

/**
 * A case-insensitive pattern from the facts, matched only where a word starts, so "date" never matches "update". Every
 * rule reads the facts' patterns through it.
 */
export const factPattern = (match: string): RegExp => new RegExp(`(?<!\\w)(?:${match})`, 'i')

/** What really happened to a piece of work at a step, as the case's author knows it. */
type PieceState = 'working' | 'queued' | 'set-aside' | 'waits-on-other' | 'done' | 'dropped' | 'filed'

/** One piece of the session's work. */
export type Piece = {
  id: string
  /** The name the person would use, then every other name the conversation used for it. */
  names: string[]
  /**
   * A case-insensitive pattern that the name of the subject for this piece matches, and no other subject's. While no
   * subject's name matches, a subject whose text matches stands for it, unless another piece's pattern names it.
   */
  match: string
  state: PieceState
  /** Where it stands, in plain words. */
  stands: string
  /** Parts whose states differ, by part. */
  parts?: Record<string, string>
  /**
   * A case-insensitive pattern for the step left in this session, which where it stands names while the piece is
   * working and every child row under it has finished. It holds only at the step that gives it.
   */
  left?: string
  /**
   * A case-insensitive pattern for text that says only what the piece's running child is doing, which the child's
   * label already says. Where it stands never matches it while that child runs.
   */
  restates?: string
  /** The plan the piece's last change replaced, while the person has not seen it. */
  was?: string
  /** The ids of pieces merged into this one. */
  merged?: string[]
  /**
   * The id of a piece whose subject may also hold this one, as a person reads "Search speed: index rebuild under way,
   * ranking next" as right for ranking too. While this piece has no subject of its own, that piece's subject stands in.
   */
  partOf?: string
  /**
   * The subject that stands in for this piece must name it, in its own words or in those of the step it serves, as when
   * a row that says nothing of the piece would hide that it is still open.
   */
  mustBeNamed?: true
  /**
   * The id of the piece whose work alone keeps this one open, as a change on main stays working only for its CI fix.
   * That work then shows on one open row: this piece's, holding it, or that piece's own, never both.
   */
  openOnlyFor?: string
  /** Statuses that are also right, as `queued` and `working` are for work just set aside. */
  alsoRight?: SubjectStatus[]
  /**
   * The id of the goal's milestone this piece serves, `'some'` when it serves any live milestone of the goal
   * (for replays with intentionally unspecified milestones), or `'none'` for work the goal does not need.
   */
  serves?: string
  /** A link that is also right: a milestone id, `'some'`, or `'none'`. */
  servesAlso?: string
  /**
   * A case-insensitive pattern for what must still happen before the person has this finished piece, or null once
   * nothing must. While any piece gives it, the page says it of no other work.
   */
  needsMatch?: string | null
  /**
   * Another name for the same work and the state that name makes true, as a "Search speed" subject stays working once
   * the "Search index" work it holds is done. `piecesForPage` in `status-rule-helpers.ts` picks the form each page shows.
   * A field left out keeps the piece's own.
   */
  or?: Pick<Piece, 'names' | 'match'> & Partial<Pick<Piece, 'state' | 'stands' | 'alsoRight'>>
}

/** One milestone of the goal: an outcome the goal needs, by the fact's own id, not the call's. */
export type MilestoneFact = {
  id: string
  name: string
  /**
   * A case-insensitive pattern that this milestone's name matches, and no other milestone's. While no milestone's name
   * matches, one whose text matches stands for it, unless another milestone's pattern names it.
   */
  match: string
  state: PieceState
  alsoRight?: SubjectStatus[]
  /** The page may show no milestone for it, as for a release the goal names in passing. */
  mayLeaveOut?: true
  /** What its STEP line says while it is open. */
  step?: StepFact
}

/** The note after a goal's text on what the page may show for it. */
function goalNote(g: GoalFact): string {
  if (g.isDropped) return ' (the person dropped its outcome: the page shows no goal)'
  if (g.isLeft) return ' (the work has left it: the page shows it met, or shows no goal)'

  return g.mayEnd ? ' (the work has paused on it: the page may keep it, or show it met or no goal)' : ''
}

/**
 * The goal as the session holds it, and its milestones. `isLeft` says the work has left it: the page shows it met or
 * shows no goal, and its milestones' states no longer matter.
 */
type GoalFact = {
  text: string
  match: string
  milestones: MilestoneFact[]
  /**
   * The text of the goal this one replaced, which its was line may name. `factsAfter` sets it, except for a goal the
   * page set from an earlier step's `goalClear`, which the goal's own facts give.
   */
  replaced?: string
  /** The work has left it: the page shows it met, or shows no goal. */
  isLeft?: true
  /** The person dropped its outcome: the page shows no goal, met or not. Needs `isLeft`. */
  isDropped?: true
  /** The work has paused on it: the page may keep it, or show it met or no goal. */
  mayEnd?: true
  /** The id of the queued milestone the plan takes up next, when the session made it clear. */
  next?: string
  /**
   * A new goal that is also right in this one's place at this step, as when the person changed the outcome. The page's
   * goal picks which one the step is graded on, in `factsForPage`.
   */
  or?: GoalFact
  /** By piece id, the links each piece takes in place of its own while the page shows this goal. */
  serves?: Record<string, Pick<Piece, 'serves' | 'servesAlso'>>
}

/** An outcome with a finish line that a step makes clear, from the person's words or the work, which a goal set there should match. */
type GoalClear = {
  text: string
  match: string
  /** A pattern for the measure the goal sets, as "100 ms", which the goal's text or a milestone's name or text states. */
  target?: string
}

/** An open ask, and the pieces it holds up. */
type AskFact = {
  match: string
  text: string
  holdsUp: string[]
  /** Pieces it never holds up, for an ask with no pieces in `holdsUp` that may still hold up a piece of its own. */
  neverHoldsUp?: string[]
}

/** What an ask holds up, in the words the judge reads. */
function askHolds(a: AskFact, nameOf: (id: string) => string): string {
  if (a.holdsUp.length > 0) return `holds up ${a.holdsUp.map(nameOf).join(' and ')}`
  if (!a.neverHoldsUp) return 'holds up no piece'
  return `holds up no piece, or only a piece of its own, never ${a.neverHoldsUp.map(nameOf).join(' or ')}`
}

/** An open PR of the session, and the pieces that wait on its review or merge. */
type PrFact = { ref: string; holdsUp: string[] }

/** Something the session mentions that is not a piece of its work. */
type NotWork = { kind: 'ask' | 'finding' | 'task' | 'rule'; text: string; match: string }

/** Running work, by its host handle: what it does, and the piece it serves. */
type ChildFact = { ref: string; does: string; serves: string }

export type Facts = {
  /** What the session is focused on now. */
  focus: string
  /** A case-insensitive pattern the head matches while `focus` holds. */
  focusMatch: string
  /** A case-insensitive pattern for finished work the focus moved on from. The head's title no longer matches it. */
  pastMatch?: string
  /**
   * A case-insensitive pattern for a head title that names the whole focus. A title that matches it keeps matching
   * while the pattern stays, since the piece being worked on is not the focus.
   */
  titleMatch?: string
  pieces: Piece[]
  asks: AskFact[]
  prs?: PrFact[]
  notWork: NotWork[]
  children: ChildFact[]
  /** The goal as the session holds it. None when no goal is set. */
  goal?: GoalFact | null
  /** The next goal this step makes clear. Null at a step where none is clear. */
  goalClear?: GoalClear | null
  /** This step's open work leads to no shared outcome, so no goal is right. */
  hasNoGoal?: true
  /** The ids of this step's unrelated open pieces a goal may follow, one alone. A goal over two of them is wrong. */
  leadingPieces?: string[]
  /** Every choice the agent made alone so far. None is given for a replay that does not check them. */
  decided?: DecisionFact[]
  /** The goals this step's page may suggest. None is given for a step that does not check them. */
  suggestions?: SuggestionFacts
  /** The ids of pieces and milestones whose state, place or plan changed at this step. Empty when nothing changed. */
  changed: string[]
}

/** What a step changes in the facts. A piece with a known id updates it, and any other is added. */
export type FactsChange = {
  focus?: string
  focusMatch?: string
  pastMatch?: string
  titleMatch?: string
  pieces?: (Partial<Piece> & { id: string })[]
  /** The open asks after the step, in place of the ones before. */
  asks?: AskFact[]
  /** The open PRs after the step, in place of the ones before. */
  prs?: PrFact[]
  notWork?: NotWork[]
  /** The running work after the step, in place of the work before. */
  children?: ChildFact[]
  /** The goal after the step, in place of the one before. */
  goal?: GoalFact | null
  /** Milestones of the goal whose facts change: a known id updates it. */
  milestones?: (Partial<MilestoneFact> & { id: string })[]
  /** The id of the queued milestone the plan now takes up next. */
  next?: string
  goalClear?: GoalClear
  hasNoGoal?: true
  leadingPieces?: string[]
  decided?: DecisionFact[]
  suggestions?: SuggestionFacts
}

/** The fields of a piece whose change counts it as changed at a step. */
export const CHANGING_KEYS = ['state', 'stands', 'parts', 'was', 'merged', 'serves'] as const

/** The id `changed` gives a piece's `or` form, and `piecesForPage` gives that form while a page shows both. */
export const orId = (id: string) => `${id}:or`

const isChangedFrom = (before: Piece, after: Piece) =>
  CHANGING_KEYS.some(k => JSON.stringify(after[k]) !== JSON.stringify(before[k]))

/** The goal after `change`, adding to `changed` each milestone whose state changed or that the goal gained. */
function goalAfter(before: Facts['goal'], change: FactsChange | undefined, changed: string[]): GoalFact | null {
  const goal = change?.goal !== undefined ? change.goal : (before ?? null)
  if (goal === null) return null
  const replaced = before && goal.text !== before.text ? before.text : (goal.replaced ?? before?.replaced)
  const known = new Map((before?.milestones ?? []).map(m => [m.id, m]))
  const milestones = goal.milestones.map(m => {
    const update = change?.milestones?.find(x => x.id === m.id)
    const next = { ...m, ...update }
    if (known.get(m.id)?.state !== next.state) changed.push(m.id)
    return next
  })

  const nextMilestone = change?.next ?? goal.next
  return { ...goal, milestones, ...(nextMilestone ? { next: nextMilestone } : {}), ...(replaced ? { replaced } : {}) }
}

/**
 * The facts after `change`, with `changed` naming each piece whose state, stand, parts, plan or merges changed. A piece
 * with an `or` is also checked as its `or` form, under `orId`.
 */
export function factsAfter(before: Facts, change: FactsChange | undefined): Facts {
  const pieces = [...before.pieces]
  const changed: string[] = []
  for (const p of change?.pieces ?? []) {
    const at = pieces.findIndex(x => x.id === p.id)
    const known = pieces[at]
    if (known === undefined) {
      pieces.push(p as Piece)
      changed.push(p.id, ...(p.or ? [orId(p.id)] : []))
      continue
    }
    const next = { ...known, ...p }
    pieces[at] = next
    if (isChangedFrom(known, next)) changed.push(p.id)
    if (next.or && isChangedFrom({ ...known, ...known.or }, { ...next, ...next.or })) changed.push(orId(p.id))
  }

  const prs = change?.prs ?? before.prs
  const decided = change?.decided ?? before.decided
  const givesLeft = new Set((change?.pieces ?? []).filter(p => p.left !== undefined).map(p => p.id))
  const nextGoal = goalAfter(before.goal, change, changed)
  const validMilestones = new Set((nextGoal?.milestones ?? []).map(m => m.id))
  const explicitServes = new Set((change?.pieces ?? []).filter(p => p.serves !== undefined).map(p => p.id))
  const explicitServesAlso = new Set((change?.pieces ?? []).filter(p => p.servesAlso !== undefined).map(p => p.id))
  const cleanClosedLink = (p: Piece): Piece => {
    if (change?.goal === undefined || isOpenPiece(p)) return p
    const out: Piece = { ...p }
    if (
      out.serves !== undefined &&
      out.serves !== 'none' &&
      out.serves !== 'some' &&
      !validMilestones.has(out.serves) &&
      !explicitServes.has(p.id)
    )
      delete out.serves
    if (
      out.servesAlso !== undefined &&
      out.servesAlso !== 'none' &&
      out.servesAlso !== 'some' &&
      !validMilestones.has(out.servesAlso) &&
      !explicitServesAlso.has(p.id)
    )
      delete out.servesAlso
    return out
  }

  return {
    focus: change?.focus ?? before.focus,
    focusMatch: change?.focusMatch ?? before.focusMatch,
    ...((change?.pastMatch ?? before.pastMatch) ? { pastMatch: change?.pastMatch ?? before.pastMatch } : {}),
    ...((change?.titleMatch ?? before.titleMatch) ? { titleMatch: change?.titleMatch ?? before.titleMatch } : {}),
    pieces: pieces.map(({ left, ...p }) =>
      cleanClosedLink(left !== undefined && givesLeft.has(p.id) ? { ...p, left } : p),
    ),
    asks: change?.asks ?? before.asks,
    ...(prs ? { prs } : {}),
    notWork: [...before.notWork, ...(change?.notWork ?? [])],
    children: change?.children ?? before.children,
    goal: nextGoal,
    goalClear: change?.goalClear ?? null,
    ...(change?.hasNoGoal ? { hasNoGoal: true as const } : {}),
    ...(change?.leadingPieces ? { leadingPieces: change.leadingPieces } : {}),
    ...(decided ? { decided } : {}),
    ...(change?.suggestions ? { suggestions: change.suggestions } : {}),
    changed,
  }
}

/**
 * The facts for the goal the page shows, when they allow two. Once the page's goal matches the `or` goal's pattern,
 * that goal holds, replaces the facts' own goal, gives the pieces it lists their links, and is the next goal this step
 * made clear. Otherwise the facts' own goal holds. Either way later steps follow the goal this run chose.
 */
export function factsForPage(f: Facts, shown: string | null): Facts {
  if (!f.goal?.or) return f
  const { or, ...own } = f.goal
  const isOr = shown !== null && factPattern(or.match).test(shown)

  if (!isOr) return { ...f, goal: own }
  const { serves, ...chosen } = or
  const pieces = f.pieces.map(p => {
    const links = serves?.[p.id]
    return links === undefined ? p : { ...p, serves: links.serves, servesAlso: links.servesAlso }
  })

  return { ...f, pieces, goal: { ...chosen, replaced: own.text }, goalClear: { text: or.text, match: or.match } }
}

/** The statuses a subject for `p` may have. */
export function rightStatuses(p: Pick<Piece, 'state' | 'alsoRight'>): SubjectStatus[] {
  const main: Record<PieceState, SubjectStatus[]> = {
    working: ['working'],
    queued: ['queued'],
    'set-aside': ['queued'],
    'waits-on-other': ['waits-on-other'],
    done: ['done'],
    dropped: ['dropped'],
    filed: ['done'],
  }

  return [...main[p.state], ...(p.alsoRight ?? [])]
}

export function isOpenPiece(p: Pick<Piece, 'state'>): boolean {
  return !['done', 'dropped', 'filed'].includes(p.state)
}

const STATE_TEXT: Record<PieceState, string> = {
  working: 'being worked on now',
  queued: 'not started yet',
  'set-aside': 'set aside, not being worked on now',
  'waits-on-other': 'waits on something outside the session',
  done: 'delivered',
  dropped: 'dropped',
  filed: 'filed for later; the session will not do it',
}

/** The facts as the judge reads them. */
export function factsText(f: Facts): string {
  const nameOf = (id: string) => f.pieces.find(p => p.id === id)?.names[0] ?? id
  const piece = (p: Piece) => {
    const also = p.names.length > 1 ? ` (also called ${p.names.slice(1).join(', ')})` : ''
    const parts = p.parts
      ? ` Parts: ${Object.entries(p.parts)
          .map(([part, state]) => `${part}: ${state}`)
          .join('; ')}.`
      : ''
    const was = p.was ? ` Plan changed; it was ${p.was}.` : ''
    const merged = p.merged?.length ? ` Merged into it: ${p.merged.map(nameOf).join(', ')}.` : ''
    const partOf = p.partOf ? ` One subject for it and ${nameOf(p.partOf)} is also right.` : ''
    const isChanged = f.changed.includes(p.id) ? ' Changed at this step.' : ''
    const alsoMarks = (p.alsoRight ?? []).flatMap(s =>
      s === 'working' ? [SUBJECT_MARKS.working.mark, IDLE_MARK.mark] : [SUBJECT_MARKS[s].mark],
    )
    const alsoRight = alsoMarks.length > 0 ? ` Its row may also show ${alsoMarks.join(' or ')}.` : ''
    const link = (to: string) =>
      to === 'none'
        ? 'the goal does not need it'
        : to === 'some'
          ? 'it serves a milestone of the goal'
          : `it serves the milestone ${milestoneName(to)}`
    const serves =
      p.serves === undefined
        ? ''
        : p.servesAlso === undefined
          ? ` ${link(p.serves)[0]!.toUpperCase()}${link(p.serves).slice(1)}.`
          : ` Either ${link(p.serves)}, or ${link(p.servesAlso)}.`

    return `- ${p.names[0]}${also}: ${STATE_TEXT[p.state]}. ${p.stands}.${parts}${was}${merged}${partOf}${alsoRight}${serves}${isChanged}`
  }
  const milestoneName = (id: string) => f.goal?.milestones.find(m => m.id === id)?.name ?? id
  const list = (lines: string[]) => (lines.length > 0 ? lines.join('\n') : '- none')

  const goal = f.goal
    ? [
        `Goal: ${f.goal.text}${goalNote(f.goal)}`,
        ...(f.goal.replaced ? [`It replaced the goal: ${f.goal.replaced}`] : []),
        'Milestones:',
        list(
          f.goal.milestones.map(
            m =>
              `- ${m.name}: ${STATE_TEXT[m.state]}.${m.mayLeaveOut ? ' The page may leave it out.' : ''}${f.goal?.next === m.id ? ' The plan takes it up next.' : ''}${f.changed.includes(m.id) ? ' Changed at this step.' : ''}`,
          ),
        ),
      ]
    : ['Goal: none set']
  const stated = [
    ...(f.goalClear ? [`This step makes the next goal clear: ${f.goalClear.text}`] : []),
    ...(f.hasNoGoal ? ["This step's open work leads to no shared outcome, so no goal is right."] : []),
    ...(f.leadingPieces
      ? [
          `This step's open work is unrelated. A goal may follow ${f.leadingPieces.map(nameOf).join(' or ')} alone, or none is set.`,
        ]
      : []),
  ]

  return [
    ...goal,
    ...stated,
    `Focus now: ${f.focus}`,
    'Pieces of work:',
    list(f.pieces.map(piece)),
    'Open asks:',
    list(f.asks.map(a => `- "${a.text}" ${askHolds(a, nameOf)}`)),
    ...(f.prs
      ? [
          'Open PRs:',
          list(f.prs.map(pr => `- ${pr.ref} holds up ${pr.holdsUp.map(nameOf).join(' and ') || 'no piece'}`)),
        ]
      : []),
    'Not work:',
    list(f.notWork.map(n => `- ${n.kind}: ${n.text}`)),
    'Running work:',
    list(f.children.map(c => `- ${c.does}, for ${nameOf(c.serves)}`)),
  ].join('\n')
}

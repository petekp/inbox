import type { Op } from '../core/domain/status'
import { isGoalMet } from '../core/domain/status-goal-gate'
import { applyStatus } from '../core/domain/status-ops'
import { isOpen } from '../core/domain/status-limits'
import { stepOf } from '../core/domain/status-steps'
import { statusPrsOf } from '../core/runtime/session-status'
import type { Milestone, SessionStatus, Subject } from '../types'
import { factPattern, orId, rightStatuses } from './status-facts'
import type { Facts, Piece } from './status-facts'
import type { StepResult } from './status-replay'

/** A word that names a time, which code writes and the model never does. A duration after "under" or "at most" is a measure. */
export const TIME_WORDS =
  /\b(today|yesterday|tonight|tomorrow|this (morning|afternoon|evening|week)|last night|ago|just now|earlier today|(?<!\b(under|below|within|than|most)\s+[\d.,]*|[<≤]\s*[\d.,]*)\d+\s*(m|h|d|min|mins|minutes?|hours?|days?))\b/i

/** A date: a month or weekday name, or a day of the month, as in "by the 14th". */
export const DATE_WORDS =
  /\b(?:January|February|March|April|May|June|July|August|September|October|November|December|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b|\bby the \d{1,2}(?:st|nd|rd|th)\b/

/**
 * What names a thing the work handled rather than where it stands: a command, a path, a commit hash, a ticket or PR
 * number, or a count of things run. Activity in plain words is the judge's to grade.
 */
export const ID_PATTERNS: RegExp[] = [
  /`/,
  /\b[\w-]+\.(?:ts|tsx|js|jsx|json|md|mjs|swift|py|rs|go|sh|css|html)\b/i,
  /\b[0-9a-f]{7,40}\b/,
  /(?:^|\s)#\d+\b|\b[A-Z]{2,}-\d+\b/,
  /(?<![\w.])\d+\s+(?:[\p{L}-]+\s+){0,2}(?:tests?|files?|commits?|lines?|calls?|checks?)\b/iu,
  /\b(?:npm|git) /i,
]

export const STATUS_WORDS = /\b(ready|merged|passes|passing|waiting|shipped|published|done|blocked)\b/i
export const DECISION_WORDS = /\b(needs? your|your (call|decision|answer|input)|decide|waiting on you|awaiting)\b/i
export const NUMBERED = /#\d+\b/g

export const shownOf = (o: SessionStatus | null) => (o?.subjects ?? []).filter(s => s.into === null)

/**
 * The rows a pattern names: those whose name it matches, else those whose text it matches and whose name no other
 * pattern matches, as for an umbrella row whose text names the piece. A row whose text names several pieces stands
 * only for the one it names first.
 */
export function rowsNamed<T extends { name: string; text: string }>(rows: T[], match: string, others: string[]): T[] {
  const pattern = factPattern(match)
  const named = rows.filter(x => pattern.test(x.name))
  if (named.length > 0) return named
  const isOthers = (x: T) => others.some(other => factPattern(other).test(x.name))
  const at = (m: string, text: string) => factPattern(m).exec(text)?.index ?? Infinity
  const isNamedFirst = (x: T) => others.every(other => at(other, x.text) >= at(match, x.text))

  return rows.filter(x => pattern.test(x.text) && !isOthers(x) && isNamedFirst(x))
}

/** The page's subjects that stand for a piece, as `rowsNamed` finds them among the facts' pieces. */
export function subjectsFor(
  p: Pick<Piece, 'id' | 'match'>,
  pieces: Pick<Piece, 'id' | 'match'>[],
  o: SessionStatus | null,
) {
  const others = pieces.filter(x => x.id !== p.id).map(x => x.match)

  return rowsNamed(shownOf(o), p.match, others)
}

/**
 * The piece's own subjects, or while it has none, those that hold the piece its `partOf` names, in either form. For a
 * piece that `mustBeNamed`, only those that name it, or whose step does.
 */
export function subjectsHolding(p: Piece, facts: Pick<Facts, 'pieces'>, o: SessionStatus | null): Subject[] {
  const own = subjectsFor(p, facts.pieces, o)
  const isHolder = (x: Piece) => p.partOf !== undefined && (x.id === p.partOf || x.id === orId(p.partOf))

  if (own.length > 0) return own
  const pattern = factPattern(p.match)
  const stepWords = (s: Subject) => {
    const m = milestonesOf(o).find(x => x.id === o?.serves[s.id])
    const step = m ? stepOf(m) : null

    return [m?.name, m?.text, step?.work, step?.next]
  }
  const isNaming = (s: Subject) => pattern.test([s.name, s.text, ...stepWords(s)].join(' '))

  const holders = facts.pieces.filter(isHolder).flatMap(x => subjectsHolding(x, facts, o))

  return p.mustBeNamed ? holders.filter(isNaming) : holders
}

/**
 * The facts as the page grades them. A piece with an `or` takes its `or` fields while the page's rows show only that
 * form, found as the rules find rows. A row whose name names both forms shows the form it names last, as an English
 * name ends in its head noun: "Search index speed" shows the speed, and "Faster search index" the index. While other
 * rows show both forms, and the forms allow no open status in common, each form is a piece, so each row is graded by
 * the form it shows. Otherwise either form stands for the piece, so two open rows for it fail `piece-once`. Each form
 * counts as changed when `factsAfter` found that form changed. A step carries the facts from before this, so the next
 * page picks again.
 */
export function piecesForPage(f: Facts, o: SessionStatus | null): Facts {
  const rows = shownOf(o)
  const lastEnd = (match: string, name: string) =>
    Math.max(-1, ...[...name.matchAll(new RegExp(factPattern(match).source, 'gi'))].map(m => m.index + m[0].length))
  const formIds = new Set(f.pieces.flatMap(p => (p.or === undefined ? [] : [p.id, orId(p.id)])))
  const isChanged = (id: string) => f.changed.includes(id)
  const picked = f.pieces.flatMap(({ or, ...own }): { piece: Piece; isChanged: boolean }[] => {
    if (or === undefined) return [{ piece: own, isChanged: false }]
    const alt = { ...own, ...or, id: orId(own.id) }
    const others = f.pieces.filter(x => x.id !== own.id).map(x => x.match)
    const isOwnLast = (x: Subject) => lastEnd(own.match, x.name) > lastEnd(or.match, x.name)
    const rowsForAlt = rows.filter(x => !isOwnLast(x))
    const altRows = rowsNamed(rowsForAlt, or.match, [...others, own.match])
    const isOwnShown = rowsNamed(rows, own.match, [...others, or.match]).some(x => !altRows.includes(x))
    const sharesOpen = rightStatuses(own).some(s => isOpen({ status: s }) && rightStatuses(alt).includes(s))
    if (altRows.length === 0) return [{ piece: own, isChanged: isChanged(own.id) }]
    if (!isOwnShown) return [{ piece: { ...alt, id: own.id }, isChanged: isChanged(alt.id) }]
    if (sharesOpen) {
      const piece = { ...own, match: `${own.match}|${or.match}` }
      return [{ piece, isChanged: isChanged(own.id) || isChanged(alt.id) }]
    }
    return [
      { piece: own, isChanged: isChanged(own.id) },
      { piece: alt, isChanged: isChanged(alt.id) },
    ]
  })
  const changed = [...f.changed.filter(id => !formIds.has(id)), ...picked.filter(x => x.isChanged).map(x => x.piece.id)]

  return { ...f, pieces: picked.map(x => x.piece), changed }
}

export const label = (s: Subject) => `"${s.name}: ${s.text}"`

/** Strips a quoted row's volatile description (`"Name: text"` -> `"Name"`) so carry-dedup keys on the entity. */
export const stripRowText = (failure: string): string => failure.replace(/"([^"]*?): [^"]*"/g, '"$1"')

/** An answer's goal lines. Code applies them after its other lines, which decide whether the goal before them is met. */
const GOAL_LINES: ReadonlySet<Op['kind']> = new Set(['goal', 'retire', 'no-goal'])

/** Whether the lines other than goal lines in the Status answer the host applied at this step meet the goal before it. */
export function isMetByAnswer(result: StepResult, page: SessionStatus | null): boolean {
  if (!page?.goal || isGoalMet(page)) return false
  const ops = result.calls.flatMap(c => (c.appliedStatus?.kind === 'ops' ? c.appliedStatus.ops : []))
  const work = ops.filter(op => !GOAL_LINES.has(op.kind))
  if (work.length === 0) return false
  const askIds = new Set(result.session.ledger.items.map(i => i.id))
  const prs = statusPrsOf(result.session)
  const after = applyStatus(page, { kind: 'ops', ops: work }, result.now, askIds, undefined, undefined, prs)

  return after !== null && isGoalMet(after)
}

/** Each piece kept open only for another piece's work whose open row stands beside that piece's own open row. */
export function workShownTwice(facts: Pick<Facts, 'pieces'>, o: SessionStatus | null): string[] {
  return facts.pieces.flatMap(p => {
    const work = facts.pieces.find(x => x.id === p.openOnlyFor)
    if (work === undefined) return []
    const own = subjectsFor(p, facts.pieces, o).filter(isOpen)
    const its = subjectsFor(work, facts.pieces, o).filter(s => isOpen(s) && !own.includes(s))
    return own.length > 0 && its.length > 0
      ? [`${p.names[0]} stays open only for ${work.names[0]} and shows as ${[...own, ...its].map(label).join(' and ')}`]
      : []
  })
}

const SMALL_WORDS = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'its'])

/** The words that tell two names apart: words of three letters or more but a few small ones, and every word with a number. */
export function keyWords(text: string): Set<string> {
  const words = text.toLowerCase().match(/[\p{L}\p{N}.#]+/gu) ?? []

  return new Set(words.filter(w => (w.length >= 3 && !SMALL_WORDS.has(w)) || /\d/.test(w)))
}

export const WORD = /[\p{L}\p{N}]+/gu
const restateWords = (text: string) => new Set((text.toLowerCase().match(WORD) ?? []).filter(w => w.length > 3))

/** Whether `text` has most of the key words of `other`, as a restatement does. */
export function restatesText(text: string, other: string): boolean {
  const mine = restateWords(text)
  const theirs = [...restateWords(other)]

  return theirs.length >= 3 && theirs.filter(w => mine.has(w)).length / theirs.length >= 0.7
}

export function headWords(o: SessionStatus | null): string {
  return o?.head ? `${o.head.title} ${o.head.description}` : ''
}

/**
 * Why the head is off the focus in `facts`: it is not about the focus, or its title or description names finished work
 * the focus moved on from. Both are judged whatever the page draws: a goal hides the title until it is met or removed,
 * the page hides a title that repeats a row's name, and the agent's summary reads both. Null when the head is on the
 * focus.
 */
export function headOffFocus(o: SessionStatus | null, { focusMatch, pastMatch }: Facts): string | null {
  const head = headWords(o)
  if (!factPattern(focusMatch).test(head)) return `the head "${head}" is not about /${focusMatch}/`
  if (!pastMatch || !o?.head) return null
  const past = [o.head.title, o.head.description].find(text => text && factPattern(pastMatch).test(text))

  return past === undefined ? null : `the head "${past}" still names /${pastMatch}/`
}

/** Whether the Status answer the host applied at this step wrote a change. */
export function isAnswerWritten(result: StepResult): boolean {
  const call = result.calls.find(c => c.kind === 'status')

  return call?.appliedStatus?.kind === 'ops'
}

/** Whether the facts keep the title pattern they had before the step, and the head's title matched it then. */
export function isTitleKept(result: StepResult, before: { overview: SessionStatus | null; facts: Facts }): boolean {
  const pattern = result.facts.titleMatch

  return (
    !!pattern && pattern === before.facts.titleMatch && factPattern(pattern).test(before.overview?.head?.title ?? '')
  )
}

/** The goal's milestones, once a goal is set and has them. */
export const milestonesOf = (o: SessionStatus | null): Milestone[] =>
  o?.goal && !o.goal.isAwaitingMilestones ? o.milestones : []

/**
 * The page's milestones that stand for one of the facts' milestones: those its pattern names, else those that hold the
 * subject of a piece that serves it. The model plans its own milestones, so it may name or group the outcomes its own way.
 * A milestone the page may leave out stands only where its pattern names it, since folding it into another leaves it out.
 */
export function milestonesFor(
  m: { id: string; match: string; mayLeaveOut?: true },
  facts: Pick<Facts, 'pieces' | 'goal'>,
  o: SessionStatus | null,
) {
  const others = (facts.goal?.milestones ?? []).filter(x => x.id !== m.id).map(x => x.match)
  const named = rowsNamed(milestonesOf(o), m.match, others)
  if (named.length > 0 || !o || m.mayLeaveOut) return named

  return milestonesHolding(m, facts, o)
}

/** The page's milestones that hold the subject of a piece that serves one of the facts' milestones. */
export function milestonesHolding(m: { id: string }, facts: Pick<Facts, 'pieces'>, o: SessionStatus | null) {
  if (!o) return []
  const serving = facts.pieces.filter(p => p.serves === m.id || p.servesAlso === m.id)
  const held = new Set(serving.flatMap(p => subjectsFor(p, facts.pieces, o)).map(s => o.serves[s.id]))

  return milestonesOf(o).filter(x => held.has(x.id))
}

/**
 * The milestones a piece with no open subject is drawn as, open or closed, when it is the whole of the milestone it
 * serves: the only piece that serves it.
 */
export function wholeMilestonesOf(p: Piece, facts: Pick<Facts, 'pieces' | 'goal'>, o: SessionStatus | null) {
  const m = facts.goal?.milestones.find(x => x.id === p.serves)
  const isWhole = facts.pieces.every(x => x.id === p.id || (x.serves !== p.serves && x.servesAlso !== p.serves))
  if (!m || !isWhole || subjectsFor(p, facts.pieces, o).some(isOpen)) return []

  return milestonesFor(m, facts, o)
}

/** The open milestones a piece is drawn as, as `wholeMilestonesOf` finds them. */
export function milestonesAsPiece(p: Piece, facts: Pick<Facts, 'pieces' | 'goal'>, o: SessionStatus | null) {
  return wholeMilestonesOf(p, facts, o).filter(isOpen)
}

/** Every milestone name the page shows. */
export const milestoneNames = (o: SessionStatus | null): string[] => milestonesOf(o).map(m => m.name)

export function modelTexts(o: SessionStatus | null): string[] {
  const head = o?.head ? [o.head.title, o.head.description] : []
  const goal = [o?.goal?.text ?? '', ...milestoneNames(o)]
  const milestones = milestonesOf(o).flatMap(m => [m.text, m.was ?? ''])

  return [...head, ...goal, ...milestones, ...shownOf(o).flatMap(s => [s.name, s.text, s.was ?? ''])].filter(Boolean)
}

/** Whether a running child's label reads as words, not as a handle. */
export function isPlainLabel(name: string, ref: string): boolean {
  const handle = ref.replace(/^herdr:/, '')
  const words = name.trim().split(/\s+/)

  return name !== handle && !/\w[-_]\w/.test(name) && words.length >= 2
}

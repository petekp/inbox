import type { Decision, Milestone, SessionStatus, StepLine, Subject, SubjectStatus } from '../../types'
import { standingChoices } from './choices'
import { asFinished, pastStepsOf } from './away-note'
import { isInUse } from './away-sentences'
import type { Op } from './status'
import {
  clipWords,
  hasSameWords,
  isFiledForLater,
  isOpen,
  NAME_KEPT,
  nameKey,
  NL,
  PAST_STEPS_KEPT,
  STEP_NEXT_KEPT,
  TEXT_KEPT,
  WHO_KEPT,
  WHO_MAX,
  words,
} from './status-limits'
import type { WorkLinks } from './status-work-links'

const AGENT = /^(?:the\s+)?agent$/i
const PERSON = /^(?:the\s+)?(?:person|user|you)$/i
const EMPTY_FIELD = /^(?:[-–—?]|none|nothing|n\/a)?$/i
const NOBODY = /^(?:both|nobody|no[- ]one)$/i
const AND = /\s*(?:&|\/|\band\b)\s*/i

const isAgentOrPerson = (who: string) => AGENT.test(who) || PERSON.test(who)

/** The parts of "person and agent", or the whole name when a side is someone else, as in "Harbor and Sons". */
function eachOf(who: string): string[] {
  const sides = who.split(AND)

  return sides.every(isAgentOrPerson) ? sides : [who]
}

/** Who has a step, in the order they act: `agent`, `person`, or the name of someone outside the session. */
function stepWho(field: string): string[] {
  return field
    .split(/\s*,\s*(?:and\s+)?(?:then\s+)?|\s+(?:and\s+)?then\s+/i)
    .map(who => who.trim())
    .filter(who => !EMPTY_FIELD.test(who) && !NOBODY.test(who))
    .flatMap(eachOf)
    .map(who => (AGENT.test(who) ? 'agent' : PERSON.test(who) ? 'person' : clipWords(who, WHO_KEPT)))
    .filter((who, n, all) => who !== all[n - 1])
    .slice(0, WHO_MAX)
}

/** Saves a STEP line on its open milestone at `now`. */
export function writeStep(m: Milestone, op: Extract<Op, { kind: 'step' }>, now: number): void {
  if (!isOpen(m) || EMPTY_FIELD.test(op.work)) return
  m.step = {
    who: stepWho(op.who),
    work: clipWords(op.work, NAME_KEPT),
    next: EMPTY_FIELD.test(op.next) ? '' : clipWords(op.next, STEP_NEXT_KEPT),
    at: now,
  }
}

/** What is left of `m`, or null when it is closed, has no STEP line, or changed after its line was written. */
export function stepOf(m: Milestone): StepLine | null {
  const isCurrent = m.step !== undefined && m.step.at >= m.changedAt

  return isCurrent && isOpen(m) ? (m.step ?? null) : null
}

/** `o` without the STEP lines of the milestones `isGone` picks. */
function withoutStepsOf(o: SessionStatus, isGone: (m: Milestone) => boolean): SessionStatus {
  if (!o.milestones.some(isGone)) return o

  return {
    ...o,
    milestones: o.milestones.map(m => {
      if (!isGone(m)) return m
      const { step: _, ...rest } = m
      return rest
    }),
  }
}

/**
 * `o` without the STEP lines written before `now` for work that has since begun or stopped waiting on someone outside
 * the session: who acts next is no longer what they say.
 */
export function withoutOutdatedSteps(o: SessionStatus, last: SessionStatus | null, now: number): SessionStatus {
  const isWaiting = (status: SubjectStatus | undefined) => status === 'waits-on-other'
  const statusBefore = new Map(last?.subjects.map(s => [s.id, s.status]))
  const movedFor = new Set(
    o.subjects.filter(s => isWaiting(s.status) !== isWaiting(statusBefore.get(s.id))).map(s => o.serves[s.id]),
  )

  return withoutStepsOf(o, m => m.step !== undefined && m.step.at < now && movedFor.has(m.id))
}

/** Whether an ask of `links` that `isPicked` picks holds milestone `m` up, itself or through work that serves it. */
export const isHeldByAsk = (
  o: SessionStatus,
  m: Milestone,
  links: Readonly<WorkLinks>,
  isPicked: (ask: string) => boolean,
): boolean =>
  Object.entries(links).some(([ask, held]) => isPicked(ask) && held.some(id => id === m.id || o.serves[id] === m.id))

/**
 * `o` without the STEP lines that start with the person for a step that a closed ask of `links` held up: the person
 * has answered. A line stays while another ask still holds its step up.
 */
export function withoutAnsweredSteps(
  o: SessionStatus,
  links: Readonly<WorkLinks>,
  openAsks: ReadonlySet<string>,
): SessionStatus {
  const isOpenAsk = (ask: string) => openAsks.has(ask)
  const isAnswered = (m: Milestone) =>
    m.step?.who[0] === 'person' &&
    isHeldByAsk(o, m, links, ask => !isOpenAsk(ask)) &&
    !isHeldByAsk(o, m, o.askSubjects, isOpenAsk)

  return withoutStepsOf(o, isAnswered)
}

/** Saves what must still happen before the person has the finished work `w`, or that they have it when `needs` is empty. Returns whether that changed. */
export function writeStillNeeds(w: Subject | Milestone, needs = ''): boolean {
  const before = w.stillNeeds ?? ''
  const after = EMPTY_FIELD.test(needs) ? '' : clipWords(needs, TEXT_KEPT)
  if (hasSameWords(before, after)) return false
  if (after === '') delete w.stillNeeds
  else w.stillNeeds = after

  return true
}

/** The finished work under milestone `m`. */
const doneUnder = (o: SessionStatus, m: Milestone): Subject[] =>
  o.subjects.filter(s => s.status === 'done' && s.into === null && o.serves[s.id] === m.id)

const isNeedOnWork = (o: SessionStatus, m: Milestone): boolean => doneUnder(o, m).some(s => s.stillNeeds)

/** The Status once finished work `s` reached the person: the milestone it serves waits for nothing more either. */
export function clearMilestoneNeed(o: SessionStatus, s: Subject): void {
  const m = o.milestones.find(x => x.id === o.serves[s.id])
  if (m && !isNeedOnWork(o, m)) delete m.stillNeeds
}

/** What must still happen before the person has the finished step `m`, as its need or else its text says. Empty when they have it. */
const needOfStep = (m: Milestone): string => (isInUse(m) ? '' : (m.stillNeeds ?? m.text))

/**
 * `o` with its done milestones added to its past steps, each as of when it finished or last changed. One that the person
 * does not have yet says what it still needs, unless the work that finished it says so. While a typed goal waits for its
 * milestones, the steps it found finished stay as they were kept when it was typed, unless they changed since. One with
 * no work linked is left out while finished work with no link waits for something, since typing the goal took links to
 * open work off, so that work may be its own. A past step that opened again goes, and so does one still to reach the
 * person once a later step of its name is done. Past `PAST_STEPS_KEPT`, the oldest ones the person has go first.
 */
function withPastSteps(o: SessionStatus): SessionStatus {
  const typedAt = o.goal?.isAwaitingMilestones ? o.goal.setAt : -Infinity
  const keptIds = new Set(o.pastSteps?.map(m => m.id))
  const hasUnlinkedNeed = o.subjects.some(
    s => s.status === 'done' && s.into === null && s.stillNeeds && o.serves[s.id] === undefined,
  )
  const isNeedUnclear = (m: Milestone) =>
    typedAt !== -Infinity && hasUnlinkedNeed && needOfStep(m) === '' && doneUnder(o, m).length === 0
  const isKeptAlready = (m: Milestone) => m.status === 'done' && m.changedAt <= typedAt && keptIds.has(m.id)
  const current = o.milestones.filter(m => !isKeptAlready(m))
  const done = current
    .filter(m => m.status === 'done' && !isFiledForLater(m) && !isNeedOnWork(o, m) && !isNeedUnclear(m))
    .map((m): Milestone => {
      const stillNeeds = needOfStep(m)
      return { ...asFinished(o, m), ...(stillNeeds === '' ? {} : { stillNeeds }) }
    })
  const ids = new Set(current.map(m => m.id))
  const doneNames = new Set(current.filter(m => m.status === 'done').map(m => nameKey(m.name)))
  const isReplaced = (m: Milestone) => ids.has(m.id) || (needOfStep(m) !== '' && doneNames.has(nameKey(m.name)))
  const past = o.pastSteps ?? []
  const kept = past.filter(m => !isReplaced(m))
  const isSame = done.length === 0 && kept.length === past.length

  return isSame ? o : { ...o, pastSteps: withinKept([...kept, ...done]) }
}

/** At most `PAST_STEPS_KEPT` of `steps`, oldest first: the ones the person has go before any that still waits. */
function withinKept(steps: Milestone[]): Milestone[] {
  const over = Math.max(0, steps.length - PAST_STEPS_KEPT)
  const oldestInUse = new Set(steps.filter(m => needOfStep(m) === '').slice(0, over))

  return steps.filter(m => !oldestInUse.has(m)).slice(-PAST_STEPS_KEPT)
}

/**
 * `o` after a DONE line at `now` for a past step that the person did not have yet, by its id, or by its name unless a
 * milestone has that name: what it needs now, or that it reached them.
 */
export function withPastStepDone(o: SessionStatus, op: Extract<Op, { kind: 'done' }>, now: number): SessionStatus {
  const key = nameKey(op.ref)
  const isNamed = (m: Milestone) => nameKey(m.name) === key
  const named = o.milestones.some(isNamed) ? undefined : o.pastSteps?.findLast(isNamed)
  const step = o.pastSteps?.find(m => m.id === op.ref) ?? named
  if (step === undefined || needOfStep(step) === '') return o
  const done = { ...step, text: op.text ? clipWords(op.text, TEXT_KEPT) : '' }
  const isNeedChanged = writeStillNeeds(done, op.stillNeeds || needOfStep({ ...done, stillNeeds: undefined }))
  if (!isNeedChanged) return o

  return { ...o, pastSteps: o.pastSteps?.map(m => (m === step ? { ...done, changedAt: now } : m)) }
}

/**
 * The finished step `m` as the person has it, once the work that finished it has reached them since `since`, or null
 * when nothing shows that it did. `serves` links the work to its step. Finished work that did not finish again changes
 * only in what it still needs, as `writeStillNeeds` saves it, so its change then says that it arrived.
 */
function reachedSince(
  o: SessionStatus,
  m: Milestone,
  serves: SessionStatus['serves'],
  since: number,
): Milestone | null {
  const isWaiting = m.status === 'done' && needOfStep(m) !== ''
  if (!isWaiting) return null
  const isLeftBefore = (s: Subject) => s.status === 'dropped' && s.changedAt <= since
  const work = o.subjects.filter(s => serves[s.id] === m.id && !isLeftBefore(s))
  const isAllInUse = work.every(s => s.into === null && isInUse(s))
  const arrived = work.find(s => s.changedAt > since && (s.closedAt ?? Infinity) <= since)
  if (!isAllInUse || arrived === undefined) return null
  const { stillNeeds: _, ...reached } = m

  return isInUse(reached) ? reached : { ...reached, text: arrived.text }
}

/**
 * The milestones of `before` that an Undo brings back into `o`, with what happened to them since `since`, when they
 * were taken away: each finished one as its past step says, or else without its wait once its work has reached the person.
 */
export const withNewsSince = (
  o: SessionStatus,
  before: Pick<SessionStatus, 'milestones' | 'serves'>,
  since: number,
): Milestone[] =>
  before.milestones.map(m => {
    const past = o.pastSteps?.find(x => x.id === m.id)
    if (m.status === 'done' && past !== undefined) return past.changedAt > m.changedAt ? past : m

    return reachedSince(o, m, before.serves, since) ?? m
  })

/** `o` with its done milestones and what each still needs kept, before a change of goal takes the milestones away. */
export const withFinishedKept = (o: SessionStatus): SessionStatus => withPastSteps(withNeedsOnWork(o))

/** `o` with what each of its done milestones still needs saved on the work that finished it. */
function withNeedsOnWork(o: SessionStatus): SessionStatus {
  const needOf = new Map(
    o.milestones.flatMap(m => {
      const work = doneUnder(o, m).at(-1)
      const isMoved = m.status === 'done' && m.stillNeeds && work && !isNeedOnWork(o, m)
      return isMoved ? [[work.id, m.stillNeeds] as const] : []
    }),
  )
  if (needOf.size === 0) return o

  return {
    ...o,
    subjects: o.subjects.map(s => {
      const stillNeeds = needOf.get(s.id)
      return stillNeeds === undefined ? s : { ...s, stillNeeds }
    }),
  }
}

/** The finished work the person does not have yet, steps of earlier goals too, with what must still happen. A milestone whose own work says so is left out. */
export function notInYet(o: SessionStatus): { id: string; name: string; stillNeeds: string }[] {
  const isUnmet = (w: Subject | Milestone) => w.status === 'done' && Boolean(w.stillNeeds)
  const subjects = o.subjects.filter(s => isUnmet(s) && s.into === null)
  const milestones = o.milestones.filter(m => isUnmet(m) && !isNeedOnWork(o, m))

  return [...subjects, ...milestones, ...pastStepsOf(o).filter(isUnmet)].map(({ id, name, stillNeeds = '' }) => ({
    id,
    name,
    stillNeeds,
  }))
}

const inOrder = (text: string): string => [...words(text)].join(' ')

/**
 * The choices the agent made alone with the one `op` gives. One that stands in the same words stays as it was. The same
 * words in another order can say the opposite, as "SQLite, not Postgres", so that choice stands in place of the one
 * kept, as `standingChoices` says. `savedChoices` says how long a save keeps the replaced one.
 */
export function withDecision(kept: readonly Decision[], op: Extract<Op, { kind: 'decided' }>, now: number): Decision[] {
  if (EMPTY_FIELD.test(op.what)) return [...kept]
  const what = clipWords(op.what, STEP_NEXT_KEPT)
  const isStanding = standingChoices(kept).some(d => inOrder(d.what) === inOrder(what))
  if (isStanding) return [...kept]

  return [...kept, { at: now, what, why: EMPTY_FIELD.test(op.why) ? '' : clipWords(op.why, STEP_NEXT_KEPT) }]
}

/** Whether an answer writes a choice the agent made alone, one already kept included. */
export const hasChoiceIn = (ops: readonly Op[]): boolean =>
  ops.some(op => op.kind === 'decided' && !EMPTY_FIELD.test(op.what))

/** The input blocks for the steps left, the finished work the person lacks, and the choices already written. */
export function stepBlocks(o: SessionStatus | null): string[] {
  if (o === null) return []
  const hasSteps = o.goal !== null && !o.goal.isAwaitingMilestones
  const steps = (hasSteps ? o.milestones : []).filter(isOpen).map(m => {
    const step = stepOf(m)
    return step === null
      ? `${m.id} | ?`
      : [m.id, step.who.join(', then ') || '-', step.work, step.next || '-'].join(' | ')
  })
  const notIn = notInYet(o).map(w => [w.id, w.name, w.stillNeeds].join(' | '))
  const choices = standingChoices(o.decided ?? []).map(d => `${d.what} | ${d.why || '-'}`)
  const block = (tag: string, lines: string[]) =>
    lines.length === 0 ? [] : [`<${tag}>${NL}${lines.join(NL)}${NL}</${tag}>`]

  return [...block('steps', steps), ...block('not-in', notIn), ...block('decided', choices)]
}

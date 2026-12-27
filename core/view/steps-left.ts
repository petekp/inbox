import type { Child, Item, Milestone, Session, SessionStatus, Subject } from '../../types'
import { absenceOf } from '../domain/presence'
import { isChildRunning } from '../domain/status-children'
import { EMPTY_SESSION_STATUS, isOpen, OPEN_SUBJECTS } from '../domain/status-limits'
import { prsHolding } from '../domain/status-prs'
import { goalBar } from './goal-bar'
import type { GoalBar } from './goal-bar'
import { askMarkOf, SUBJECT_MARKS } from './help'
import type { StatusTone } from './help'
import { asksLinkedTo, goalPage, heldWorkOf } from './status-goal-page'
import type { MilestoneRow } from './status-goal-page'
import { linkRows, linksOf, NO_LINK_TARGETS, subjectLinksOf } from './status-links'
import type { LinkTargets, StatusLink } from './status-links'
import type { StatusRow } from './status-page'
import { askRows, childRow, childrenOf, isChildWorking, partRows, textBeyondName } from './status-page-parts'
import type { ListContext, StatusAskRow } from './status-page-parts'
import { emptySession } from './session-files'
import { isFinishedMilestone } from './status-work-folds'
import { stepsNote } from './steps-note'
import type { StepsNote } from './steps-note'
import { stepsSummary, stoppedOf } from './steps-summary'
import type { StepHold, StepsStop } from './steps-summary'
import { withTeam } from './steps-team'
import type { StepsTeam, TeamNeed } from './steps-team'

/** Who has a step: the person, in the tone of the ask that waits on them, or the agent. */
export type StepOwner = { text: 'You' | 'Agent'; tone: 'needsYou' | 'tasks' | null }

/** One step the goal still needs. Its `rows` hang under it: the ask that holds it up, its PRs, and a delegate that waits on the person. */
export type StepRow = {
  id: string
  mark: string
  tone: StatusTone
  isRunning: boolean
  name: string
  owner: StepOwner | null
  text: string | null
  /** When it changed, if that was while the person was away, so a look tints its name on `stepClock`. Null otherwise. */
  changedAwayAt: number | null
  rows: StatusRow[]
}

/**
 * An ask that holds up no step, with its View button. `text` names its session on the page of the coordinator that runs
 * that session, and says it is outside the goal when the Status call said so.
 */
export type LooseAskRow = {
  id: string
  mark: string
  tone: 'needsYou' | 'tasks'
  name: string
  text: string | null
  ask: StatusAskRow['ask']
}

const STEP_FOLD_IDS = { done: 'steps-done', running: 'also-running', open: 'more-open' } as const
type StepFoldId = (typeof STEP_FOLD_IDS)[keyof typeof STEP_FOLD_IDS]

/** Rows behind one line, which the person opens in place. */
export type StepsFold = { id: StepFoldId; text: string; rows: StatusRow[] }

/** A label over rows. A null text draws the rule alone. */
type StepsPart = { text: string | null; rows: StatusRow[]; folds: StepsFold[] }

/** What the Status tab shows: what is left of the goal, who has each step, and what needs the person. */
export type StepsPage = {
  goal: { text: string; isMet: boolean; was: string | null; bar: GoalBar | null } | null
  /** The lines under the bar, as one paragraph that code writes from saved facts. Null when the page shows it all. */
  summary: string | null
  /** Set while the agent's work stopped before it finished. */
  stop: StepsStop | null
  note: StepsNote | null
  steps: StepRow[]
  /** The fold of finished steps, "3 done". Null with none, and on a met goal, whose bar shows them all done. */
  done: StepsFold | null
  /** What needs the person and holds up no step. */
  needsYou: { text: string; asks: LooseAskRow[]; rows: StatusRow[] } | null
  /** Work that serves no step the goal still needs. */
  other: StepsPart | null
}

const NOT_IN_GOAL_TEXT = 'Not part of this goal'

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

type Work = { o: SessionStatus; items: readonly Item[]; now: number; targets: LinkTargets; isTurnRunning: boolean }

const servingOf = (o: SessionStatus, m: Milestone): Subject[] =>
  o.subjects.filter(x => x.into === null && o.serves[x.id] === m.id)

/** `o` with each helper of work that was merged into other work linked to that work. */
function withMergedWork(o: SessionStatus): SessionStatus {
  const byId = new Map(o.subjects.map(x => [x.id, x]))
  const keptOf = (id: string, passed: readonly string[] = []): string => {
    const into = byId.get(id)?.into ?? null
    return into === null || passed.includes(into) ? id : keptOf(into, [...passed, id])
  }

  return { ...o, children: o.children.map(c => (c.subjectId === null ? c : { ...c, subjectId: keptOf(c.subjectId) })) }
}

const isBlocked = (c: Child): boolean => c.endedAt === null && c.delegateState === 'blocked'

/** Whether helper `c` waits on the person and no row of its session says so. */
const isBlockedAlone = (c: Child, needs: readonly TeamNeed[]): boolean =>
  isBlocked(c) && !needs.some(n => n.childId === c.id)

/** The PRs in the way of a step: its own, then those of its open work, each once. */
function stepLinks(m: Milestone, { o, items, targets }: Work): StatusLink[] {
  const ofWork = servingOf(o, m)
    .filter(isOpen)
    .flatMap(x => subjectLinksOf(x, asksLinkedTo(items, o.askSubjects, x.id).length > 0, targets, prsHolding(o, x.id)))
  const all = [...linksOf(m, targets, prsHolding(o, m.id)), ...ofWork]

  return all.filter((link, n) => all.findIndex(other => other.to.id === link.to.id) === n)
}

/** What holds up the first step that waits on a PR or on someone else. */
function holdOf(openSteps: readonly Milestone[], work: Work): StepHold | null {
  for (const m of openSteps) {
    if (stepLinks(m, work).some(link => link.to.tab === 'prs')) return { text: null }
    if (m.status === 'waits-on-other') return { text: `“${m.name}” waits on someone else.` }
  }

  return null
}

type HangingRow = Extract<StatusRow, { kind: 'ask' | 'link' | 'child' }>

const askRowsOf = (stepId: string, item: Item): HangingRow[] =>
  askRows(stepId, { id: item.id, kind: item.kind }, [item], 1, null).map(r => ({ ...r, id: `${stepId}-${item.id}` }))

const needRowOf = (stepId: string, { mark, tone, text, ask, from }: TeamNeed): HangingRow => ({
  kind: 'ask',
  id: `${stepId}-${ask.id}`,
  depth: 1,
  mark,
  tone,
  text: oneLine(text),
  ask,
  ...(from === null ? {} : { from }),
  branch: null,
})

/** The rows under a step, each with its place on the step's connector. */
const joined = (rows: HangingRow[]): StatusRow[] =>
  rows.map((r, n) => ({ ...r, branch: n === rows.length - 1 ? 'last' : 'mid' }))

/** What waits on the person under a step: this session's asks, and what the sessions it runs hold. */
type StepWaits = { asks: Item[]; needs: TeamNeed[] }

function stepRow(row: MilestoneRow, m: Milestone, waits: StepWaits, work: Work, awaySince: number | null): StepRow {
  const { o, now } = work
  const { asks, needs } = waits
  const children = servingOf(o, m).flatMap(x => childrenOf(o.children, x))
  const waiting = children.filter(c => isBlockedAlone(c, needs) && isChildRunning(c, now))
  const isAgentOnIt = row.mark === SUBJECT_MARKS.working.mark
  const isPersonNeeded = waiting.length > 0 || needs.some(n => n.tone === 'needsYou')
  const needTone = isPersonNeeded ? 'needsYou' : needs.length > 0 ? 'tasks' : null
  const ownTone = row.tone === 'needsYou' || row.tone === 'tasks' ? row.tone : null
  const heldTone = needTone === 'needsYou' ? needTone : (ownTone ?? needTone)
  const isHeld = asks.length + needs.length + waiting.length > 0
  const owner: StepOwner | null =
    isHeld && heldTone ? { text: 'You', tone: heldTone } : isAgentOnIt ? { text: 'Agent', tone: null } : null

  return {
    id: m.id,
    mark: row.mark,
    tone: needTone === null ? row.tone : heldTone,
    isRunning: isAgentOnIt,
    name: m.name,
    owner,
    text: textBeyondName(m.name, row.text),
    changedAwayAt: awaySince !== null && m.changedAt > awaySince ? m.changedAt : null,
    rows: joined([
      ...asks.flatMap(item => askRowsOf(m.id, item)),
      ...needs.map(n => needRowOf(m.id, n)),
      ...linkRows(m.id, stepLinks(m, work), 1, null),
      ...waiting.map(c => childRow(c, null, 1)),
    ]),
  }
}

const doneRow = (row: MilestoneRow): StatusRow => ({
  kind: 'subject',
  id: row.id,
  depth: 0,
  mark: row.mark,
  tone: row.tone,
  isRunning: false,
  name: row.name,
  text: null,
  stall: null,
  merged: null,
  was: null,
  hasChildren: false,
  foldCount: 0,
  standsFor: null,
  ask: null,
})

function doneFold(finished: MilestoneRow[]): StepsFold | null {
  const dropped = finished.filter(m => m.place === 'dropped').length
  const done = finished.length - dropped
  const text = [...(done > 0 ? [`${done} done`] : []), ...(dropped > 0 ? [`${dropped} dropped`] : [])].join(', ')

  return finished.length === 0 ? null : { id: STEP_FOLD_IDS.done, text, rows: finished.map(doneRow) }
}

const sessionRow = ({ id, name }: StepsTeam['running'][number]): StatusRow => ({
  kind: 'child',
  id,
  depth: 0,
  ...SUBJECT_MARKS.working,
  isRunning: true,
  name,
  text: null,
  branch: null,
})

/** The open work that serves no open step, as running rows and the rest. `sessions` run apart from this one's Status. */
function otherWork(
  work: Work,
  openSteps: Milestone[],
  listedAsks: Item[],
  isGoalOpen: boolean,
  sessions: StepsTeam['running'],
): StepsPart | null {
  const { o, items, now, targets, isTurnRunning } = work
  const stepIds = new Set(openSteps.map(m => m.id))
  const servesStep = (x: Subject) => stepIds.has(o.serves[x.id] ?? '')
  const open = o.subjects
    .filter(x => x.into === null && isOpen(x) && !servesStep(x))
    .sort((x, y) => y.changedAt - x.changedAt)
  const live = o.children.filter(c => isChildRunning(c, now) && c.delegateState !== 'finished')
  const isRunning = (x: Subject) => x.status === 'working' || childrenOf(live, x).some(isChildWorking)
  const ctx: ListContext = {
    isNew: () => false,
    isHeld: () => false,
    holdKindsOf: () => [],
    askSettingMarkOf: () => null,
    items,
    linksOf: x => subjectLinksOf(x, asksLinkedTo(items, o.askSubjects, x.id).length > 0, targets, prsHolding(o, x.id)),
    milestoneLinksOf: () => [],
    running: [],
    isFinishedApart: true,
    isTurnRunning,
    now,
  }
  const rowsOf = (subjects: Subject[]) =>
    partRows(subjects, ctx, 0).map(r =>
      r.kind === 'subject'
        ? { ...r, isRunning: r.isRunning || live.some(c => c.subjectId === r.id && isChildWorking(c)) }
        : r,
    )
  const holderOf = (c: Child) => o.subjects.find(x => x.id === c.subjectId)
  const loose = live.filter(c => {
    const holder = holderOf(c)
    return isChildWorking(c) && (holder === undefined || (!isOpen(holder) && !servesStep(holder)))
  })
  const running = open.filter(isRunning)
  const isShownByAsk = (x: Subject) => listedAsks.some(i => (o.askSubjects[i.id] ?? []).includes(x.id))
  const rest = open.filter(x => !isRunning(x) && !isShownByAsk(x))
  const restFold = (more: Subject[]): StepsFold[] =>
    more.length === 0 ? [] : [{ id: STEP_FOLD_IDS.open, text: `${more.length} more open`, rows: rowsOf(more) }]
  const looseRows: StatusRow[] = [...loose.map(c => childRow(c, null, 0)), ...sessions.map(sessionRow)]
  const runningCount = running.length + looseRows.length
  if (runningCount + rest.length === 0) return null
  if (!isGoalOpen) {
    const shown = running.slice(0, OPEN_SUBJECTS)
    const rows = [...rowsOf(shown), ...looseRows]

    return {
      text: rows.length > 0 ? 'Running now' : null,
      rows,
      folds: restFold([...running.slice(OPEN_SUBJECTS), ...rest]),
    }
  }
  const runningFold: StepsFold[] =
    runningCount === 0
      ? []
      : [{ id: STEP_FOLD_IDS.running, text: `Also running: ${runningCount}`, rows: [...rowsOf(running), ...looseRows] }]

  return { text: null, rows: [], folds: [...runningFold, ...restFold(rest)] }
}

function looseAsks(work: Work, isGoalOpen: boolean): LooseAskRow[] {
  const { o, items } = work

  return items.map(item => {
    const links = o.askSubjects[item.id] ?? []
    const isOutside = links.length > 0 && links.every(id => o.serves[id] === 'none')

    return {
      id: `loose-${item.id}`,
      ...askMarkOf(item.kind),
      name: oneLine(item.ask),
      text: isGoalOpen && isOutside ? NOT_IN_GOAL_TEXT : null,
      ask: { id: item.id, kind: item.kind },
    }
  })
}

/** What the sessions a coordinator runs hold and no step waits on, as rows of "Also needs you". */
const looseNeeds = (needs: readonly TeamNeed[], work: Work, isGoalOpen: boolean): LooseAskRow[] =>
  needs.map(({ mark, tone, text, ask, from, childId }) => {
    const subjectId = work.o.children.find(c => c.id === childId)?.subjectId
    const isOutside = isGoalOpen && subjectId != null && work.o.serves[subjectId] === 'none'
    const notes = [...(from === null ? [] : [from]), ...(isOutside ? [NOT_IN_GOAL_TEXT] : [])]

    return { id: `loose-${ask.id}`, mark, tone, name: oneLine(text), text: notes.join(' · ') || null, ask }
  })

const isRunningWork = (row: StatusRow): row is Extract<StatusRow, { kind: 'subject' }> =>
  row.kind === 'subject' && row.isRunning

/** The page of session `s`. `team` is what the sessions it runs hold, on a coordinator's own page. */
export function stepsPage(
  s: Session,
  now: number,
  targets: LinkTargets,
  isTurnFresh: boolean,
  team: StepsTeam | null = null,
): StepsPage {
  const needs = team?.needs ?? []
  const own = s.ledger.overview
  const linked = own && withMergedWork(own)
  const saved = linked !== null && team !== null ? withTeam(linked, team) : linked
  const o = saved ?? EMPTY_SESSION_STATUS
  const { items } = s.ledger
  const isTurnRunning = s.presence.isTurnRunning && isTurnFresh
  const { goal } = goalPage(saved, items, isTurnRunning)
  const isGoalOpen = goal !== null && !goal.isMet
  const work: Work = { o, items, now, targets, isTurnRunning }
  const absence = absenceOf(s, now)
  const isReturning = absence !== null && absence.read === null
  const milestoneOf = (row: MilestoneRow) => o.milestones.find(m => m.id === row.id)
  const all = goal?.milestones ?? []
  const openSteps = isGoalOpen
    ? all
        .filter(row => !isFinishedMilestone(row))
        .flatMap(row => {
          const m = milestoneOf(row)
          return m ? [{ row, m }] : []
        })
    : []
  const stepOfAsk = new Map(
    items.flatMap(item => {
      const held = heldWorkOf(o, item.id).map(w => w.id)
      const step = openSteps.find(({ m }) => held.some(id => id === m.id || o.serves[id] === m.id))
      return step ? [[item.id, step.m.id] as const] : []
    }),
  )
  const stepOfNeed = ({ childId }: TeamNeed) => {
    const subjectId = o.children.find(c => c.id === childId)?.subjectId
    return openSteps.find(({ m }) => subjectId != null && o.serves[subjectId] === m.id)?.m.id ?? null
  }
  const steps = openSteps.map(({ row, m }) =>
    stepRow(
      row,
      m,
      { asks: items.filter(i => stepOfAsk.get(i.id) === m.id), needs: needs.filter(n => stepOfNeed(n) === m.id) },
      work,
      isReturning ? absence.at : null,
    ),
  )
  const toneOf = new Map(steps.map(x => [x.id, x.tone]))
  const barRows = all.map(row => ({ ...row, tone: toneOf.get(row.id) ?? row.tone }))
  const outsideAsks = items.filter(i => !stepOfAsk.has(i.id))
  const outsideNeeds = needs.filter(n => stepOfNeed(n) === null)
  const asks = [
    ...looseAsks({ ...work, items: outsideAsks }, isGoalOpen),
    ...looseNeeds(outsideNeeds, work, isGoalOpen),
  ]
  const openStepIds = new Set(openSteps.map(({ m }) => m.id))
  const waitingDelegates = o.children.filter(c => isBlockedAlone(c, needs) && isChildRunning(c, now))
  const blocked = waitingDelegates
    .filter(c => !openStepIds.has(o.serves[c.subjectId ?? ''] ?? ''))
    .map(c => childRow(c, null, 0))
  const finished = all.filter(isFinishedMilestone)
  const stop = stoppedOf(s)
  const sessions = team?.running ?? []
  const other = otherWork(
    work,
    openSteps.map(({ m }) => m),
    outsideAsks,
    isGoalOpen,
    sessions,
  )
  const working = o.children.filter(c => isChildRunning(c, now) && isChildWorking(c))
  const isAnythingRunning = isTurnRunning || working.length + sessions.length > 0
  const isGoalWorkRunning = isTurnRunning || sessions.length > 0 || working.some(c => o.serves[c.subjectId ?? ''] !== 'none')
  const otherRows = other === null ? [] : [...other.rows, ...other.folds.flatMap(f => f.rows)]
  const otherRunning = otherRows.filter(isRunningWork)

  return {
    goal: goal && { text: goal.text, isMet: goal.isMet, was: goal.was, bar: goalBar(barRows, goal.isMet) },
    summary: stepsSummary({
      s,
      now,
      goal: goal && { isMet: goal.isMet, hasSteps: all.some(m => m.place !== 'dropped') },
      isPersonNeeded: items.length + needs.length + waitingDelegates.length > 0,
      stop,
      isAnythingRunning,
      isGoalWorkRunning,
      hold: holdOf(
        openSteps.map(({ m }) => m),
        work,
      ),
      isTurnRunning,
      isAgentShown: steps.some(x => x.owner?.text === 'Agent'),
      runningUnseen: steps.find(x => x.isRunning)?.name ?? (otherRunning.length === 1 ? (otherRunning[0]?.name ?? null) : null),
      isStepHeld: stepOfAsk.size > 0 || outsideNeeds.length < needs.length,
      isAllRead: team?.isAllRead ?? true,
    }),
    stop,
    note: absence && saved ? stepsNote(saved, absence, now) : null,
    steps,
    done: isGoalOpen ? doneFold(finished) : null,
    needsYou:
      asks.length + blocked.length === 0
        ? null
        : { text: isGoalOpen ? 'Also needs you' : 'Needs you', asks, rows: blocked },
    other,
  }
}

/** What the sessions a coordinator runs hold, for its page while its own Status can't be read. */
export function teamParts(team: StepsTeam): Pick<StepsPage, 'needsYou' | 'other'> {
  const { needsYou, other } = stepsPage(emptySession(), 0, NO_LINK_TARGETS, false, team)

  return { needsYou, other }
}

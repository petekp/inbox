import type { Child, Item, Milestone, Session, SessionStatus, Subject } from '../../types'
import { absenceOf } from '../domain/presence'
import { isChildRunning } from '../domain/status-children'
import { EMPTY_SESSION_STATUS, isOpen, OPEN_SUBJECTS } from '../domain/status-limits'
import { notInYet, stepOf } from '../domain/status-steps'
import { repliedChoices } from './choice-reply'
import { goalBar } from './goal-bar'
import type { GoalBar } from './goal-bar'
import { askMarkOf, SUBJECT_MARKS } from './help'
import type { StatusTone } from './help'
import { isMilestoneRunning, goalPage, heldWorkOf } from './status-goal-page'
import type { MilestoneRow } from './status-goal-page'
import { linkRows, NO_LINK_TARGETS } from './status-links'
import type { LinkTargets } from './status-links'
import type { StatusRow } from './status-page'
import { askRows, childRow, childrenOf, isChildWorking, partRows, textBeyondName } from './status-page-parts'
import type { ListContext, StatusAskRow } from './status-page-parts'
import { emptySession } from './session-files'
import { isFinishedMilestone } from './status-work-folds'
import {
  holdText,
  isAskJustClosed,
  isNamedLikeStep,
  linksOfWork,
  servingOf,
  stepLinks,
  stepName,
  waitingWorkOf,
} from './steps-holds'
import type { Work } from './steps-holds'
import { stepsNote } from './steps-note'
import type { StepsNote } from './steps-note'
import { stepsSummary, stoppedOf } from './steps-summary'
import type { StepsStop } from './steps-summary'
import { withTeam } from './steps-team'
import type { StepsTeam, TeamNeed } from './steps-team'
import type { ViewSync } from './sync-state'

/** Who has a step: the person, in the tone of the ask that waits on them, or each one who still acts on it, in order. */
export type StepOwner = { text: string; tone: 'needsYou' | 'tasks' | null }

/**
 * One step the goal still needs. Its `rows` hang under it: the ask that holds it up, its PRs, its work that waits on
 * someone else, and a delegate that waits on the person.
 */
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
  /** Finished work the person does not have yet, each with what must still happen. */
  notIn: { text: string; rows: StatusRow[] } | null
  /** Work that serves no step the goal still needs. */
  other: StepsPart | null
}

const NOT_IN_GOAL_TEXT = 'Not part of this goal'
const NOT_IN_TEXT = 'Built, not in use yet'

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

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

type HangingRow = Extract<StatusRow, { kind: 'ask' | 'link' | 'child' }>

const askRowsOf = (stepId: string, item: Item): HangingRow[] =>
  askRows(stepId, { id: item.id, kind: item.kind }, [item], 1, null).map(r => ({ ...r, id: `${stepId}-${item.id}` }))

const waitingRowOf = (x: Subject): HangingRow => ({
  kind: 'child',
  id: x.id,
  depth: 1,
  ...SUBJECT_MARKS['waits-on-other'],
  isRunning: false,
  name: x.name,
  text: textBeyondName(x.name, x.text),
  branch: null,
})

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

const AGENT_TEXT = 'Agent'

/**
 * Who the STEP line says still acts, as "Agent, then you". A step under way is the agent's now, whatever the line says,
 * and a person who has answered what held it up has no part left ahead of the others.
 */
function ownerText(who: readonly string[], isAgentOnIt: boolean, hasPersonAnswered: boolean): string | null {
  if (isAgentOnIt && who[0] !== 'agent') return AGENT_TEXT
  const left = hasPersonAnswered && who[0] === 'person' ? who.slice(1) : who
  const text = left.map(x => (x === 'person' ? 'you' : x)).join(', then ')

  return text === '' ? null : text.charAt(0).toUpperCase() + text.slice(1)
}

function stepRow(row: MilestoneRow, m: Milestone, waits: StepWaits, work: Work, awaySince: number | null): StepRow {
  const { o, now } = work
  const { asks, needs } = waits
  const children = servingOf(o, m).flatMap(x => childrenOf(o.children, x))
  const waiting = children.filter(c => isBlockedAlone(c, needs) && isChildRunning(c, now))
  const waitingWork = waitingWorkOf(m, work)
  const namedLikeStep = waitingWork.find(x => isNamedLikeStep(m, x))
  const isAgentOnIt = isMilestoneRunning(row)
  const isPersonNeeded = waiting.length > 0 || needs.some(n => n.tone === 'needsYou')
  const needTone = isPersonNeeded ? 'needsYou' : needs.length > 0 ? 'tasks' : null
  const ownTone = row.tone === 'needsYou' || row.tone === 'tasks' ? row.tone : null
  const heldTone = needTone === 'needsYou' ? needTone : (ownTone ?? needTone)
  const isHeld = asks.length + needs.length + waiting.length > 0
  const line = stepOf(m)
  const name = stepName(m)
  const acting = ownerText(line?.who ?? [], isAgentOnIt, isAskJustClosed(m, work))
  const owner: StepOwner | null =
    isHeld && heldTone ? { text: 'You', tone: heldTone } : acting === null ? null : { text: acting, tone: null }

  return {
    id: m.id,
    mark: row.mark,
    tone: needTone === null ? row.tone : heldTone,
    isRunning: isAgentOnIt,
    name,
    owner,
    text:
      textBeyondName(name, line?.next) ?? textBeyondName(name, row.text) ?? textBeyondName(name, namedLikeStep?.text),
    changedAwayAt: awaySince !== null && m.changedAt > awaySince ? m.changedAt : null,
    rows: joined([
      ...asks.flatMap(item => askRowsOf(m.id, item)),
      ...needs.map(n => needRowOf(m.id, n)),
      ...linkRows(m.id, stepLinks(m, work), 1, null),
      ...waitingWork.filter(x => !isNamedLikeStep(m, x)).map(waitingRowOf),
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
  standsFor: null,
  ask: null,
})

function doneFold(finished: MilestoneRow[]): StepsFold | null {
  const dropped = finished.filter(m => m.place === 'dropped').length
  const done = finished.length - dropped
  const text = [...(done > 0 ? [`${done} done`] : []), ...(dropped > 0 ? [`${dropped} dropped`] : [])].join(', ')

  return finished.length === 0 ? null : { id: STEP_FOLD_IDS.done, text, rows: finished.map(doneRow) }
}

/** The finished work the person does not have yet. Work named like a step it finished has no row of its own. */
function notInPart(o: SessionStatus): StepsPage['notIn'] {
  const all = notInYet(o)
  const shown = all.filter((w, n) => !all.slice(n + 1).some(later => textBeyondName(later.name, w.name) === null))
  const rows = shown.map(({ id, name, stillNeeds }): StatusRow => ({
    kind: 'subject',
    id: `not-in-${id}`,
    depth: 0,
    ...SUBJECT_MARKS['waits-on-other'],
    isRunning: false,
    name,
    text: stillNeeds,
    stall: null,
    merged: null,
    was: null,
    hasChildren: false,
    standsFor: id,
    ask: null,
  }))

  return rows.length === 0 ? null : { text: NOT_IN_TEXT, rows }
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
  const { o, items, now, isTurnRunning } = work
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
    linksOf: x => linksOfWork(x, work),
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
      text: rows.length > 0 ? 'Under way' : null,
      rows,
      folds: restFold([...running.slice(OPEN_SUBJECTS), ...rest]),
    }
  }
  const runningFold: StepsFold[] =
    runningCount === 0
      ? []
      : [
          {
            id: STEP_FOLD_IDS.running,
            text: `Also under way: ${runningCount}`,
            rows: [...rowsOf(running), ...looseRows],
          },
        ]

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

/** What the page reads of how current the session's sources are. */
type StepsSync = Pick<ViewSync, 'turn' | 'openDialog'>

/**
 * The page of session `s`. `team` is what the sessions it runs hold, on a coordinator's own page. `heldRows` are the
 * rows with an open field or a draft in the look.
 */
export function stepsPage(
  s: Session,
  now: number,
  targets: LinkTargets,
  sync: StepsSync,
  team: StepsTeam | null = null,
  heldRows: readonly string[] = [],
): StepsPage {
  const needs = team?.needs ?? []
  const own = s.ledger.overview
  const linked = own && withMergedWork(own)
  const saved = linked !== null && team !== null ? withTeam(linked, team) : linked
  const o = saved ?? EMPTY_SESSION_STATUS
  const { items } = s.ledger
  const isTurnKnown = sync.turn.is === 'fresh'
  const isTurnRunning = s.presence.isTurnRunning && isTurnKnown
  const { goal } = goalPage(saved, items, isTurnRunning)
  const isGoalOpen = goal !== null && !goal.isMet
  const work: Work = { o, items, now, targets, isTurnRunning }
  const absence = absenceOf(s, now)
  const { lastActions, sent } = s
  const replies = { lastActions, sent, choices: repliedChoices(lastActions, now, heldRows) }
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
  const isEveryHelperEnded = o.children.every(c => c.endedAt !== null) && team?.mayRunSessions !== true
  const isGoalWorkRunning =
    isTurnRunning || sessions.length > 0 || working.some(c => o.serves[c.subjectId ?? ''] !== 'none')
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
      isAllWorkEnded: isTurnKnown && !isTurnRunning && isEveryHelperEnded,
      isGoalWorkRunning,
      hold: holdText(
        openSteps.map(({ m }) => m),
        work,
      ),
      isTurnRunning,
      isAgentShown: steps.some(x => x.isRunning && x.owner !== null && x.owner.tone === null),
      runningHeld: steps.find(x => x.isRunning && x.owner?.tone)?.name ?? null,
      runningUnseen: otherRunning.length === 1 ? (otherRunning[0]?.name ?? null) : null,
      isStepHeld: stepOfAsk.size > 0 || outsideNeeds.length < needs.length,
      openDialog: sync.openDialog,
    }),
    stop,
    note: saved ? stepsNote(saved, absence, now, new Map(steps.map(x => [x.id, x])), replies) : null,
    steps,
    done: isGoalOpen ? doneFold(finished) : null,
    needsYou:
      asks.length + blocked.length === 0
        ? null
        : { text: isGoalOpen ? 'Also needs you' : 'Needs you', asks, rows: blocked },
    notIn: notInPart(o),
    other,
  }
}

const NO_TURN: StepsSync = { turn: { is: 'fresh' }, openDialog: null }

/** What the sessions a coordinator runs hold, for its page while its own Status can't be read. */
export function teamParts(team: StepsTeam): Pick<StepsPage, 'needsYou' | 'notIn' | 'other'> {
  const { needsYou, notIn, other } = stepsPage(emptySession(), 0, NO_LINK_TARGETS, NO_TURN, team)

  return { needsYou, notIn, other }
}

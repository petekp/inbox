import { isChoiceId } from '../domain/choices'
import { GOAL_RESULT_ID } from '../domain/goal-result'
import type { SessionView } from './session-view'
import { GOAL_KEYS_ID, goalKeyPlan, statusKeyPlan, toggleFold } from './status-keys'
import type { StatusKey, StatusKeyTarget } from './status-keys'
import type { StatusPage, StatusRow } from './status-page'
import type { PrLine } from './pr-line'
import { prLineKeys } from './pr-line-parts'
import type { LooseAskRow } from './steps-left'
import type { StepsFold } from './steps-other'
import { DECIDED_ID, isDecidedOpen } from './decided-line'
import type { DecidedLine } from './decided-line'
import type { StepsNote } from './steps-note'
import { CONTINUE_LABEL } from './steps-summary'
import { SOMETHING_ELSE_ID, suggestedPart } from './suggested-goals'

/** Tell the agent to continue, drawn under the summary. Each look sends it as its `resume` press on the session. */
type ContinueKey = Omit<StatusKey, 'press'> & { press: { action: 'resume' } }

type StepsKeyTarget = Omit<StatusKeyTarget, 'keys'> & { keys: (StatusKey | ContinueKey)[] }

/** The id of the summary's button, apart from row and step ids. */
export const CONTINUE_KEYS_ID = 'continue'

const CONTINUE: ContinueKey = {
  press: { action: 'resume' },
  label: CONTINUE_LABEL,
  hotkey: 'c',
  kind: 'handoff',
  emphasis: 'primary',
}

/** The buttons of an ask that holds up no step. */
export const looseAskKeys = ({ id, mark, tone, name, ask }: LooseAskRow): StatusKey[] =>
  statusKeyPlan({ kind: 'ask', id, depth: 0, mark, tone, text: name, ask, branch: null })

/** The line that counts the choices the agent made alone, then each choice in its open list, whose reply has a button once it is open. */
function decidedTargets(line: DecidedLine, isUnfolded: (id: string) => boolean): StepsKeyTarget[] {
  const choices = isDecidedOpen(line, isUnfolded) ? line.choices : []

  return [
    { id: line.id, keys: [toggleFold(line.foldId, line.text)] },
    ...choices.map(c => ({
      id: c.id,
      keys: [toggleFold(c.foldId, c.text), ...(c.reply.key && isDecidedOpen(c, isUnfolded) ? [c.reply.key] : [])],
    })),
  ]
}

/** The note's title, which folds it while there is something under it. */
const noteTarget = (note: StepsNote): StepsKeyTarget => ({
  id: note.id,
  keys: note.isEmpty ? [] : [toggleFold(note.foldId, note.title)],
})

/** The suggested goals' presses: the lead's buttons, each other suggestion, then the line that sets another goal. */
function suggestedTargets(page: StatusPage, isUnfolded: (id: string) => boolean): StepsKeyTarget[] {
  const part = suggestedPart(page, isUnfolded, null)
  if (part === null) return []

  return [
    { id: part.lead.id, keys: part.keys },
    ...part.others.map(({ id, key }) => ({ id, keys: [key] })),
    { id: SOMETHING_ELSE_ID, keys: [part.somethingElse] },
  ]
}

/**
 * Everything on the page with a press, in the order the looks draw it: the targets j and k move between. `isUnfolded`
 * says whether the person pressed a fold. `canContinue` says whether the look can send Tell the agent to continue.
 */
export function stepsKeyRows(
  { statusPage, steps: page }: Pick<SessionView, 'statusPage' | 'steps'>,
  isUnfolded: (id: string) => boolean,
  canContinue: boolean,
): StepsKeyTarget[] {
  const { stop, decided, note, needsYou, other } = page
  const isContinueOffered = canContinue && stop?.canContinue === true && !stop.isContinueSent
  const prsOf = (prs: readonly PrLine[] = []) => prs.map(pr => ({ id: pr.id, keys: prLineKeys(pr) }))
  const rowsOf = (rows: readonly StatusRow[]) =>
    rows.flatMap(r => [{ id: r.id, keys: statusKeyPlan(r) }, ...(r.kind === 'subject' ? prsOf(r.prs) : [])])
  const foldOf = (f: StepsFold) => [
    { id: f.id, keys: [toggleFold(f.id, f.text)] },
    ...(isUnfolded(f.id) ? rowsOf(f.rows) : []),
  ]
  const goalKeys = { id: GOAL_KEYS_ID, keys: goalKeyPlan(statusPage) }
  const suggested = suggestedTargets(statusPage, isUnfolded)
  const result = statusPage.goal?.result
  const targets: StepsKeyTarget[] = [
    ...(statusPage.goal === null ? [goalKeys, ...suggested] : [...suggested, goalKeys]),
    ...(result ? [{ id: result.id, keys: [result.key] }] : []),
    ...(isContinueOffered ? [{ id: CONTINUE_KEYS_ID, keys: [CONTINUE] }] : []),
    ...(decided ? decidedTargets(decided, isUnfolded) : []),
    ...(note ? [noteTarget(note)] : []),
    ...page.steps.flatMap(s => [...prsOf(s.prs), ...rowsOf(s.rows)]),
    ...(page.done ? foldOf(page.done) : []),
    ...(needsYou ? [...needsYou.asks.map(a => ({ id: a.id, keys: looseAskKeys(a) })), ...rowsOf(needsYou.rows)] : []),
    ...(other ? [...rowsOf(other.rows), ...other.folds.flatMap(foldOf)] : []),
    ...prsOf(page.otherPrs?.prs),
  ]

  return targets.filter(t => t.keys.length > 0)
}

const ABOVE_LINE: ReadonlySet<string> = new Set([GOAL_KEYS_ID, GOAL_RESULT_ID, CONTINUE_KEYS_ID])

/** Where the selection goes once choice `id` left the page: the last choice on it, the line that counts them, else what follows that line. */
function besideLeftChoice(targets: readonly StepsKeyTarget[], id: string | null): StepsKeyTarget | undefined {
  if (id === null || !isChoiceId(id)) return undefined
  const isAboveLine = (t: StepsKeyTarget) => ABOVE_LINE.has(t.id)

  return targets.findLast(t => t.id === DECIDED_ID || isChoiceId(t.id)) ?? targets.find(t => !isAboveLine(t))
}

/**
 * The target whose keys work: the selected one while the page still has it, else the one beside a choice that left, else
 * Tell the agent to continue, else the first that opens an ask, else what a met goal made, else the suggested goal the
 * page leads with, else the first that is not a fold, else the first.
 */
export function stepsSelected(targets: readonly StepsKeyTarget[], selectedId: string | null): StepsKeyTarget | null {
  const opensAsk = (t: StepsKeyTarget) => t.keys.some(k => k.press.action === 'show-row' && k.press.tab === 'needsYou')
  const startsGoal = (t: StepsKeyTarget) => t.keys.some(k => k.press.action === 'start-goal')
  const isFold = (t: StepsKeyTarget) => t.keys.every(k => k.press.action === 'toggle-fold')

  return (
    targets.find(t => t.id === selectedId) ??
    besideLeftChoice(targets, selectedId) ??
    targets.find(t => t.id === CONTINUE_KEYS_ID) ??
    targets.find(opensAsk) ??
    targets.find(t => t.id === GOAL_RESULT_ID) ??
    targets.find(startsGoal) ??
    targets.find(t => !isFold(t)) ??
    targets[0] ??
    null
  )
}

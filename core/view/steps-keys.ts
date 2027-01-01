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
import { isNoteOpen, NOTE_ID } from './steps-note'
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

/**
 * The note's title, which folds it while there is something under it, then each choice in it. A choice the person replied to has no button, and still keeps
 * the selection, so sending a reply never moves it to another row.
 */
function noteTargets(note: StepsNote, isUnfolded: (id: string) => boolean): StepsKeyTarget[] {
  const choices = isNoteOpen(note, isUnfolded) ? note.decided : []

  return [
    { id: note.id, keys: note.isEmpty ? [] : [toggleFold(note.foldId, note.title)] },
    ...choices.map(({ id, reply }) => ({ id, keys: reply.key ? [reply.key] : [] })),
  ]
}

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
  const { stop, note, needsYou, other } = page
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
    ...(note ? noteTargets(note, isUnfolded) : []),
    ...page.steps.flatMap(s => [...prsOf(s.prs), ...rowsOf(s.rows)]),
    ...(page.done ? foldOf(page.done) : []),
    ...(needsYou ? [...needsYou.asks.map(a => ({ id: a.id, keys: looseAskKeys(a) })), ...rowsOf(needsYou.rows)] : []),
    ...(other ? [...rowsOf(other.rows), ...other.folds.flatMap(foldOf)] : []),
    ...prsOf(page.otherPrs?.prs),
  ]

  const choiceIds = new Set(note?.decided.map(c => c.id))

  return targets.filter(t => t.keys.length > 0 || choiceIds.has(t.id))
}

const ABOVE_NOTE: ReadonlySet<string> = new Set([GOAL_KEYS_ID, GOAL_RESULT_ID, CONTINUE_KEYS_ID])

/** Where the selection goes once choice `id` left the page: the last of the note it was in, else what follows the note. */
function besideLeftChoice(targets: readonly StepsKeyTarget[], id: string | null): StepsKeyTarget | undefined {
  if (id === null || !isChoiceId(id)) return undefined
  const isAboveNote = (t: StepsKeyTarget) => ABOVE_NOTE.has(t.id)

  return targets.findLast(t => t.id === NOTE_ID || isChoiceId(t.id)) ?? targets.find(t => !isAboveNote(t))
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

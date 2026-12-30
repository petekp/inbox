import type { Result } from './app.contract.d.ts'

type Inbox = Result<'loadInbox'>
type Line = Inbox['statusRows'][number]

/** The Status page as last read, with the ids its blocks, name and steps were drawn under, and the helper's id of each such step. */
type DrawnGoals = { page: Inbox; stepIds: ReadonlyMap<string, string>; suggestedCount: number; nameCount: number }

const goalSteps = (page: Inbox): Line[] => {
  const firstPart = page.statusRows.findIndex(r => r.kind === 'part')

  return page.statusRows.slice(0, firstPart < 0 ? undefined : firstPart).filter(r => r.kind === 'step')
}

/** Whether the goal of `goalPage` is the one `suggestedPage` leads with, by its name or by a step, since the person can edit the name. */
function isSuggestedGoal(goalPage: Inbox, suggestedPage: Inbox): boolean {
  const { text, steps } = suggestedPage.statusSuggested
  if (!goalPage.statusHasGoal || text === '') return false
  const titles = new Set(steps.map(s => s.title))

  return goalPage.statusTitle === text || goalSteps(goalPage).some(s => titles.has(s.title))
}

/** Gives each step of `steps` to the first step that asks for its title. */
function idsByTitle(steps: readonly Line[]): (title: string) => string | undefined {
  const ids = new Map(steps.map(s => [s.title, s.id]))

  return title => {
    const id = ids.get(title)
    ids.delete(title)

    return id
  }
}

/**
 * `next` with the ids that let what stays on the page move, not fade out and in. A goal started or edited from the
 * suggestion `drawn` led with keeps that suggestion's block and steps, and so does the suggestion once Undo brings it back.
 */
export function drawGoals(drawn: DrawnGoals | undefined, next: Inbox): DrawnGoals {
  const last = drawn?.page
  const isSameGoal = last?.statusHasGoal === next.statusHasGoal && last.statusTitle === next.statusTitle
  const isStarted = last !== undefined && !isSameGoal && isSuggestedGoal(next, last)
  const isUndone = last !== undefined && !isSameGoal && isSuggestedGoal(last, next)
  const goalId = last?.statusGoalId ?? next.statusGoalId
  const suggestedId = last?.statusSuggested.id ?? next.statusSuggested.id
  const hasCrossed = isStarted || isUndone
  const blocks = hasCrossed ? { goal: suggestedId, suggested: goalId } : { goal: goalId, suggested: suggestedId }

  const startedId = idsByTitle(isStarted ? last.statusSuggested.steps : [])
  const stepIds = new Map<string, string>()
  for (const { id, title } of goalSteps(next)) stepIds.set(id, drawn?.stepIds.get(id) ?? startedId(title) ?? id)

  const lastSteps = last?.statusSuggested.steps ?? []
  const isNewlySuggested = lastSteps.length === 0 && next.statusSuggested.steps.length > 0
  const suggestedCount = (drawn?.suggestedCount ?? 0) + (isNewlySuggested ? 1 : 0)
  const undoneId = idsByTitle(isUndone ? goalSteps(last) : [])
  const steps = next.statusSuggested.steps.map((s, n) => ({
    ...s,
    id: lastSteps[n]?.id ?? undoneId(s.title) ?? `${s.id} ${suggestedCount}`,
  }))
  // A picked suggestion takes the place of the one before it whole. Any other new name fades in once the last has faded out.
  const isPicked = last !== undefined && last.statusSuggested.text !== '' && next.statusSuggested.text !== ''
  const isRenamed = last !== undefined && !isPicked && leadName(last) !== leadName(next)
  const nameCount = (drawn?.nameCount ?? 0) + (isRenamed ? 1 : 0)
  const page = {
    ...next,
    statusNameId: `${next.statusNameId} ${nameCount}`,
    statusGoalId: blocks.goal,
    statusSuggested: { ...next.statusSuggested, id: blocks.suggested, steps },
    statusRows: next.statusRows.map(r => ({ ...r, id: stepIds.get(r.id) ?? r.id })),
  }

  return { page, stepIds, suggestedCount, nameCount }
}

/** The name at the top of the page: the suggestion it leads with, or the goal's. */
const leadName = ({ statusSuggested, statusTitle }: Inbox) => statusSuggested.text || statusTitle

const drawnBySession = new Map<string, DrawnGoals>()

/** `next` as `drawGoals` gives it after the page last read for `session`. */
export function withDrawnGoals(session: string, next: Inbox): Inbox {
  const drawn = drawGoals(drawnBySession.get(session), next)
  drawnBySession.set(session, drawn)

  return drawn.page
}

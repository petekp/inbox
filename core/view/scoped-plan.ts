import type { NamedSession } from '../domain/named-session'
import { prPageOf } from '../domain/forge'
import type { SummaryAsk, SummaryRowFeedback } from '../domain/session-tree'
import type { RowPress } from '../domain/presses'
import { ACTION_KEYS, ANSWER_POINTS, CHOICE_KEYS, answerRowOf, isOptionFolded, type AnswerRow } from './action-plan'
import { connectorOf, type Connector } from './row-parts'
import { PR_MARKS, QUESTION_MARK, TASK_MARK, WAITS_ON_YOU_MARK } from './help'
import { openPrLabel, type PrPress } from './pr-press'
import { fixLabel } from './feedback'
import { ROW_COPY, actionLabel, allRows, answerDescriptionOf, optionNote, type ActionIcon, type RowView } from './rows'
import type { ScopedAskRow, ScopedFindingRow, ScopedPrRow } from './scoped-view'
import type { SessionView } from './session-view'
import type { PressKind } from '../../types'

export const scopedAskId = (row: ScopedAskRow): string => `scoped:${row.key}`

/** Whether `id` is a row of another session than the page's, as `scopedAskId` and `BlockedAgent` name them. */
export const isScopedRowId = (id: string): boolean => id.startsWith('scoped')

/** The mark of a wait the person ends in a session's own terminal, as by answering a permission dialog. */
export const TERMINAL_WAIT_MARK = {
  text: WAITS_ON_YOU_MARK.mark,
  tone: WAITS_ON_YOU_MARK.tone,
  isRunning: false,
} as const

export function scopedAskMark({ ask }: ScopedAskRow) {
  if (ask.kind === 'stop') return { text: '!', tone: 'error', isRunning: false } as const
  if (ask.kind === 'permission' || ask.kind === 'dialog') return TERMINAL_WAIT_MARK
  if (ask.kind === 'pr') return { ...PR_MARKS.waiting, isRunning: false } as const
  if (ask.kind === 'task') return { text: TASK_MARK.mark, tone: TASK_MARK.tone, isRunning: false } as const
  return { text: QUESTION_MARK.mark, tone: QUESTION_MARK.tone, isRunning: false } as const
}

export type ScopedPlanButton<P extends RowPress | PrPress = RowPress> =
  | {
      is: 'press'
      press: P
      label: string
      emphasis: 'primary' | 'normal' | 'quiet'
      hotkey: string | null
      pending?: boolean
      /** A recommended answer's label without the "(recommended)" `label` adds, for a look that drops it where it does not fit. */
      unmarkedLabel?: string
      /** A step's kind on its own session's page: a `local` one runs on the device that draws it, any other goes to that session. */
      kind?: PressKind
      icon?: ActionIcon
      isResult?: boolean
    }
  | { is: 'all-options'; label: string; emphasis: 'quiet'; hotkey: null; isResult?: boolean }
  | { is: 'reply'; label: 'Reply'; emphasis: 'primary' | 'quiet'; hotkey: string | null }
  | { is: 'answer-points'; label: string; emphasis: 'primary' | 'normal'; hotkey: string }
  | { is: 'go-to-session'; label: 'Go to session'; emphasis: 'normal'; hotkey: null }
  /** The way to the session the ask's text names, which `scopedWithGoThere` adds. */
  | { is: 'go-to-ask'; label: string; emphasis: 'primary' | 'normal'; hotkey: null; to: NamedSession }

function explainButtons(
  id: string,
  actions?: readonly string[],
  feedback?: SummaryRowFeedback | null,
): ScopedPlanButton[] {
  if (!actions?.includes('explain')) return []
  return [
    {
      is: 'press',
      press: { action: 'explain', id },
      label: feedback?.explained ? 'Explain again' : 'Explain',
      emphasis: 'quiet',
      hotkey: ACTION_KEYS.explain ?? null,
      pending: feedback?.isExplaining ?? false,
    },
  ]
}

/** Row `id` as the page of its own session draws it, or null when that page has no open row for it. */
export const ownRowOf = (view: SessionView | null | undefined, id: string): RowView | null =>
  (view ? allRows(view) : []).find(row => row.id === id && row.state.is === 'open') ?? null

const isPreviews = (b: ScopedPlanButton): boolean => b.is === 'press' && b.press.action === 'previews'

/** The steps of `own` with their letters, which count on from `lettersUsed`, as `rowKeyPlan` counts them. */
function stepButtons(own: RowView | null, lettersUsed: number): ScopedPlanButton[] {
  let letters = lettersUsed
  return (own?.actions ?? []).flatMap((action): ScopedPlanButton[] => {
    const { press, label, emphasis, kind, isOut, icon } = action
    if (press.action !== 'step' && press.action !== 'previews') return []
    const hotkey = press.action === 'step' ? CHOICE_KEYS[letters++] : action.hotkey
    return [
      { is: 'press', press, label, emphasis, hotkey: hotkey ?? null, pending: isOut, kind, ...(icon ? { icon } : {}) },
    ]
  })
}

/** The page Open PR opens from a pull request's row, on its own host, as `prPageOf` says. Empty for a merge order. */
export function prAskPage({ pr }: Pick<SummaryAsk, 'pr'>, schemes?: readonly string[]): string {
  const [ref] = pr?.refs ?? []
  return ref === undefined || pr?.url === undefined ? '' : prPageOf(pr.url, ref, schemes)
}

/** Try again on a row whose message was not sent: `press` sends it again. `rowKeyPlan` says when its own page has one. */
const retryButtons = (press: RowPress | PrPress | null): ScopedPlanButton<RowPress | PrPress>[] =>
  press ? [{ is: 'press', press, label: ROW_COPY.retry, emphasis: 'normal', hotkey: null, icon: 'retry' }] : []

/** The buttons of a pull request's row, or of a merge order's, in the order its own session draws them. */
function prAskButtons({ ask }: ScopedAskRow, retry: RowPress | PrPress | null): ScopedPlanButton<RowPress | PrPress>[] {
  const { id, pr } = ask
  const [ref] = pr?.refs ?? []

  return [
    ...(pr?.moves ?? []).map(({ press, label, emphasis, hotkey, isOut }) => ({
      is: 'press' as const,
      press,
      label,
      emphasis,
      hotkey,
      kind: 'handoff' as const,
      pending: isOut === true,
      ...(retry && label === ROW_COPY.retry ? { icon: 'retry' as const } : {}),
    })),
    ...(ref !== undefined && prAskPage(ask) ? [openPrButton(ref, 'o')] : []),
    dismissButton(id),
  ]
}

const dismissButton = (id: string): ScopedPlanButton => ({
  is: 'press',
  press: { action: 'dismiss', id },
  label: 'Dismiss',
  emphasis: 'quiet',
  hotkey: ACTION_KEYS.dismiss ?? null,
})

const openPrButton = (ref: string, hotkey: string | null) => ({
  is: 'press' as const,
  press: { action: 'pr-open' as const, ref },
  label: openPrLabel(ref),
  emphasis: 'normal' as const,
  hotkey,
  icon: 'open' as const,
})

/**
 * The buttons of a scoped ask, in the order every look draws them: its answers, with the recommended one first, or
 * Done for a task, then the way to the page of its points, Reply, Explain where supported, Go to session and Dismiss. A stopped session offers Resume and Go to session. A dialog or
 * permission prompt offers Go to session, or its answers in a look that cannot show the session, which passes
 * `canGoToSession` false. A question or task whose open row names its session under its title (`rowFrom`) passes false
 * too. Keys are the ones every other look's rows use: the choice letters for answers and the action
 * letters for the rest. Go to session has none, as elsewhere. With `isAllShown` false, a long list of answers ends in
 * "All N options", which stands for those `rowKeyPlan` folds on the session's own page. `own` is the row from
 * `ownRowOf`, whose steps go where that page has them: before a task's answers and after a question's. A summary says
 * only what a step is called, so a row with no `own` has none. A button with `isResult` is one of the steps and results
 * the row's connector leads to, as `results` of `rowKeyPlan` are. A look that draws the page of a question's points
 * passes `hasPointsPage`, and has no Open previews on such a question, since that page shows them. `retry` is the press
 * of Try again on the row's own page, which stands first after the answers, as `rowKeyPlan` has it.
 */
export function scopedAskButtons(
  row: ScopedAskRow,
  canGoToSession: boolean,
  isAllShown = true,
  own: RowView | null = null,
  hasPointsPage = false,
  retry: RowPress | PrPress | null = null,
): ScopedPlanButton<RowPress | PrPress>[] {
  const { ask } = row
  if (ask.kind === 'pr') return prAskButtons(row, retry)
  const goToSession: ScopedPlanButton[] = canGoToSession ? [GO_TO_SESSION] : []
  if (ask.kind === 'stop') {
    const resume: ScopedPlanButton[] = ask.actions.includes('Resume')
      ? [{ is: 'press', press: { action: 'resume', id: 'session' }, label: 'Resume', emphasis: 'primary', hotkey: 'r' }]
      : []
    return [...resume, ...goToSession]
  }
  const options = scopedAskOptions(row)
  const shown = shownOptions(options, isAllShown)
  const isTask = ask.kind === 'task'
  const canAnswerPoints = hasPointsPage && own?.item?.points !== undefined
  const ownSteps = stepButtons(own, isTask ? 0 : shown.length)
  const steps = canAnswerPoints ? ownSteps.filter(b => !isPreviews(b)) : ownSteps
  const lettersBeforeAnswers = isTask ? steps.length : 0
  const answers: ScopedPlanButton[] = shown.map((option, i) => {
    const isRecommended = option === ask.rec
    return {
      is: 'press',
      press: { action: 'answer', id: ask.id, option },
      label: actionLabel({ label: option, isPrimary: isRecommended }),
      emphasis: isRecommended ? 'primary' : 'normal',
      hotkey: CHOICE_KEYS[lettersBeforeAnswers + i] ?? null,
      ...(isRecommended ? { unmarkedLabel: option } : {}),
    }
  })
  if (ask.kind === 'dialog' || ask.kind === 'permission') return canGoToSession ? goToSession : answers
  const isTaskWithoutOptions = options.length === 0 && isTask
  if (isTaskWithoutOptions)
    answers.push({
      is: 'press',
      press: { action: 'done', id: ask.id },
      label: 'Done',
      emphasis: 'primary',
      hotkey: ACTION_KEYS.done ?? null,
    })
  const hasDirectAnswer = answers.length > 0
  const answerPoints: ScopedPlanButton[] = canAnswerPoints
    ? [{ is: 'answer-points', ...ANSWER_POINTS, emphasis: hasDirectAnswer ? 'normal' : 'primary' }]
    : []
  const allOptions: ScopedPlanButton[] =
    shown.length < options.length
      ? [{ is: 'all-options', label: ROW_COPY.allOptions(options.length), emphasis: 'quiet', hotkey: null }]
      : []
  const isResults = scopedConnector(row, isAllShown) === 'results'
  const results = isResults ? [...steps, ...answers, ...allOptions].map(b => ({ ...b, isResult: true })) : []
  const plain = isTask ? [...steps, ...answers] : [...allOptions, ...steps]
  return [
    ...(isTask ? results : answers),
    ...retryButtons(retry),
    ...(isResults ? [] : plain),
    ...answerPoints,
    {
      is: 'reply',
      label: 'Reply',
      emphasis: hasDirectAnswer || answerPoints.length > 0 ? 'quiet' : 'primary',
      hotkey: ACTION_KEYS.type ?? null,
    },
    ...explainButtons(ask.id, row.remoteActions, ask.feedback),
    ...goToSession,
    dismissButton(ask.id),
  ]
}

/**
 * What a scoped ask's connector leads to, as `rowKeyPlan` says for a row of the session's own page. A dialog's and a
 * permission prompt's answers, which a look offers only when it cannot show the session, sit among its plain buttons.
 */
export function scopedConnector(row: ScopedAskRow, isAllShown: boolean): Connector {
  const { kind } = row.ask
  return kind === 'question' || kind === 'task'
    ? connectorOf(kind, shownOptions(scopedAskOptions(row), isAllShown).length)
    : null
}

/**
 * What a question's tree draws for its answers, in the order `scopedAskButtons` gives them: each one's note, or null, and
 * whether they may share a line, as `rowKeyPlan` gives both for a row of the session's own page. Null for an ask with
 * no answers, and for a task, whose results share lines on its connector. `isAllShown` is as in `scopedAskButtons`.
 */
export function scopedAnswerTree(
  row: ScopedAskRow,
  isAllShown: boolean,
): { notes: (string | null)[]; answerRow: AnswerRow | null } | null {
  const options = shownOptions(scopedAskOptions(row), isAllShown)
  if (scopedConnector(row, isAllShown) !== 'answers') return null
  const described = options.map(option => answerDescriptionOf(row.ask, option))

  return { notes: described.map(optionNote), answerRow: answerRowOf(described) }
}

const shownOptions = (options: readonly string[], isAllShown: boolean): string[] =>
  options.filter((_, n) => isAllShown || !isOptionFolded(n, options.length))

/** A scoped ask's answer options, with the recommended one first. */
export function scopedAskOptions(row: ScopedAskRow): string[] {
  const { options, rec } = row.ask
  return rec && options.includes(rec) ? [rec, ...options.filter(o => o !== rec)] : [...options]
}

const GO_TO_SESSION: ScopedPlanButton = {
  is: 'go-to-session',
  label: 'Go to session',
  emphasis: 'normal',
  hotkey: null,
}

/** The buttons of a scoped finding. Its open row names its session under its title (`rowFrom`). `retry` is as in `scopedAskButtons`. */
export function scopedFindingButtons(
  row: ScopedFindingRow,
  retry: RowPress | PrPress | null = null,
): ScopedPlanButton<RowPress | PrPress>[] {
  const { id } = row.finding
  return [
    ...retryButtons(retry),
    {
      is: 'press',
      press: { action: 'address', id },
      label: fixLabel(row.finding),
      emphasis: 'primary',
      hotkey: ACTION_KEYS.address ?? null,
    },
    { is: 'reply', label: 'Reply', emphasis: 'quiet', hotkey: ACTION_KEYS.type ?? null },
    ...explainButtons(id, row.remoteActions, row.finding.feedback),
    dismissButton(id),
  ]
}

/**
 * The buttons of a scoped PR row, in the order a PR block's shared plan (`prBlockActions`) gives them: Open, then
 * Dismiss, which the branch's own PR lacks. Neither has a key there, so neither has one here. The scoped view carries no PR's mergeable state or
 * threads, so it offers none of the plan's other buttons. `hasPage` is false when the PR has no page to open, and then Open is left out.
 */
export function scopedPrButtons(row: ScopedPrRow, hasPage: boolean): ScopedPlanButton<PrPress>[] {
  const { ref } = row.pr
  return [
    ...(hasPage ? [openPrButton(ref, null)] : []),
    ...(row.pr.isBranchOwner
      ? []
      : [
          {
            is: 'press' as const,
            press: { action: 'pr-dismiss' as const, ref },
            label: 'Dismiss',
            emphasis: 'quiet' as const,
            hotkey: null,
          },
        ]),
  ]
}

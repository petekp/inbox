import { isOptionFolded } from './action-plan'

/**
 * What a button of a row does for the person, which says where `rowControls` puts it.
 * - `answer`: an answer of a question, or a result of a task.
 * - `step`: a step Inbox can run.
 * - `open`: something to look at before answering.
 * - `unblock`: what gets a message through that the agent did not take, such as Go there or Try again.
 * - `act`: what closes the row with one press, such as Done or Fix.
 * - `reply`: the text field.
 * - `rest`: what asks about the row or puts it away, such as Explain and Dismiss.
 */
export type ControlRole = 'answer' | 'step' | 'open' | 'unblock' | 'act' | 'reply' | 'rest'

/** The kinds of row by how their buttons are placed. A `plain` row, such as a pull request's or a dialog's, has them on one line. */
export type ControlsKind = 'question' | 'task' | 'finding' | 'plain'

/** The most steps of a task that stand as buttons. */
const STEPS_SHOWN = 3

/**
 * Where a row's buttons go, from the top: `links` as quiet text on a line of their own, `main` as buttons, `lines` as plain text with
 * a line each, and `quiet` on one line. With `isFolding`, `lines` and `quiet` wait until the person asks for them.
 */
type RowControls<T> = { links: T[]; main: T[]; lines: T[]; quiet: T[]; isFolding: boolean }

export const CONTROLS_COPY = { more: 'Something else', less: 'Show less', later: 'Later', explainMore: 'Explain more' }

/** The role of each press of a row's plan. */
export function roleOfPress(action: string): ControlRole {
  if (action === 'answer') return 'answer'
  if (action === 'step') return 'step'
  if (action === 'previews') return 'open'
  if (action === 'type') return 'reply'

  return action === 'done' || action === 'address' ? 'act' : 'rest'
}

/**
 * The places of a row's buttons, each in the plan's order. A question's recommended answer is the one that stands out,
 * and its other answers wait. With none recommended, every answer shows at once. A question with no answers keeps Reply
 * as its button. A task keeps up to `STEPS_SHOWN` steps and its results, and a finding keeps its fix.
 */
export function rowControls<T extends { role: ControlRole; isRecommended: boolean }>(
  kind: ControlsKind,
  controls: readonly T[],
): RowControls<T> {
  const of = (...roles: ControlRole[]) => controls.filter(c => roles.includes(c.role))
  const plain = { links: [], main: [...controls], lines: [], quiet: [], isFolding: false }
  if (kind === 'plain') return plain
  if (kind === 'finding')
    return folding({ links: [], main: of('unblock', 'act'), lines: [], quiet: of('reply', 'rest') })
  if (kind === 'task') {
    const steps = of('step', 'open')
    const results = of('answer')
    const isShownResult = (_: T, n: number) => !isOptionFolded(n, results.length)

    return folding({
      links: [],
      main: [...of('unblock'), ...steps.slice(0, STEPS_SHOWN), ...results.filter(isShownResult), ...of('act')],
      lines: [...steps.slice(STEPS_SHOWN), ...results.filter((r, n) => !isShownResult(r, n))],
      quiet: of('reply', 'rest'),
    })
  }
  const links = of('open', 'step')
  const answers = of('answer')
  const acts = of('unblock', 'act')
  const recommended = answers.filter(a => a.isRecommended)
  if (recommended.length > 0)
    return folding({
      links,
      main: [...recommended, ...acts],
      lines: answers.filter(a => !a.isRecommended),
      quiet: of('reply', 'rest'),
    })
  if (answers.length > 0) return { links, main: acts, lines: answers, quiet: of('reply', 'rest'), isFolding: false }

  return folding({ links, main: [...acts, ...of('reply')], lines: [], quiet: of('rest') })
}

const folding = <T>(c: Omit<RowControls<T>, 'isFolding'>): RowControls<T> => ({
  ...c,
  isFolding: c.lines.length + c.quiet.length > 0,
})

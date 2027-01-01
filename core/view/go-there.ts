import { namedSession, type NameableSession, type NamedSession } from '../domain/named-session'
import type { SessionKey, SessionTree } from '../domain/session-tree'
import type { Item } from '../../types'
import type { RowPress } from '../domain/presses'
import type { PlannedKey, RowKeyPlan } from './action-plan'
import type { PrPress } from './pr-press'
import { ROW_COPY } from './rows'
import type { ScopedPlanButton } from './scoped-plan'

/** The session that `item` of session `ownKey` sends the person to, or null. */
export type NamedBy = (ownKey: SessionKey, item: Item) => NamedSession<SessionKey> | null

/**
 * Finds the session an item names among those of `tree`, by the name of its tab or the title of its Status. An item
 * with a step of its own names none, since that step is the way there, and neither does a pull request's title. A session whose machine does not answer can't be
 * brought to the front, and still counts as one of two that share a name.
 */
export function namedIn(tree: SessionTree): NamedBy {
  let sessions: NameableSession<SessionKey>[] | null = null
  const nameable = () =>
    [...tree.byKey.values()].flatMap(({ summary: { sessionKey, state, name, head, asks } }) =>
      state === 'ended' ? [] : [{ key: sessionKey, names: [name, head?.title], asks }],
    )

  return (ownKey, item) => {
    if (item.helps.length > 0 || item.prAsk) return null
    sessions ??= nameable()
    const named = namedSession(item.ask, sessions)
    const isElsewhere = named !== null && named.key !== ownKey
    const isReachable = named !== null && tree.byKey.get(named.key)?.summary.state !== 'unreachable'

    return isElsewhere && isReachable ? named : null
  }
}

const steppedBack = (key: PlannedKey): PlannedKey =>
  key.slot === 'action' && key.action.emphasis === 'primary'
    ? { ...key, action: { ...key.action, emphasis: 'normal' } }
    : key

/**
 * `plan` with the way to session `named` first among its keys. It is the row's primary button, unless one of the row's
 * answers is. A plan that already leads to the row's own session keeps that.
 */
export function withGoThere(plan: RowKeyPlan, named: NamedSession<SessionKey> | null): RowKeyPlan {
  if (named === null || plan.sessionKey !== null) return plan
  const answers = [...plan.options.map(o => o.action), ...plan.results.flatMap(k => ('action' in k ? [k.action] : []))]
  const emphasis = answers.some(a => a.emphasis === 'primary') ? 'normal' : 'primary'

  return {
    ...plan,
    sessionKey: { label: ROW_COPY.goToSession, emphasis, to: named },
    keys: plan.keys.map(steppedBack),
  }
}

type AskButton = ScopedPlanButton<RowPress | PrPress>

const isAnswer = (b: AskButton): boolean =>
  b.is === 'all-options' ||
  (b.is === 'press' && b.icon !== 'retry' && (b.isResult === true || b.press.action === 'answer'))

/** The buttons of another session's row, with the way to session `named` where `withGoThere` puts it. */
export function scopedWithGoThere(
  buttons: readonly AskButton[],
  named: NamedSession<SessionKey> | null,
): readonly AskButton[] {
  if (named === null) return buttons
  const answers = buttons.filter(isAnswer)
  const others = buttons.filter(b => !isAnswer(b) && b.is !== 'go-to-session')
  const emphasis = answers.some(b => b.emphasis === 'primary') ? 'normal' : 'primary'
  const goThere: AskButton = { is: 'go-to-ask', label: ROW_COPY.goToSession, emphasis, hotkey: null, to: named }

  return [
    ...answers,
    goThere,
    ...others.map(b => (b.emphasis === 'primary' ? ({ ...b, emphasis: 'normal' } as AskButton) : b)),
  ]
}

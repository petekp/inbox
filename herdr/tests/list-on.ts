import type { Scope, SessionKey } from '../../core/domain/session-tree'
import type { ShownTab } from '../../core/view/tabs'
import type { Block } from '../src/blocks'
import { keyMove } from '../src/keys'
import { sessionsAt } from '../src/scope'
import type { HostActions, ScopeContext } from '../src/scope-context'
import type { ScopeController } from '../src/scope-controller'

export const groupScope = (rootKey: SessionKey): Scope => ({ kind: 'fleet', rootKey })

export const listOn = (controller: ScopeController, scope: Scope, followedKey: SessionKey | null = null) => {
  const list = scope.kind === 'fleet' ? controller.runBy(scope.rootKey) : controller.all
  const draw = (now: number, tab: ShownTab = 'needsYou') => {
    const result = list.draw(
      sessionsAt(controller.provider, followedKey, now),
      scope,
      { tab, hasOwnRow: false, yieldsToStopping: false, hasRuns: scope.kind === 'fleet', projectsUse: 'none' },
      now,
      false,
    )
    list.drew(result)
    return result
  }
  const pressKey = (key: string, blocks: Block[], cx: ScopeContext, actions?: HostActions): boolean => {
    const move = keyMove(key, [], blocks, list.typing)
    if (move?.is === 'press') list.handleButton(move.button, list.drawn, cx, actions)
    if (move?.is === 'event') list.apply(move.event, cx)
    return move?.is === 'press' || move?.is === 'event'
  }

  return { list, draw, pressKey }
}

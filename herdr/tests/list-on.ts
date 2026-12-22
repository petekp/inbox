import type { Scope, SessionKey } from '../../core/domain/session-tree'
import type { Block } from '../src/blocks'
import { keyMove } from '../src/keys'
import { scopedViewOf, sessionsAt } from '../src/scope'
import type { HostActions, ScopeContext } from '../src/scope-context'
import type { ScopeController } from '../src/scope-controller'

export const groupScope = (rootKey: SessionKey): Scope => ({ kind: 'fleet', rootKey })

export const listOn = (controller: ScopeController, scope: Scope, followedKey: SessionKey | null = null) => {
  const list = scope.kind === 'fleet' ? controller.groupOf(scope.rootKey) : controller.all
  const draw = (now: number) => {
    const result = list.draw(scopedViewOf(sessionsAt(controller.provider, followedKey, now), scope), now, followedKey)
    list.drew(result.drawn)
    return result
  }
  const pressKey = (key: string, blocks: Block[], cx: ScopeContext, actions?: HostActions): boolean => {
    const move = keyMove(key, [], blocks, list.typing)
    if (move?.is === 'press') list.handleButton(move.button, cx, actions)
    if (move?.is === 'event') list.apply(move.event, cx)
    return move?.is === 'press' || move?.is === 'event'
  }

  return { list, draw, pressKey }
}

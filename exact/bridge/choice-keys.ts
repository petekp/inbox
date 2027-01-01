import { createHash } from 'node:crypto'
import type { RowPress } from '../../core/domain/presses'
import { takesChoiceReply } from '../../core/remote/remote-actions'
import { cancelledAt } from '../../core/view/press-preconditions'
import type { SessionView } from '../../core/view/session-view'
import type { AllowedAction, ViewIdentity } from './row-view'

type ChoiceSource = {
  binding: ViewIdentity
  actions: readonly string[]
  versions: ReadonlyMap<string, string>
  allowed: Map<string, AllowedAction>
}

/**
 * The keys of a choice's presses. `key` is the one its button makes, a reply or its Cancel. `takeBackKey` takes back a
 * reply that did not go out, once the person empties its field. Both are empty while only the space of a Cancel is left.
 */
export type ChoiceKeys = { key: string; takeBackKey: string }

/** The keys of each choice in `view` that the agent made alone that has a button, for a host that takes a reply to one. */
export function choiceKeys(
  view: SessionView,
  { binding, actions, versions, allowed }: ChoiceSource,
): Map<string, ChoiceKeys> {
  const keys = new Map<string, ChoiceKeys>()
  if (!takesChoiceReply(actions)) return keys
  const keyFor = (press: RowPress): string => {
    const key = createHash('sha256')
      .update(JSON.stringify([binding, versions.get(press.id) ?? '', press, cancelledAt(view, press)]))
      .digest('hex')
    allowed.set(key, { press, disabled: false })

    return key
  }
  for (const { id, reply } of view.steps.decided?.choices ?? []) {
    if (reply.keepsKeySpace) keys.set(id, { key: '', takeBackKey: '' })
    if (reply.key === null) continue
    const isCancel = reply.key.press.action === 'undo'
    const isUnsent = !isCancel && reply.result !== null
    keys.set(id, {
      key: keyFor(isCancel ? { action: 'undo', id } : { action: 'type', id, text: '' }),
      takeBackKey: isUnsent ? keyFor({ action: 'undo', id }) : '',
    })
  }

  return keys
}

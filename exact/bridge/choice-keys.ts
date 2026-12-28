import { createHash } from 'node:crypto'
import { takesChoiceReply } from '../../core/remote/remote-actions'
import type { NoteChoice } from '../../core/view/steps-note'
import type { AllowedAction, ViewIdentity } from './row-view'

type ChoiceSource = {
  binding: ViewIdentity
  actions: readonly string[]
  versions: ReadonlyMap<string, string>
  allowed: Map<string, AllowedAction>
}

/** The key of the press that replies to each choice the agent made alone, for a host that takes one. */
export function choiceKeys(
  decided: readonly NoteChoice[],
  { binding, actions, versions, allowed }: ChoiceSource,
): Map<string, string> {
  const keys = new Map<string, string>()
  if (!takesChoiceReply(actions)) return keys
  for (const { id, reply } of decided) {
    if (reply.key === null) continue
    const press = { action: 'type', id, text: '' } as const
    const key = createHash('sha256')
      .update(JSON.stringify([binding, versions.get(id) ?? '', press]))
      .digest('hex')
    allowed.set(key, { press, disabled: false })
    keys.set(id, key)
  }

  return keys
}

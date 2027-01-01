import { CHOICE_FIELD } from '../../core/view/choice-reply'
import { isDecidedOpen } from '../../core/view/decided-line'
import type { DecidedLine } from '../../core/view/decided-line'
import { ROW_COPY } from '../../core/view/rows'
import type { Result } from '../app.contract'
import type { ChoiceKeys } from './choice-keys'
import { SPENT } from './spent-undo'

type Line = Result<'loadInbox'>['statusDecided']

/** The line of choices as it is sent while the agent made none alone. */
export const NO_DECIDED: Line = { id: '', fold: '', isOpen: false, text: '', replyHint: '', choices: [] }

/** The line that counts the choices the agent made alone. `keys` holds the presses of each, for a host that takes them. */
export function projectDecided(
  line: DecidedLine | null,
  isUnfolded: (id: string) => boolean,
  keys: ReadonlyMap<string, ChoiceKeys>,
): Line {
  if (line === null) return NO_DECIDED

  return {
    id: line.id,
    fold: line.foldId,
    isOpen: isDecidedOpen(line, isUnfolded),
    text: line.text,
    replyHint: CHOICE_FIELD.placeholder,
    choices: line.choices.map(({ reply, ...choice }) => {
      const { key, takeBackKey } = keys.get(choice.id) ?? { key: '', takeBackKey: '' }
      const isSpent = reply.keepsKeySpace === true && keys.has(choice.id)

      return {
        id: choice.id,
        fold: choice.foldId,
        isOpen: isDecidedOpen(choice, isUnfolded),
        text: choice.text,
        why: choice.why ?? '',
        key,
        takeBackKey,
        label: isSpent ? ROW_COPY.cancel : key === '' ? '' : (reply.key?.label ?? ''),
        command: isSpent ? SPENT : key === '' ? '' : reply.key?.press.action === 'undo' ? 'undo' : 'reply',
        disabled: key === '',
        note: reply.result?.text ?? '',
        isFailure: reply.result?.tone === 'error',
      }
    }),
  }
}

import type { UndoLabel } from '../../core/view/rows'
import type { Result } from '../app.contract'
import { NO_VIEWER_FILE } from './device-effects'

type Button = Result<'loadInbox'>['asks'][number]['actions'][number]

/** The emphasis of an Undo or Cancel whose time ran out. A client draws the button clear, so only its space is left. */
export const SPENT = 'spent'

/** The button that keeps the space of an Undo or Cancel whose time ran out, as `SettledState.keepsUndoSpace` says. */
export const spentUndoButton = (key: string, label: UndoLabel): Button => ({
  key,
  label,
  emphasis: SPENT,
  primary: false,
  out: false,
  disabled: true,
  input: false,
  opensFile: false,
  ...NO_VIEWER_FILE,
  reason: '',
  command: 'undo',
  icon: '',
  hotkey: '',
  pendingText: '',
})

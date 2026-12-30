import type { NamedSession } from '../../core/domain/named-session'
import type { SessionKey } from '../../core/domain/session-tree'
import type { ActionEmphasis } from '../../core/view/rows'
import type { NamedBy } from '../../core/view/go-there'
import type { Result } from '../app.contract'

type Button = Result<'loadInbox'>['asks'][number]['actions'][number]

/** The sessions an ask can send the person to, with the id a client opens each by. */
export type NamedSessions = { namedBy: NamedBy; idOf: (key: SessionKey) => string }

/** A command the client runs itself: it opens another session, and sends the helper nothing. */
export const OPENS_SESSION = 'session'

/**
 * The button that opens session `to`. Its key holds the session's id and the ask to open there, or none when several
 * fit, as `goToAsk` in `exact/app-navigation.contract` reads them. An id is 64 characters long.
 */
export function goThereButton(
  { label, emphasis, to }: { label: string; emphasis: ActionEmphasis; to: NamedSession<SessionKey> },
  idOf: NamedSessions['idOf'],
): Button {
  const [askId, ...others] = to.askIds

  return {
    key: `${OPENS_SESSION}:${idOf(to.key)}:${others.length === 0 ? (askId ?? '') : ''}`,
    label,
    emphasis,
    primary: emphasis === 'primary',
    out: false,
    disabled: false,
    input: false,
    opensFile: false,
    viewerFile: '',
    viewerName: '',
    reason: '',
    command: OPENS_SESSION,
    icon: '',
    hotkey: '',
    pendingText: '',
  }
}

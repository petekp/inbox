import { herdrSessionTitle } from '../../core/domain/session-tree'
import { agentsPerTab, ownPlaceOf } from '../../core/remote/herdr-labels'
import { UNNAMED_SESSION } from '../../core/view/session-short-name'
import { listsAsAgent, type HostBinding } from './binding'
import type { Terminal } from './core'

/**
 * Names a terminal's session, given every terminal the host lists: its explicit label, else its tab's name when no
 * other agent shares the tab, else its own title. The session list and the open session's header both call it.
 */
export function terminalNamer(
  terminals: readonly Terminal[],
  source: HostBinding['source'],
): (terminal: Terminal) => string {
  const agents = agentsPerTab(
    terminals.filter(t => t.state === 'live'),
    t => listsAsAgent(t, source),
  )
  return terminal =>
    herdrSessionTitle({
      explicitTitle: terminal.labels?.['inbox.title'],
      where: ownPlaceOf(terminal.labels),
      title: terminal.title,
      name: terminal.name,
      programName: terminal.status?.app,
      sharedTab: (agents.get(terminal.labels?.['herdr.tab'] ?? '') ?? 0) > 1,
      fallback: UNNAMED_SESSION,
    })
}

import { isSessionFile } from '../view/session-files'

/** The label that names the session a terminal runs, so the Herdr look can find its published file. */
export const SESSION_LABEL = 'inbox.session'

/**
 * How many terminals in each Herdr tab, keyed by the `herdr.tab` label, run an agent: a session, which carries a valid
 * `SESSION_LABEL`, or an agent without the inbox, as `runsAgent` reads it from the look's own terminal data. A shell
 * split is neither, so it never makes a tab shared.
 */
export function agentsPerTab<T extends { labels?: Readonly<Record<string, string | undefined>> | null }>(
  terminals: readonly T[],
  runsAgent: (terminal: T) => boolean,
): Map<string, number> {
  const counts = new Map<string, number>()
  for (const t of terminals) {
    const tab = t.labels?.['herdr.tab']
    const sessionId = t.labels?.[SESSION_LABEL]
    const runsSession = sessionId !== undefined && isSessionFile(`${sessionId}.json`)
    if (tab && (runsSession || runsAgent(t))) counts.set(tab, (counts.get(tab) ?? 0) + 1)
  }

  return counts
}

/**
 * The terminal label that names the pane showing the Herdr look beside it. Herdr keeps a mod pane with its tab, so the
 * panel outlives the host that opened it, and every host in the terminal reads this label. The look reads it to find
 * its own pane, since Herdr names that pane in `props()` only for a pane header.
 */
export const PANEL_LABEL = 'inbox.panel'

/**
 * The label that names the app home a session's host publishes under, so the Herdr look on another computer finds the
 * session file there. Herdr runs a look's commands on that machine in its own environment, without the terminal's
 * `HERDR_APP_HOME`.
 */
export const HOME_LABEL = 'inbox.home'

/** The label the Herdr look sets on the session's terminal after it writes a press, so a host following `hc events` reads it. */
export const PRESS_LABEL = 'inbox.press'

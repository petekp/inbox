import { isSessionFile } from '../view/session-files'

/** The label that names the session a terminal runs, so the Herdr look can find its published file. */
export const SESSION_LABEL = 'inbox.session'

/**
 * The space and tab of a terminal, as its `where` label gives them. None for a terminal with no tab of its own, whose
 * `where` is that of the terminal that started it.
 */
export const ownPlaceOf = (labels: Readonly<Record<string, string | undefined>> | null | undefined) =>
  labels?.['herdr.tab'] ? labels.where : undefined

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

/** The label Herdr sets to the id of the Space a terminal is in. */
export const SPACE_LABEL = 'herdr.space'

/** The id this computer's Herdr knows a Space of `machine` by, or of this computer for null. */
export const spaceOn = (machine: string | null, space: string): string =>
  machine === null ? space : `${machine}/${space}`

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

/**
 * The label a script sets on its own terminal, as `inbox.panel-request=<id>`, to ask the Herdr look to open the panel
 * beside that terminal. A script on a machine connected to the Herdr app cannot run `herdr-app` there, and Herdr shows
 * the app every connected machine's terminal labels. The look acts once per id, only on a terminal that carries
 * `fleet.domain`, and answers with `PANEL_OPENED_LABEL`.
 */
export const PANEL_REQUEST_LABEL = 'inbox.panel-request'

/** The label the Herdr look sets to the request's id once the panel is open beside the terminal. */
export const PANEL_OPENED_LABEL = 'inbox.panel-opened'

/** The label the Herdr look sets on the session's terminal after it writes a press, so a host following `hc events` reads it. */
export const PRESS_LABEL = 'inbox.press'

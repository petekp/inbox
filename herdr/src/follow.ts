import type { ForegroundProcess } from '../../core/remote/codex-daemon'
import { HOME_LABEL, PANEL_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { isSessionFile } from '../../core/view/session-files'
import { agentNameOfApp } from '../../core/domain/client-features'
import { reportedApp } from '../../core/remote/session-parent'
import { sessionKeyOf, type SessionKey } from '../../core/domain/session-tree'
import { addressOn, appHomeOf, hostOf, machineOf } from './machine'

/** What the look reads from Herdr's live data to pick a terminal. Each field is the part of Herdr's own value it uses. */
export type Where = {
  focused: { tab: string; terminal: string | null } | null
  panes: readonly { tab: string; terminal: string | null }[]
  terminals: readonly {
    address: string
    labels?: Record<string, string> | null
    program?: { key?: string; name: string; shell: boolean } | null
    foreground?: ForegroundProcess | null
    report?: unknown
  }[]
}

/**
 * Whether a Codex CLI runs on the daemon every Codex CLI shares, which reports to no terminal, or null before the
 * first answer.
 */
type IsOnSharedDaemon = (cli: ForegroundProcess) => boolean | null

const NOT_ASKED: IsOnSharedDaemon = () => false

/**
 * What the look shows. `terminal` is the one it follows, which it keeps while the look itself has focus. A session names
 * the `machine` its host runs on, null for this computer, and the `appHome` its host publishes under, or null from a
 * host that does not say. `agent` is its agent's name, or null when the terminal reports none. A session that ended keeps its label until the host clears it, so a labeled terminal back at
 * its shell reads as ended.
 */
export type Followed =
  | {
      is: 'session'
      terminal: string
      sessionId: string
      machine: string | null
      appHome: string | null
      agent: string | null
    }
  | { is: 'ended'; terminal: string }
  | { is: 'no-inbox'; terminal: string; program: string | null; isCodexOnSharedDaemon: boolean | null }
  | { is: 'no-terminal' }

/** What a page's session is doing: what the look follows, or a session Herdr no longer lists. */
export type PageFollowed = Followed | { is: 'gone' }

/** A Codex CLI that `t` runs in its foreground on this machine. A terminal on another machine has an address with its name. */
function codexOf(t: Where['terminals'][number] | undefined): ForegroundProcess | null {
  const isLocalCodex = t !== undefined && t.program?.key === 'codex' && !t.address.includes('/')
  return isLocalCodex ? (t.foreground ?? null) : null
}

function shownOf(where: Where, address: string, isOnSharedDaemon: IsOnSharedDaemon): Followed {
  const t = where.terminals.find(x => x.address === address)
  const sessionId = t?.labels?.[SESSION_LABEL]
  const isSafeSessionId = sessionId !== undefined && isSessionFile(`${sessionId}.json`)
  if (!isSafeSessionId) {
    const codex = codexOf(t)
    const isCodexOnSharedDaemon = codex === null ? false : isOnSharedDaemon(codex)
    return { is: 'no-inbox', terminal: address, program: t?.program?.name ?? null, isCodexOnSharedDaemon }
  }

  const machine = machineOf(address)
  const appHome = appHomeOf(t?.labels?.[HOME_LABEL])

  return t?.program?.shell
    ? { is: 'ended', terminal: address }
    : { is: 'session', terminal: address, sessionId, machine, appHome, agent: agentNameOfApp(reportedApp(t ?? {})) }
}

/**
 * Where Herdr placed this copy of the look, from its props. `pane` is the pane Herdr names for a pane header. `beside`
 * is the terminal a host split the panel beside, which the host labels with the panel's pane id. A copy with neither
 * is an overlay, a panel opened with no props, or a block of the shown layout.
 */
export type Placement = { pane?: string; beside?: string; isOverlay: boolean }

type Pane = { pane: string; tab: string; terminal?: string | null; mod?: string | null }
type Labelled = { address: string; labels?: Record<string, string> | null }

/**
 * The `shared()` key under which each look split beside a terminal lists its own pane. Herdr gives a look no fact that
 * tells a layout block from a panel opened before hosts passed `beside`, since neither has props, so a look with no
 * props reads this list to tell those panels from the ones split beside a terminal.
 */
export const BESIDE_PANES_KEY = 'inbox.beside-panes'

/**
 * The list to keep under `BESIDE_PANES_KEY`: the inbox panes still open that `stored` lists, with `ownPane` added when
 * missing, and whether that differs from `stored`. Writing it whenever it differs drops a closed pane at once, so a pane
 * id Herdr gives a later pane is never read as one split beside a terminal.
 */
export function besidePanesOf(stored: unknown, panes: readonly Pane[], ownPane?: string) {
  const given = Array.isArray(stored) ? stored : []
  const open = given.filter(
    (p): p is string => typeof p === 'string' && panes.some(x => x.pane === p && x.mod === 'inbox'),
  )
  const listed = ownPane === undefined || open.includes(ownPane) ? open : [...open, ownPane]
  return { listed, isChanged: JSON.stringify(listed) !== JSON.stringify(given) }
}

/** The pane of the look a host split beside `beside`, which the host names in that terminal's `inbox.panel` label. */
export function splitPaneOf(beside: string | undefined, panes: readonly Pane[], terminals: readonly Labelled[]) {
  const labelled = terminals.find(t => t.address === beside)?.labels?.[PANEL_LABEL]
  const pane = beside && labelled ? addressOn(machineOf(beside), labelled) : undefined
  return panes.some(p => p.pane === pane && p.mod === 'inbox') ? pane : undefined
}

/**
 * The tab the look follows terminals in: its own pane's tab, when its props lead to that pane; else, for a panel split
 * beside a terminal before the host labelled it, that terminal's tab. An overlay follows the focused tab. Any other look
 * keeps its tab while a panel it may be is there. Those are the inbox panes, less the ones `besidePanes` lists for a
 * look with no props. Else it takes the one tab that holds such panes, else the focused tab, else the tab it was in. A
 * look with no props may be a layout block or a panel opened before hosts passed `beside`, and Herdr tells them apart
 * in no fact. No shipped layout holds an inbox block, so the rule favors the panel. A layout block keeps to the tab of
 * such a panel while that panel is open, and follows the focused tab once every inbox pane is listed.
 */
export function tabOf(
  placement: Placement,
  panes: readonly Pane[],
  terminals: readonly Labelled[],
  besidePanes: readonly string[],
  focusedTab: string | undefined,
  current: string | null,
): string | null {
  const ownPane = placement.pane ?? splitPaneOf(placement.beside, panes, terminals)
  const own = panes.find(p => p.pane === ownPane)
  if (own) return own.tab
  const besideTab = placement.beside === undefined ? undefined : panes.find(p => p.terminal === placement.beside)?.tab
  if (besideTab) return besideTab
  if (placement.isOverlay) return focusedTab ?? current
  const hasNoProps = placement.beside === undefined
  const isPossiblyOwn = (p: Pane) => p.mod === 'inbox' && !(hasNoProps && besidePanes.includes(p.pane))
  const panelTabs = new Set(panes.flatMap(p => (isPossiblyOwn(p) ? [p.tab] : [])))
  const isInPanelTab = current !== null && panelTabs.has(current)
  if (isInPanelTab) return current
  const onlyPanelTab = panelTabs.size === 1 ? [...panelTabs][0] : undefined
  return onlyPanelTab ?? focusedTab ?? current
}

/** Where this copy's props place the look. */
export function placementOf(given: unknown): Placement {
  const fields = given !== null && typeof given === 'object' ? (given as Record<string, unknown>) : {}
  const pane = typeof fields.pane === 'string' ? fields.pane : undefined
  const beside = typeof fields.beside === 'string' ? fields.beside : undefined
  return { pane, beside, isOverlay: fields.overlay !== undefined }
}

/**
 * The terminal the look follows in its tab, `tab`: the focused one; else the one it followed last, while the look or
 * another tab has focus; else the first terminal in the tab with a session label; else the tab's first terminal.
 */
export function follow(
  where: Where,
  tab: string,
  last: string | null,
  isOnSharedDaemon: IsOnSharedDaemon = NOT_ASKED,
): Followed {
  const inTab = where.panes.flatMap(p => (p.tab === tab && p.terminal ? [p.terminal] : []))
  const focused = where.focused?.tab === tab ? where.focused.terminal : null
  const isLabeled = (address: string) =>
    Boolean(where.terminals.find(x => x.address === address)?.labels?.[SESSION_LABEL])
  const address =
    [focused, last].find(a => a !== null && inTab.includes(a)) ?? inTab.find(isLabeled) ?? inTab[0] ?? null

  return address === null ? { is: 'no-terminal' } : shownOf(where, address, isOnSharedDaemon)
}

/** A session, and the terminal it runs on. */
export type TerminalSession = { terminal: string; key: SessionKey }

/**
 * The session on the followed terminal, or the one that ran there last. `last` is what this gave before. Another
 * terminal with no session has none, and neither has a terminal where a Codex on the shared daemon took over.
 */
export function lastSessionAt(at: Followed, last: TerminalSession | null): TerminalSession | null {
  if (at.is === 'session')
    return { terminal: at.terminal, key: sessionKeyOf('herdr', hostOf(at.machine), at.sessionId) }
  const terminal = at.is === 'no-terminal' ? null : at.terminal
  const isOtherAgent = at.is === 'no-inbox' && at.isCodexOnSharedDaemon === true

  return terminal !== last?.terminal || isOtherAgent ? null : last
}

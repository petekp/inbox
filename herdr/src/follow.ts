import type { ForegroundProcess } from '../../core/remote/codex-daemon'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { isSessionFile } from '../../core/view/session-files'
import { machineOf } from './machine'

/** What the look reads from Herdr's live data to pick a terminal. Each field is the part of Herdr's own value it uses. */
export type Where = {
  focused: { tab: string; terminal: string | null } | null
  panes: readonly { tab: string; terminal: string | null }[]
  terminals: readonly {
    address: string
    labels?: Record<string, string> | null
    program?: { key?: string; name: string; shell: boolean } | null
    foreground?: ForegroundProcess | null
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
 * host that does not say. A session that ended keeps its label until the host clears it, so a labeled terminal back at
 * its shell reads as ended.
 */
export type Followed =
  | { is: 'session'; terminal: string; sessionId: string; machine: string | null; appHome: string | null }
  | { is: 'ended'; terminal: string }
  | { is: 'no-inbox'; terminal: string; program: string | null; isCodexOnSharedDaemon: boolean | null }
  | { is: 'no-terminal' }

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

  const home = t?.labels?.[HOME_LABEL]
  const appHome = home?.startsWith('/') ? home : null

  return t?.program?.shell
    ? { is: 'ended', terminal: address }
    : { is: 'session', terminal: address, sessionId, machine: machineOf(address), appHome }
}

/**
 * The tab the look follows terminals in. A pane header gets its own pane's tab, which Herdr names in its props. A panel
 * split beside a terminal is an inbox mod pane that Herdr names in no prop. So the look keeps its tab while an inbox
 * pane is in it, else takes the one tab that holds inbox panes. With inbox panes in several tabs or in none, it takes
 * the focused tab, else the tab it was in. A look placed as a layout block, outside any tab, has no prop that tells it
 * from a split panel either, so it follows focus only while no inbox pane is open.
 */
export function tabOf(
  propsPane: string | undefined,
  panes: readonly { pane: string; tab: string; mod?: string | null }[],
  focusedTab: string | undefined,
  current: string | null,
): string | null {
  const own = panes.find(p => p.pane === propsPane)
  if (own) return own.tab
  const inboxTabs = new Set(panes.flatMap(p => (p.mod === 'inbox' ? [p.tab] : [])))
  const isInOwnTab = current !== null && inboxTabs.has(current)
  if (isInOwnTab) return current
  const onlyInboxTab = inboxTabs.size === 1 ? [...inboxTabs][0] : undefined
  return onlyInboxTab ?? focusedTab ?? current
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

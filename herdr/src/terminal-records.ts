import { delegateRef } from '../../core/domain/children'
import { sessionKeyOf } from '../../core/domain/session-tree'
import { SESSION_LABEL } from '../../core/remote/herdr-labels'
import { isBlockedState } from '../../core/remote/session-parent'
import type { LiveTerminal } from '../../core/view/scoped-view'
import type { HerdrTerminalRecord } from './herdr-provider'
import { hostOf, machineOf } from './machine'

/** A terminal as Herdr's own types give it, which leave its fields open. */
type ListedTerminal = Record<string, any>
type ListedSpace = { tabs: readonly { id: string; name?: string; named?: boolean }[] }

/** What the look reads of each terminal Herdr lists. `tabName` is the name the person gave its tab, or null. */
export function terminalRecordsOf(listed: readonly ListedTerminal[], inSpaces: readonly ListedSpace[]) {
  const tabById = new Map<string, { name?: string; named?: boolean }>()
  for (const space of inSpaces) {
    for (const tab of space.tabs) tabById.set(tab.id, tab)
  }

  return listed.map(
    ({ address, parent, title, name, cwd, labels, program, foreground, state, status, status_ms, report }) => {
      const tabId = labels?.['herdr.tab']
      const tab = tabId ? tabById.get(tabId) : undefined
      return {
        address,
        parent: typeof parent === 'string' ? parent : null,
        tabName: tab ? (tab.named ? (tab.name ?? null) : null) : undefined,
        title: typeof title === 'string' ? title : null,
        name: typeof name === 'string' ? name : null,
        cwd: typeof cwd === 'string' ? cwd : null,
        labels,
        program,
        foreground,
        state,
        status,
        statusSince: typeof status_ms === 'number' ? status_ms : null,
        report,
      }
    },
  )
}

/** One that ended, or is back at its shell, waits for nothing, whatever its agent last reported. */
export function liveTerminalOf(t: HerdrTerminalRecord): LiveTerminal {
  const machine = machineOf(t.address)
  const sessionId = t.labels?.[SESSION_LABEL]
  const hasEnded = t.state !== 'live' || t.program?.shell === true
  return {
    address: t.address,
    host: machine ?? 'local',
    ref: delegateRef(t.name || t.address.slice(t.address.indexOf('/') + 1)),
    sessionKey: sessionId === undefined ? null : sessionKeyOf('herdr', hostOf(machine), sessionId),
    isBlocked: !hasEnded && isBlockedState(t.status),
    stateSince: t.statusSince ?? null,
  }
}

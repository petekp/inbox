import { PANEL_LABEL } from '../../core/remote/herdr-labels'
import type { Placement } from './follow'
import { addressOn, machineOf } from './machine'

type Pane = { pane: string; tab: string; terminal?: string | null; mod?: string | null }
type Labelled = { address: string; labels?: Record<string, string> | null }
type LabelCalls = { hc(args: string[]): Promise<unknown> }

/**
 * The `inbox.panel` label a panel opened with no props, as from Herdr's palette, sets on the terminal it follows, so a
 * host's later open finds this panel and splits no second one. Null when the look has props or is an overlay, does not
 * know its own pane, follows no terminal of its tab on this machine, or a terminal of its tab already names an inbox
 * pane there.
 */
export function ownPanelLabel(
  placement: Placement,
  ownPane: string | undefined,
  tab: string,
  panes: readonly Pane[],
  terminals: readonly Labelled[],
  followed: string | null,
): { terminal: string; pair: string } | null {
  const hasProps = placement.pane !== undefined || placement.beside !== undefined || placement.isOverlay
  const tabPanes = panes.filter(p => p.tab === tab)
  const tabTerminals = new Set(tabPanes.flatMap(p => p.terminal ?? []))
  const isFollowedHere = followed !== null && tabTerminals.has(followed) && machineOf(followed) === null
  if (hasProps || ownPane === undefined || !isFollowedHere) return null
  const panels = new Set(tabPanes.flatMap(p => (p.mod === 'inbox' ? [p.pane] : [])))
  const isNamed = terminals.some(t => {
    const pane = tabTerminals.has(t.address) ? t.labels?.[PANEL_LABEL] : undefined
    return pane !== undefined && panels.has(addressOn(machineOf(t.address), pane))
  })

  return isNamed ? null : { terminal: followed, pair: `${PANEL_LABEL}=${ownPane}` }
}

/** Sets `ownPanelLabel`'s label, when there is one. */
export function labelOwnPanel(
  calls: LabelCalls,
  cx: { spawn(body: () => unknown): unknown },
  ...args: Parameters<typeof ownPanelLabel>
): void {
  const label = ownPanelLabel(...args)
  if (label) cx.spawn(() => calls.hc(['label', label.terminal, label.pair]).catch(() => null))
}

import type { Pane } from './follow'

type HerdrCalls = {
  panes(): readonly Pane[]
  run(command: string, args: { terminal: string }): unknown
}

/**
 * Takes the person to `terminal`: to its pane, or to a peek over the tab when it has none, as a helper started in the
 * background does. Herdr's own agents list opens such a helper the same way.
 */
export function goToTerminal(herdr: HerdrCalls, terminal: string): void {
  const hasPane = herdr.panes().some(pane => pane.terminal === terminal)
  herdr.run(hasPane ? 'pane.focus' : 'terminal.peek', { terminal })
}

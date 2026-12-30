export const focusedByLook: string[] = []
export const peekedByLook: string[] = []
export const splitByLook: string[] = []

const RAN = { 'pane.focus': focusedByLook, 'terminal.peek': peekedByLook, 'pane.split': splitByLook }

export const run = (command: keyof typeof RAN, to: { terminal: string; pane?: string }) =>
  void RAN[command].push(to.pane ?? to.terminal)

import type { Handler, Painted } from './painted'

export type KeyBinding = { keystroke: string; action: string; context?: string | null }

export function boundTo(key: string, bindings: readonly KeyBinding[], nodes: readonly Painted[]): Handler | undefined {
  const reached = bindings.flatMap(({ keystroke, action, context }) => {
    const at = keystroke === key && nodes.find(n => n.keyContext === context && n.actions.has(action))

    return (at && at.actions.get(action)) || []
  })

  return reached[0]
}

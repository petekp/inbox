import type { ScopeController } from '../src/scope-controller'

export function finishedDraw(controller: ScopeController, followedTerminal: string | null, now: number) {
  const result = controller.drawZoomed(followedTerminal, now)
  controller.drew(result.drawn)

  return result
}

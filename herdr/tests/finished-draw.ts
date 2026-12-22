import type { ScopeController } from '../src/scope-controller'

export function finishedDraw(controller: ScopeController, followedTerminal: string | null, now: number) {
  const view = controller.viewFor(followedTerminal, now)
  const result = controller.drawZoomed(followedTerminal, now, view)
  controller.screen.drawn.rows = result.drawn
  controller.drew(result.drawn, view)

  return result
}

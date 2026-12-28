import type { PaneSteps } from '../src/paint-steps'
import type { PageWork } from '../src/paint-page'

export const askForPage = (steps: PaneSteps): void => steps.contextOf({ notify: () => undefined } as never).notify()

export function whole<T>(work: PageWork<T>): T {
  let part = work.next()
  while (!part.done) part = work.next()

  return part.value
}

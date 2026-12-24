import type { PageWork } from '../src/paint-steps'

export function whole<T>(work: PageWork<T>): T {
  let part = work.next()
  while (!part.done) part = work.next()

  return part.value
}

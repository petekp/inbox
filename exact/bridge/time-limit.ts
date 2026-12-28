/**
 * A question that turns true `ms` from now. It asks two clocks: the steady one stops while the Mac sleeps, and the wall
 * clock can be set back.
 */
export function endsAfter(ms: number): () => boolean {
  const steadyEnd = performance.now() + ms
  const wallEnd = Date.now() + ms
  return () => performance.now() >= steadyEnd || Date.now() >= wallEnd
}

/** The progress of a cubic-bezier(`ax`, `ay`, `bx`, `by`) curve after the share `x` of its time. */
function bezier(ax: number, ay: number, bx: number, by: number, x: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  const at = (t: number, a: number, b: number) => 3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * b + t ** 3
  let lo = 0
  let hi = 1
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2
    if (at(mid, ax, bx) < x) lo = mid
    else hi = mid
  }

  return at((lo + hi) / 2, ay, by)
}

/** The progress of an `ease-out` fade, cubic-bezier(0, 0, .58, 1), after the share `x` of its time. */
export const easeOut = (x: number): number => bezier(0, 0, 0.58, 1, x)

/** The progress of a fade after the share `x` of its time: `ease-in`, cubic-bezier(.42, 0, 1, 1), if `isEasedIn`. */
export const eased = (x: number, isEasedIn = false): number => (isEasedIn ? bezier(0.42, 0, 1, 1, x) : easeOut(x))

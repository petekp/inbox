import type { Painted } from '../herdr/tests/gpui-stand-in'

/**
 * Whether a person can see a node: no box around it is set to no opacity. A box set to no height is not hidden, since a
 * box that fits its content holds no height until Herdr measures it a draw later.
 */
export function isVisible(n: Painted): boolean {
  for (let up: Painted | null = n; up; up = up.parent) if (up.style.opacity === 0) return false
  return true
}

/** The block a drawn node belongs to: the id of the nearest box around it, as the frame stand-in names a text's block. */
export function blockOfNode(n: Painted): string | null {
  for (let up: Painted | null = n; up; up = up.parent) if (up.id?.startsWith('box ')) return up.id.slice(4)
  return null
}

/** The target a click names: the first whose id or label holds its label, else the n-th. */
export function pickOf(targets: Painted[], e: { n: number; label?: string }): Painted | undefined {
  const { label } = e
  if (label !== undefined) return targets.find(t => t.id?.includes(label) || t.label?.includes(label))

  return targets[e.n % Math.max(1, targets.length)]
}

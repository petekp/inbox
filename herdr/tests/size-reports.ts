import type { Painted } from './gpui-stand-in'

type Size = { width: number; height: number }

type SizeReport = { node: Painted; size: Size }

export class SizeReports {
  private last = new Map<string, Size>()
  private waiting: (SizeReport & { at: number })[] = []

  constructor(private lagMs = 0) {}

  report(sizes: SizeReport[], drawn: Painted[], cx: unknown, now = 0) {
    this.waiting.push(...sizes.map(s => ({ ...s, at: now + this.lagMs })))
    const due = this.waiting.filter(r => r.at <= now)
    this.waiting = this.waiting.filter(r => r.at > now)
    const drawnIds = new Set(drawn.flatMap(n => (n.id === null ? [] : [n.id])))
    for (const id of this.last.keys()) if (!drawnIds.has(id)) this.last.delete(id)
    for (const { node, size } of due) {
      const was = node.id === null ? undefined : this.last.get(node.id)
      if (was?.width === size.width && was?.height === size.height) continue
      if (node.id !== null) this.last.set(node.id, size)
      node.onSize?.(size, cx as never)
    }
  }
}

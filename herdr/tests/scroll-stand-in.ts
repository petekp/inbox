export class StandInScroll {
  scrolledTo: number[] = []
  y = 0
  viewport = 0
  content = 0
  offset() {
    return { x: 0, y: this.y }
  }
  viewport_size() {
    return { width: 0, height: this.viewport }
  }
  content_size() {
    return { width: 0, height: Math.max(this.content, this.viewport) }
  }
  scroll_to_item(index: number) {
    this.scrolledTo.push(index)
    if (index === 0) this.y = 0
  }
  settle(children: readonly { top: number; height: number }[]) {
    const child = children[this.scrolledTo.at(-1) ?? -1]
    this.scrolledTo = []
    this.content = Math.max(0, ...children.map(c => c.top + c.height))
    if (child && child.top < this.y) this.y = child.top
    else if (child && child.top + child.height > this.y + this.viewport)
      this.y = child.top + child.height - this.viewport
    this.y = Math.max(0, Math.min(this.y, this.content - this.viewport))
  }
  release() {
    return true
  }
}

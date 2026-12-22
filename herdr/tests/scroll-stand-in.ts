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
  release() {
    return true
  }
}

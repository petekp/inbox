type NestedView = { init(props: unknown): void; render(): unknown }
export type NestedViewClass = new () => NestedView

export class StandInEntity<Node extends { parent: Node | null }> {
  private readonly view: NestedView
  private kept: Node | null = null

  constructor(View: NestedViewClass, props: unknown) {
    this.view = new View()
    this.view.init(props)
  }

  changed() {
    this.kept = null
  }

  drawn(nodeOf: (element: unknown) => Node | null): Node | null {
    if (this.kept) this.kept.parent = null
    this.kept ??= nodeOf(this.view.render())
    return this.kept
  }

  release() {
    return true
  }
}

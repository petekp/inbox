import { View } from 'gpui-kit'
import type { Element } from 'gpui-kit'

type RowProps = { draw: () => Element }

/** One row of the list as a view of its own, so Herdr gives each row's draw its own 50 ms. */
export class RowView extends View {
  private draw: RowProps['draw'] | null = null

  override init(props: unknown): void {
    this.draw = (props as RowProps).draw
  }

  render(): Element {
    if (this.draw === null) throw new Error('a row drawn before its init')
    return this.draw()
  }
}

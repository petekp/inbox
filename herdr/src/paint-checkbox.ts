import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import type { Theme } from './paint-theme'

const CHECKBOX_PX = 11

/** An open task's □, as a box drawn as a shape, since the font's box is small beside the other marks. */
export const checkboxEl = (color: Theme[keyof Theme]): Element =>
  div().flex_none().w(CHECKBOX_PX).h(CHECKBOX_PX).border_1().border_color(color).rounded(3)

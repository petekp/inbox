import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import type { Paint } from './paint-theme'

/** A copy of `text`, drawn hidden and unwrapped, that reports its width under `key`: the width of its widest line. */
export const widthCopyEl = (id: string, key: string, text: string, p: Paint): Element =>
  div()
    .id(id)
    .absolute()
    .top(0)
    .left(0)
    .opacity(0)
    .h(0)
    .whitespace_nowrap()
    .on_size_change((size, cx) => p.measure(key, size, cx, true))
    .child(text)

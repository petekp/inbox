import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { v_flex } from 'gpui-base'
import type { Message } from './screen'
import { messageDrawn, messageNextAt, stepMessage } from './message-swap'
import type { MessageDrawn, MessageState } from './message-swap'
import { withWholeCommand } from './paint-chrome'
import { END_SPACE, INSIDE_GAP } from './paint-theme'
import type { Paint } from './paint-theme'
import { fadeEl } from './paint-parts'
import { sizeEl, springBox } from './paint-space'

/** The box the message's text sits in, at its measured height. */
const BOX = 'fit message'

/**
 * What the look shows in place of an inbox, centred in the pane as the Codex tab's empty page. Its text sits in a box
 * at its measured height, so a change of text that changes its height glides, and the centred text moves with it. The
 * text fades as `messageDrawn` says.
 */
function messageEl(d: MessageDrawn, p: Paint): Element {
  const { t } = p
  const m = d.message
  const text = v_flex()
    .w_full()
    .items_center()
    .gap(INSIDE_GAP)
    .child(
      div()
        .font_semibold()
        .text_center()
        .text_color(m.isError ? t.ansi1 : t.foreground)
        .child(m.title),
    )
    .when(m.hint !== null, e =>
      e.child(
        div()
          .whitespace_normal()
          .text_center()
          .text_color(t.muted)
          .child(withWholeCommand(m.hint ?? '')),
      ),
    )
  const faded = fadeEl(
    v_flex()
      .id('message text')
      .flex_none()
      .w_full()
      .child(sizeEl(d.key, p, text)),
    'message',
    d.fade.opacity,
    d.fade,
    p,
  )

  return v_flex()
    .flex_1()
    .justify_center()
    .items_center()
    .p(END_SPACE)
    .child(springBox(BOX, d.height).w_full().child(faded))
}

/** The message the look draws, held across draws so that a change of its text glides. */
export class MessageLook {
  private state: MessageState | null = null
  private made = 0

  /** Forgets the message, as when the look draws an inbox, so the next message draws at once. */
  forget(): void {
    this.state = null
  }

  /**
   * The element for `m` in the draw `p` paints, and when the look next draws for its change, or null. A message has no
   * page that forms: its first draw is at once, and after that only a box whose height changed with the pane's width,
   * as `isResized` says, takes its height at once.
   */
  draw(m: Message, p: Paint, isResized: (key: string) => boolean): { el: Element; nextAt: number | null } {
    const state = stepMessage(this.state, m, p.now, p.heights, () => `message ${this.made++}`)
    this.state = state

    return {
      el: messageEl(
        messageDrawn(state, p.now, p.heights, isResized, h => p.boxes.aimedAt(BOX, h, p.now)),
        p,
      ),
      nextAt: messageNextAt(state, p.now),
    }
  }
}

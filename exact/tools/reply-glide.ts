import type { Locator, Page } from './browser-page'

const TYPED = 'inbox-reply-typed'
const GLIDE_LIMIT_MS = 10_000

/**
 * Holds the glide that brings an opened reply into view until `listGlides` lets it go. The page starts it about 0.4 s
 * after Reply is pressed, which a busy computer can take longer than to type a reply. The app's own `isListGliding` does
 * not wait with it, so on a computer that slow it is over before the list moves.
 */
export const holdReplyGlide = (page: Page): Promise<void> =>
  page.evaluate(typed => {
    const scrollIntoView = Element.prototype.scrollIntoView
    const isTyped = new Promise(done => addEventListener(typed, done, { once: true }))
    Element.prototype.scrollIntoView = function (options) {
      const isReplyGlide =
        typeof options === 'object' &&
        options.behavior === 'smooth' &&
        document.activeElement instanceof HTMLTextAreaElement
      if (isReplyGlide) void isTyped.then(() => scrollIntoView.call(this, options))
      else scrollIntoView.call(this, options)
    }
  }, TYPED)

/** Lets the held glide go, and resolves as the list starts to move, or with false when it never does. */
export const listGlides = (field: Locator): Promise<boolean> =>
  field.evaluate(
    (element, { typed, limit }) =>
      new Promise<boolean>(done => {
        element.ownerDocument.addEventListener('scroll', () => done(true), { capture: true, once: true })
        setTimeout(() => done(false), limit)
        dispatchEvent(new Event(typed))
      }),
    { typed: TYPED, limit: GLIDE_LIMIT_MS },
  )

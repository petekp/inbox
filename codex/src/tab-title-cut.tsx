import type { ComponentProps } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { cutForEllipsis, cutLine } from '../../core/domain/text'
import type { NewRow } from '../../core/view/arrivals'
import { COLLAPSED_TITLE_LINES } from '../../core/view/row-parts'
import { Sep } from './tab-parted'
import { TitleTint } from './tab-title-tint'

/**
 * The title cut at a word to fit `el`'s clamped lines (`cutLine`), or null when it fits whole. A word cut that leaves
 * the last line empty stops before a word wider than a line, so the title is cut inside that word instead. It tries
 * each cut in a hidden copy of `el` beside it, at its width, so the copy takes the same rules, and drops the copy
 * after. The copy takes the first part's spacing, as `el` does. A word wider than a line overflows its line rather
 * than adding one, so a cut fits only when it overflows neither way.
 */
function cutTitleOf(el: HTMLElement, title: string): string | null {
  const copy = el.cloneNode(true) as HTMLElement
  const width = el.getBoundingClientRect().width
  copy.style.cssText = `position: absolute; visibility: hidden; margin-left: 0; padding-left: 0; text-indent: 0; width: ${width}px`
  const tint = copy.querySelector<HTMLElement>('.title-tint')
  el.after(copy)
  const show = (text: string) => {
    if (tint) tint.textContent = text
  }
  show(title)
  const lineHeight = copy.clientHeight / COLLAPSED_TITLE_LINES
  const fits = (text: string) => {
    show(text)

    return copy.scrollHeight <= copy.clientHeight + 0.5 && copy.scrollWidth <= copy.clientWidth + 0.5
  }
  const cut = cutLine(title, fits)
  show(cut)
  const isLastLineEmpty = cut !== title && copy.scrollHeight <= (COLLAPSED_TITLE_LINES - 1) * lineHeight + 0.5
  const result = isLastLineEmpty ? `${cutForEllipsis(title, fits)}…` : cut
  copy.remove()

  return result === title ? null : result
}

/**
 * The title cut at a word to fit one line `width` px wide (`cutLine`), or null when it fits whole. It tries each cut in
 * a hidden copy of `el` beside it, so the copy takes the same rules, and drops the copy after.
 */
function oneLineCutOf(el: HTMLElement, title: string, width: number): string | null {
  const copy = el.cloneNode(true) as HTMLElement
  copy.style.cssText = `position: absolute; visibility: hidden; margin-left: 0; padding-left: 0; text-indent: 0; max-width: none; overflow: hidden; width: ${width}px`
  const text = copy.querySelector<HTMLElement>('.title-tint') ?? copy
  el.after(copy)
  const cut = cutLine(title, shown => {
    text.textContent = shown

    return copy.scrollWidth <= copy.clientWidth + 0.5
  })
  copy.remove()

  return cut === title ? null : cut
}

/**
 * A settled row's result label cut at a word to one line (`cutLine`), or null when it fits whole. The room is the
 * line's width less the part's separator slot, since the label starts at the text edge on a line of its own. It tries
 * each cut in a hidden copy of `label` beside it, which takes the same font, and drops the copy after.
 */
function labelCutOf(label: HTMLElement, text: string, width: number): string | null {
  const copy = label.cloneNode(true) as HTMLElement
  copy.style.cssText = `position: absolute; visibility: hidden; white-space: nowrap; overflow: hidden; text-indent: 0; margin: 0; padding: 0; max-width: none; width: ${width}px`
  label.after(copy)
  const cut = cutLine(text, shown => {
    copy.textContent = shown

    return copy.scrollWidth <= copy.clientWidth + 0.5
  })
  copy.remove()

  return cut === text ? null : cut
}

/**
 * A settled row's result part: its separator and its label, cut at a word to one line as every look cuts it, and cut
 * again when the line's width changes. Until the first measure, CSS truncates the label.
 */
export function SettledResultPart({
  text,
  tint,
}: {
  text: string
  /** The row's own tint. A settled PR takes none. */
  tint?: Omit<ComponentProps<typeof TitleTint>, 'children'>
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const [cut, setCut] = useState<string | null>(null)
  useLayoutEffect(() => {
    const part = ref.current
    const line = part?.parentElement
    const label = part?.querySelector<HTMLElement>('.outcome-label')
    if (!part || !line || !label) return
    let width = -1
    const fit = () => {
      const now = line.getBoundingClientRect().width - parseFloat(getComputedStyle(part).paddingLeft)
      if (Math.abs(now - width) < 0.5) return
      width = now
      setCut(labelCutOf(label, text, now))
    }
    fit()
    const watch = new ResizeObserver(fit)
    watch.observe(line)

    return () => watch.disconnect()
  }, [text])

  return (
    <span ref={ref} class="part settled-result">
      <Sep />
      <span class="outcome-label">{tint ? <TitleTint {...tint}>{cut ?? text}</TitleTint> : (cut ?? text)}</span>
    </span>
  )
}

/**
 * A settled row's title part, tinted, and cut at a word to one line, as every look cuts it. The room is its `.parted`
 * line's width less the first part's separator space. It is read from the line, not the part, since a cut title
 * narrows the part. Until the first measure, CSS truncates the title.
 */
export function SettledTitlePart({
  title,
  tint,
  tone,
}: {
  title: string
  tint: NewRow | undefined
  tone: Parameters<typeof TitleTint>[0]['tone']
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const [cut, setCut] = useState<string | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    const line = el?.parentElement
    if (!el || !line) return
    let width = -1
    const fit = () => {
      const now = line.getBoundingClientRect().width - parseFloat(getComputedStyle(el).marginLeft)
      if (Math.abs(now - width) < 0.5) return
      width = now
      setCut(oneLineCutOf(el, title, now))
    }
    fit()
    const watch = new ResizeObserver(fit)
    watch.observe(line)

    return () => watch.disconnect()
  }, [title])

  return (
    <span ref={ref} class="part what">
      <TitleTint row={tint} tone={tone}>
        {cut ?? title}
      </TitleTint>
    </span>
  )
}

/**
 * A row's title part: its lead and its tinted title. Where `isClamped`, the closed row's form, a title longer than the
 * clamp's lines is cut at a word at the end of its last line, as every look cuts it, and cut again when the part's
 * width changes. Until the first measure, the clamp cuts it.
 */
export function TitlePart({
  lead,
  title,
  tint,
  isClamped,
}: {
  lead: string | undefined
  title: string
  tint: NewRow | undefined
  isClamped: boolean
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const [cut, setCut] = useState<string | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !isClamped) return setCut(null)
    let width = -1
    const fit = () => {
      const now = el.getBoundingClientRect().width
      if (Math.abs(now - width) < 0.5) return
      width = now
      setCut(cutTitleOf(el, title))
    }
    fit()
    const watch = new ResizeObserver(fit)
    watch.observe(el)

    return () => watch.disconnect()
  }, [title, isClamped])

  return (
    <span ref={ref} class="part title-part">
      {lead ? (
        <>
          <span class="lead">{lead}</span>{' '}
        </>
      ) : null}
      <TitleTint row={tint} tone="key">
        {isClamped && cut !== null ? cut : title}
      </TitleTint>
    </span>
  )
}

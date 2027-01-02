import type { BannerView } from '../../core/view/banners'
import type { BannerTone } from '../../core/view/tones'
import { HERDR_ASK_BUTTONS } from '../../core/remote/herdr-ask'
import { buttonCell, labelMark } from './panel-draw'
import type { ButtonFace } from './panel-lines'
import { visibleLength, wrapText } from './panel-text'
import type { Style, Tone } from './panel'

/** `inner` in a rounded box in the tone, filled with its tint. Each inner line fits `width - 4` cells. */
export function boxed(inner: string[], tone: BannerTone, width: number, s: Style): string[] {
  const room = width - 4
  const fill = (l: string) => s.banner(tone, 'fill', ` ${l}${' '.repeat(Math.max(0, room - visibleLength(l)))} `)
  const side = s.banner(tone, 'line', '│')

  return [
    s.banner(tone, 'line', `╭${'─'.repeat(width - 2)}╮`),
    ...inner.map(l => `${side}${fill(l)}${side}`),
    s.banner(tone, 'line', `╰${'─'.repeat(width - 2)}╯`),
  ]
}

const LEAD_TONES: Record<BannerTone, Tone> = { error: 'error', warning: 'needsYou', notice: 'key', ask: 'key' }

/** A banner's lines: its lead in bold, in the tone's color, then its body, wrapped inside the box, then `under`. */
export function bannerLines(b: BannerView, width: number, s: Style, under: string[] = []): string[] {
  const text = b.body ? `${b.lead} ${b.body}` : b.lead
  const lead = (w: string) => s.tone(LEAD_TONES[b.tone], s.bold(w))
  let leadLeft = b.lead.replace(/[^\S\xa0]+/g, '').length
  const inLead = (w: string) => {
    const isLead = leadLeft > 0
    leadLeft -= w.length

    return isLead ? lead(w) : w
  }
  const lines = wrapText(text, width - 4).map(line => line.split(' ').map(inLead).join(' '))

  return boxed([...lines, ...under], b.tone, width, s)
}

/**
 * The Herdr install question's answers as one line of keys, or one line each when they do not fit beside each other
 * inside a banner `width` wide. Install is underlined and marked, as omp marks a recommended answer.
 */
export function herdrAskKeyLines(width: number, s: Style): string[] {
  const room = width - 4
  const cells = HERDR_ASK_BUTTONS.map(a => {
    const face: ButtonFace = { label: a.label, key: a.hotkey, isRecommended: a.isYes, isFollowUp: false }
    const mark = a.isYes ? labelMark(face, room, s) : ''

    return buttonCell(face, false, s, mark).trimEnd()
  })
  const together = cells.join('  ')

  return visibleLength(together) <= room ? [together] : cells
}

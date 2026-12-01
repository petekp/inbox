import type { Element } from 'gpui-kit'
import { ROW_FADE_MS, enterDelayMs } from '../../core/view/row-motion'
import type { RowBlock } from './blocks'
import type { RowMotion } from './motion'
import type { Paint } from './paint-theme'
import { fadeEl } from './paint-parts'
import { contentBoxId } from './paint-space'
import { panelId } from './heights'

/**
 * `el` fading as the row's panel fades while the row opens or closes. The trunk beside a wrapped title fades with the
 * panel, so the tree comes and goes whole with the lines it joins. The panel of a form a row leaves keeps what it
 * showed while it fades out with that form's lines. A panel that waits for its space shows nothing from its first draw,
 * so a panel the row's former form drew does not fade out under the new form as it fades in. An opening panel fades in
 * once the row's content box, which takes the panel's height when it measures, is nearly open. A panel whose steps are
 * those of the open form's lines (`isPanelWithLines`) draws inside the row's form, which fades those lines, so it takes
 * no fade of its own there.
 */
export function panelFadeEl(r: RowBlock, m: RowMotion | undefined, p: Paint, el: Element): Element {
  const opacity = m?.isPanelWithLines ? null : (m?.swap?.panel ?? m?.panel ?? null)
  if (opacity === null) return el
  const stepFadeMs = m?.panelFadeMs ?? null
  const fadesAt = stepFadeMs === null ? (m?.panelFadesAt ?? null) : null
  const isHidden = fadesAt !== null && opacity === 0
  const boxAt = p.boxes.at(contentBoxId(r.id, m))
  const opensAt = boxAt === undefined ? fadesAt : boxAt + enterDelayMs(p.heights.get(panelId(r.id)) ?? 0)
  const startsAt = fadesAt !== null && !isHidden ? Math.max(fadesAt, opensAt ?? fadesAt) : p.now
  const duration = isHidden ? 0 : (stepFadeMs ?? ROW_FADE_MS[m?.state ?? 'open'])

  return fadeEl(el, panelId(r.id), opacity, { duration, startsAt, isEasedIn: m?.isPanelEasedIn === true }, p)
}

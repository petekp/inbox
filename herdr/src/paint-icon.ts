import { div, image } from 'gpui-kit'
import type { Color, Element } from 'gpui-kit'
import { PROJECT_ICON_PT, PROJECT_ICON_RADIUS_PT, PROJECT_TEXT_PT } from '../../core/view/layout'
import { contrastRatio } from '../../core/view/tones'
import type { RowBlock } from './blocks'
import { LINE, type Theme } from './paint-theme'
import type { ProjectIcon } from './project-block'

const LETTER_TEXT = 12

/** How strongly the icon of a project that can't be read shows. */
const DIM_OPACITY = 0.45

const HEX = /^#[0-9a-f]{6}$/i

/** A tile's color, a color of the theme by its name or its own, or null for one the theme does not name. */
const tileOf = (color: string | null, t: Theme): Theme[keyof Theme] | null => {
  if (color === null) return null
  if (HEX.test(color)) return color as Theme[keyof Theme]
  return color in t ? t[color as keyof Theme] : null
}

const letterEl = ({ letter, color }: ProjectIcon, t: Theme): Element => {
  const tile = tileOf(color, t)
  const isLight = tile !== null && contrastRatio('#ffffff', tile) < contrastRatio('#000000', tile)
  const ink: Color = tile === null ? t.muted : isLight ? '#000000' : '#ffffff'

  return div()
    .size_full()
    .rounded(PROJECT_ICON_RADIUS_PT)
    .bg(tile ?? t.raised)
    .text_color(ink)
    .text_size(LETTER_TEXT)
    .line_height(LINE)
    .font_weight(600)
    .text_center()
    .child(letter)
}

/** Project `icon` in the column before the text of row `r`: its picture, or its letter on a tile. */
export function iconEl(r: RowBlock, icon: ProjectIcon, t: Theme): Element {
  const drawn =
    icon.picture === null ? letterEl(icon, t) : image(icon.picture).size_full().rounded(PROJECT_ICON_RADIUS_PT)

  return div()
    .id(`icon ${r.id}`)
    .flex_none()
    .w(PROJECT_TEXT_PT)
    .child(
      div()
        .id(`icon tile ${r.id}`)
        .size(PROJECT_ICON_PT)
        .tooltip(icon.name)
        .accessibility_label(icon.name)
        .when(r.isDim, e => e.opacity(DIM_OPACITY))
        .children(icon.isReading ? [] : [drawn]),
    )
}

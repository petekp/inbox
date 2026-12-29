// What the button beside a point opens: its picture, page, file or link.

import type { Point } from '../../types'
import type { Effect } from '../view/press-reducer'
import { sameText } from './ask-words'
import { canOpenPreviews } from './option-previews'
import { linkCopy, pathCopy } from './other-machine'
import type { OtherMachine } from './other-machine'
import { isPicture } from './point-pictures'

const isLink = (preview: string) => /^https:/i.test(preview)

export function kindOf(preview: string): 'picture' | 'page' | 'link' | 'file' {
  if (isLink(preview)) return 'link'
  if (isPicture(preview)) return 'picture'

  return /\.html?$/i.test(preview) ? 'page' : 'file'
}

/** What a look on another computer copies in place of an open it cannot make, or null when it can. */
function copyInstead(preview: string, name: string, there: OtherMachine | null) {
  if (isLink(preview)) return there === null ? null : linkCopy(preview, name)

  return there === null || canOpenPreviews(there) ? null : pathCopy(preview, name, there)
}

export function openPointLabel(preview: string, there: OtherMachine | null): string {
  const kind = kindOf(preview)
  if (copyInstead(preview, '', there) === null) return `Open ${kind}`

  return kind === 'link' ? 'Copy link' : `Copy path to ${kind}`
}

/** What a press on the button of the point `name` opens or copies. None when the point is gone or shows nothing. */
export function openPointEffects(
  item: { points?: readonly Point[] },
  name: string,
  there: OtherMachine | null = null,
): Effect[] {
  const point = item.points?.find(p => sameText(p.name, name))
  const target = point?.opens ?? point?.preview
  if (!point || !target) return []
  const copy = copyInstead(target, point.name, there)

  return copy === null ? [{ kind: 'open', target, name: point.name }] : [{ kind: 'copy', ...copy, isCommand: false }]
}

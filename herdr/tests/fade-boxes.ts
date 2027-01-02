import type { Painted } from './gpui-stand-in'

const BUTTON_FADE = 'lit '
const FADE_PREFIXES = [
  'box ',
  'panel ',
  'buttons ',
  'status ',
  'lower ',
  'form ',
  'mark ',
  'age ',
  'warning ',
  'added ',
  'later ',
  'dropped ',
  'text field ',
  'count ',
  'fold count ',
  'fold chevron ',
  'message ',
  'highlight ',
  'card ',
  'bright ',
  'lead words ',
  'title words ',
  BUTTON_FADE,
]
const FADE_ID = new RegExp(`^(?:${FADE_PREFIXES.join('|')})`)
const TIMED_BUTTON_ID = /^button .* undo$/
export const fadesOn = (id: string | null | undefined): boolean =>
  id != null && (FADE_ID.test(id) || TIMED_BUTTON_ID.test(id))

export function checkFadeIds(root: Painted) {
  const walk = (n: Painted) => {
    const isFading = n.transitions.get('opacity') !== undefined && n.style.opacity !== undefined && !n.style.isAbsolute
    if (isFading && boxOf(n) === null)
      throw new Error(
        `${n.id ?? 'an element with no id'} fades, but no prefix in FADE_PREFIXES starts its id or a box's it is in, so its fade reads as a pop`,
      )
    n.kids.forEach(walk)
  }
  walk(root)
}

export function cuttingBoxOf(n: Painted): string | null {
  for (let up: Painted | null = n; up; up = up.parent)
    if (fadesOn(up.id) && !up.id?.startsWith(BUTTON_FADE)) return up.id ?? null
  return null
}

export function boxOf(n: Painted): string | null {
  for (let up: Painted | null = n; up; up = up.parent) if (fadesOn(up.id)) return up.id ?? null
  return null
}

import { fadePseudoWith, isFadingIn } from './tab-glide'
import { holdLine, isGlidingRow, isHeldLine, isHeldRow } from './tab-line-holds'
import { root } from './tab-state'

const ENTERING = '.connector-entering'

/** Each entering connector's animation, which holds it out of sight or fades it in with a row. */
const connectorFades = new WeakMap<HTMLElement, Animation>()

/**
 * Holds a connector out of sight, as `holdLine` does, from the opacity it shows now, so one whose fade had begun fades
 * out rather than vanish.
 */
function holdConnector(el: HTMLElement, isUntilLanded: boolean) {
  const prior = connectorFades.get(el)
  const shown = prior ? Number(getComputedStyle(el, '::before').opacity) : 0
  prior?.cancel()
  connectorFades.set(el, holdLine(el, '::before', isUntilLanded, shown))
}

/**
 * Fades in each connector that enters with its rows, on the fade of the first row after it that fades in: the first
 * row it joins. So a line waits with that row for the row's space to open, and never shows before what it joins. A
 * connector is held out of sight while the row after it is. One whose row glides waits for the glides to end, since the
 * row's copy does not draw it. A later draw that holds a row a connector already fades in with holds the connector too.
 * A connector that starts to leave stops its fade in, and the leaving class fades it out.
 */
export function showConnectors() {
  const rows = [...root.querySelectorAll<HTMLElement>('[data-motion]')]
  for (const [n, el] of rows.entries()) {
    if (!el.matches(ENTERING) || isHeldLine(el)) continue
    const isFadeSet = connectorFades.has(el)
    const next = rows[n + 1]
    const isNextGliding = next !== undefined && isGlidingRow(next)
    const isNextHeld = next !== undefined && isHeldRow(next)
    if (isNextGliding || isNextHeld) {
      holdConnector(el, isNextGliding)
      continue
    }
    if (isFadeSet) continue
    connectorFades.set(el, fadePseudoWith(el, '::before', rows.slice(n + 1).find(isFadingIn)))
  }
  for (const el of root.querySelectorAll<HTMLElement>('.connector-leaving')) {
    connectorFades.get(el)?.cancel()
    connectorFades.delete(el)
  }
}

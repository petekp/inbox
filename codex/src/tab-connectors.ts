import { fadePseudoWith, isFadingIn } from './tab-glide'
import { holdLine, isGlidingRow, isHeldLine, isHeldRow } from './tab-line-holds'
import { root } from './tab-state'

/** The pseudo-element each entering class fades: a connector's column, or a work row's arm. */
const ENTERING: [cls: string, pseudo: '::before' | '::after'][] = [
  ['connector-entering', '::before'],
  ['arm-entering', '::after'],
]

const ENTERING_SELECTOR = ENTERING.map(([cls]) => `.${cls}`).join(', ')

const LEAVING = '.connector-leaving, .arm-leaving'

/** Each entering connector's animations, and whether they hold it out of sight or fade it in with a row. */
const connectorFades = new WeakMap<HTMLElement, { anims: Animation[]; isHeld: boolean }>()

/**
 * Holds a connector out of sight, as `holdLine` does, from the opacity it shows now, so one whose fade had begun fades
 * out rather than vanish.
 */
function holdConnector(el: HTMLElement, pseudos: ('::before' | '::after')[], isUntilLanded = false) {
  const prior = connectorFades.get(el)
  const from = (pseudo: string) => Number(getComputedStyle(el, pseudo).opacity)
  const shown = pseudos.map(from)
  for (const a of prior?.anims ?? []) a.cancel()
  connectorFades.set(el, {
    anims: pseudos.map((pseudo, i) => holdLine(el, pseudo, isUntilLanded, prior ? (shown[i] ?? 0) : 0)),
    isHeld: true,
  })
}

/**
 * Fades in each connector that enters with its rows, on the fade of the first row after it that fades in: the first
 * row it joins. So a line waits with that row for the row's space to open, and never shows before what it joins. A
 * connector is held out of sight while a row it joins is: a path line while any row after it is, and so are the arms
 * that hang from it, and any other connector while the row after it or its milestone is. One whose row glides waits
 * for the glides to end, since the row's copy does not draw it. A later draw that holds a row a connector already fades
 * in with holds the connector too. A connector that starts to leave stops its fade in, and the leaving class fades it
 * out.
 */
export function showConnectors() {
  const inOrder = [...root.querySelectorAll<HTMLElement>(`[data-motion], ${ENTERING_SELECTOR}`)]
  for (const [n, el] of inOrder.entries()) {
    if (!el.matches(ENTERING_SELECTOR) || connectorFades.get(el)?.isHeld) continue
    const isFadeSet = connectorFades.has(el)
    const isPathLine = el.matches('.milestone-group.connector-entering')
    const joinsHeldRow = inOrder.slice(n + 1).find(r => r.dataset.motion !== undefined && isHeldRow(r)) !== undefined
    if (isPathLine && joinsHeldRow) {
      holdConnector(el, ['::before'])
      continue
    }
    const pseudos = ENTERING.filter(([cls]) => el.classList.contains(cls)).map(([, pseudo]) => pseudo)
    const group = el.closest<HTMLElement>('.milestone-group')
    const next = inOrder.slice(n + 1).find(r => r.dataset.motion !== undefined)
    if (!isPathLine && next !== undefined && isGlidingRow(next)) {
      holdConnector(el, pseudos, true)
      continue
    }
    const milestone = group?.querySelector<HTMLElement>(':scope > [data-motion]') ?? null
    const joinsHeld = [next, milestone].some(r => r !== undefined && r !== null && !r.contains(el) && isHeldRow(r))
    const isArmOffHeldPath = el.matches('.arm-entering') && group !== null && isHeldLine(group)
    if (!isPathLine && (joinsHeld || isArmOffHeldPath)) {
      holdConnector(el, pseudos)
      continue
    }
    if (isFadeSet) continue
    const row = inOrder.slice(n + 1).find(r => r.dataset.motion !== undefined && isFadingIn(r))
    connectorFades.set(el, { anims: pseudos.map(pseudo => fadePseudoWith(el, pseudo, row)), isHeld: false })
  }
  for (const el of root.querySelectorAll<HTMLElement>(LEAVING)) {
    for (const a of connectorFades.get(el)?.anims ?? []) a.cancel()
    connectorFades.delete(el)
  }
}

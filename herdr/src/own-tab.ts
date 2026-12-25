import {
  BESIDE_PANES_KEY,
  besidePanesOf,
  keepBesidePanes,
  placementOf,
  splitPaneOf,
  tabOf,
  type Labelled,
  type Pane,
  type SharedFacts,
} from './follow'

type HerdrFacts = SharedFacts & {
  props(): unknown
  focused(): { tab: string } | null
}

/** Which tab of Herdr's a copy of the look is in. */
export class OwnTab {
  private tab: string | null = null
  /** The tab on screen as Herdr last drew this copy. */
  private drawnIn: string | null = null

  constructor(private readonly herdr: HerdrFacts) {}

  /** Runs in each draw of the copy. */
  drew(): void {
    this.drawnIn = this.herdr.focused()?.tab ?? this.drawnIn
  }

  /** Changes once Herdr draws the copy in another tab, so its page is worked out again. */
  get drawn(): string | null {
    return this.drawnIn
  }

  /** The tab with what Herdr lists now, and what it was found from. It changes nothing. */
  at(panes: readonly Pane[], terminals: readonly Labelled[]) {
    const { herdr } = this
    const placement = placementOf(herdr.props())
    const stored = herdr.shared?.(BESIDE_PANES_KEY)
    const { listed } = besidePanesOf(stored, panes)
    const tab = tabOf(placement, panes, terminals, listed, herdr.focused()?.tab, this.tab, this.drawnIn)
    const splitPane = splitPaneOf(placement.beside, panes, terminals)
    const isSplitElsewhere = splitPane !== undefined && panes.every(p => p.pane !== splitPane || p.tab !== tab)
    const isBeside = placement.beside !== undefined && !isSplitElsewhere
    const besidePane = isBeside ? splitPane : undefined
    const ownPane = placement.pane ?? besidePane
    const beside = besidePanesOf(stored, panes, besidePane)

    return { tab, placement, ownPane, isBeside, beside }
  }

  /** Takes the tab the copy is in now, and lists its pane for the looks that have no props. */
  take(panes: readonly Pane[], terminals: readonly Labelled[], cx: Parameters<typeof keepBesidePanes>[2]) {
    const { beside, ...found } = this.at(panes, terminals)
    keepBesidePanes(this.herdr, beside, cx)
    this.tab = found.tab

    return found
  }
}

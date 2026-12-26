import { placementOf, splitPaneOf, tabOf, type Labelled, type Pane } from './follow'

type HerdrFacts = { props(): unknown; focused(): { tab: string } | null }

/** Which tab of Herdr's a copy of the look is in. */
export class OwnTab {
  /** The tab on screen as Herdr last drew this copy. */
  private drawnIn: string | null = null

  constructor(private readonly herdr: HerdrFacts) {}

  /** Runs in each draw of the copy. */
  drew(): void {
    this.drawnIn = this.herdr.focused()?.tab ?? this.drawnIn
  }

  /** Whether Herdr draws the copy over the tab's panes. */
  get isOverlay(): boolean {
    return placementOf(this.herdr.props()).isOverlay
  }

  /** The tab, or null before Herdr drew a copy that can't tell its tab. */
  at(panes: readonly Pane[]): string | null {
    return tabOf(placementOf(this.herdr.props()), panes, this.herdr.focused()?.tab, this.drawnIn)
  }

  /** The tab with the copy's own pane, when its props lead to one there, and how Herdr placed the copy. */
  placeIn(panes: readonly Pane[], terminals: readonly Labelled[]) {
    const placement = placementOf(this.herdr.props())
    const tab = this.at(panes)
    const named = placement.pane ?? splitPaneOf(placement.beside, panes, terminals)
    const isNamedElsewhere = panes.some(p => p.pane === named && p.tab !== tab)

    const isBeside = placement.beside !== undefined && !isNamedElsewhere

    return { tab, placement, isBeside, ownPane: isNamedElsewhere ? undefined : named }
  }
}

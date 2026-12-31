import type { SessionView } from '../../core/view/session-view'
import type { StepsPage } from '../../core/view/steps-left'
import type { StepsTeam } from '../../core/view/steps-team'
import type { Session } from '../../types'
import { currentUntil } from './ages'
import type { CoordinatorRows } from './draw-coordinator'

/** The view a page shows, the read it was built from, and until when the clock changes no text drawn from that. */
type Viewed = { view: SessionView; readShown: { session: Session }; currentUntil: number }

/** Gives the step list for the sessions in `under`, whose team `teamOf` reads: the one kept, or the one `build` makes. */
export type KeepSteps = (
  under: CoordinatorRows,
  teamOf: () => StepsTeam,
  build: (team: StepsTeam) => StepsPage,
) => StepsPage

type Kept = { view: SessionView; until: number; under: CoordinatorRows; team: string; steps: StepsPage }

const keyOf = (team: StepsTeam): string =>
  JSON.stringify([{ ...team, names: [...team.names], ownLeads: [...team.ownLeads] }])

/**
 * The step list of a coordinator's Status, which each page draws, kept while the page shows the view it was built from,
 * the sessions the coordinator runs hold the same and the clock has changed none of its texts.
 */
export class KeptSteps {
  private kept: Kept | null = null

  /** The sessions the last list was built for, when a page of `view` at `now` needs a new one, or null. */
  dueUnder(view: SessionView, now: number): CoordinatorRows | null {
    const { kept } = this
    return kept !== null && (kept.view !== view || now >= kept.until) ? kept.under : null
  }

  keeperFor({ view, readShown, currentUntil: viewUntil }: Viewed, now: number): KeepSteps {
    return (under, teamOf, build) => {
      const kept = this.kept?.view === view && now < this.kept.until ? this.kept : null
      if (kept?.under === under) return kept.steps
      const team = teamOf()
      const key = keyOf(team)
      const isTeamSame = kept?.team === key
      const steps = isTeamSame ? kept.steps : build(team)
      const untilNow = () => (now < viewUntil ? viewUntil : currentUntil(readShown.session, view, now))
      const until = isTeamSame ? kept.until : untilNow()
      this.kept = { view, until, under, team: key, steps }

      return steps
    }
  }
}

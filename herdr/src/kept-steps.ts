import type { SessionView } from '../../core/view/session-view'
import type { StepsPage } from '../../core/view/steps-left'
import type { StepsTeam } from '../../core/view/steps-team'
import type { Session } from '../../types'
import { isStillCurrent } from './ages'

/** Gives the step list for `team`: the one kept, or the one `build` makes. */
export type KeepSteps = (team: StepsTeam, build: () => StepsPage) => StepsPage

const keyOf = (team: StepsTeam): string =>
  JSON.stringify([{ ...team, names: [...team.names], ownLeads: [...team.ownLeads] }])

/**
 * The step list of a coordinator's Status, which each page draws, kept while the page shows the view it was built from,
 * the sessions the coordinator runs hold the same and the clock has changed none of its texts.
 */
export class KeptSteps {
  private kept: { view: SessionView; team: string; builtAt: number; steps: StepsPage } | null = null

  keeperFor(view: SessionView, session: Session, now: number): KeepSteps {
    return (team, build) => {
      const key = keyOf(team)
      const { kept } = this
      const isKeptFor = kept !== null && kept.view === view && kept.team === key
      if (isKeptFor && isStillCurrent(session, view, kept.builtAt, now)) return kept.steps
      const steps = build()
      this.kept = { view, team: key, builtAt: now, steps }

      return steps
    }
  }
}

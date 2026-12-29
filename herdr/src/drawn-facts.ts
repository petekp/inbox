import { PUT_AWAY_KEY, type SharedValues } from './put-away'

const FACTS = ['props', 'focused', 'panes', 'terminals', 'spaces', 'settings', 'theme'] as const

type DrawnHerdr = Record<(typeof FACTS)[number], () => unknown> &
  SharedValues & { agents(): readonly { address: string; since: number | null }[] }

/** What Herdr tells the pane only by drawing it, which a page is worked out from. */
export function drawnFacts(herdr: DrawnHerdr, isFocused: boolean): string {
  const { width } = window.viewport_size()
  const agentTimes = herdr.agents().map(({ address, since }) => [address, since])
  const putAwayRows = herdr.shared?.(PUT_AWAY_KEY)

  return JSON.stringify([...FACTS.map(fact => herdr[fact]()), agentTimes, putAwayRows, width, isFocused])
}

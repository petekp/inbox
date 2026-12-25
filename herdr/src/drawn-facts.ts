const FACTS = ['props', 'focused', 'panes', 'terminals', 'spaces', 'settings', 'theme'] as const

/** What Herdr tells the pane only by drawing it, which a page is worked out from. */
export function drawnFacts(herdr: Record<(typeof FACTS)[number], () => unknown>, isFocused: boolean): string {
  const { width } = window.viewport_size()

  return JSON.stringify([...FACTS.map(fact => herdr[fact]()), width, isFocused])
}

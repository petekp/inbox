/**
 * The groups a tab shows, in order: each one that draws a row. `drawnIn` counts the rows a look draws in a group, those
 * closed in place or leaving included, so a group goes with its last row.
 */
export const shownGroups = <G>(groups: readonly G[], drawnIn: (group: G) => number): G[] =>
  groups.filter(g => drawnIn(g) > 0)

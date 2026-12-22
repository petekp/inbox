/** A terminal as Herdr's own types give it, which leave its fields open. */
type ListedTerminal = Record<string, any>
type ListedSpace = { tabs: readonly { id: string; name?: string; named?: boolean }[] }

/** What the look reads of each terminal Herdr lists. `tabName` is the name the person gave its tab, or null. */
export function terminalRecordsOf(listed: readonly ListedTerminal[], inSpaces: readonly ListedSpace[]) {
  const tabById = new Map<string, { name?: string; named?: boolean }>()
  for (const space of inSpaces) {
    for (const tab of space.tabs) tabById.set(tab.id, tab)
  }

  return listed.map(({ address, parent, title, name, labels, program, foreground, state, report }) => {
    const tabId = labels?.['herdr.tab']
    const tab = tabId ? tabById.get(tabId) : undefined
    return {
      address,
      parent: typeof parent === 'string' ? parent : null,
      tabName: tab ? (tab.named ? (tab.name ?? null) : null) : undefined,
      title: typeof title === 'string' ? title : null,
      name: typeof name === 'string' ? name : null,
      labels,
      program,
      foreground,
      state,
      report,
    }
  })
}

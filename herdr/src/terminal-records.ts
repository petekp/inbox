import type { spaces, terminals } from 'herdr'

/** What the look reads of each terminal Herdr lists. `tabName` is the name the person gave its tab, or null. */
export function terminalRecordsOf(listed: ReturnType<typeof terminals>, inSpaces: ReturnType<typeof spaces>) {
  const tabById = new Map<string, { name?: string; named?: boolean }>()
  for (const space of inSpaces) {
    for (const tab of space.tabs as readonly { id: string; name?: string; named?: boolean }[]) tabById.set(tab.id, tab)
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

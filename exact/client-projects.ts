import type { Result } from './app.contract.d.ts'
import { record } from './client-view'
import { VIEW_ENTRY_LIMIT } from './view-limits'

type Line = Result<'loadInbox'>['projects'][number]
type KnownProjects = { session: string; lines: ReadonlyMap<string, Line> }

/** The projects of the page read last, by version, so the helper sends again only those that changed. */
let known: KnownProjects = { session: '', lines: new Map() }

export const knownProjects = (session: string): KnownProjects =>
  known.session === session ? known : { session, lines: new Map() }

export const knownVersions = ({ lines }: KnownProjects): string[] => [...lines.keys()].slice(0, VIEW_ENTRY_LIMIT)

/** The view `value` with each project whole, from the lines `held` when it was asked for. */
export function withKnownProjects(value: unknown, held: KnownProjects): unknown {
  if (!record(value) || !Array.isArray(value.projects)) return value
  const lines = new Map<string, Line>()
  for (const sent of value.projects) {
    const line = typeof sent === 'string' ? held.lines.get(sent) : sent?.line
    if (!line) throw Object.assign(new Error('The local Inbox helper returned an invalid view.'), { status: 400 })
    lines.set(typeof sent === 'string' ? sent : sent.version, line)
  }
  known = { session: held.session, lines }

  return { ...value, projects: [...lines.values()] }
}

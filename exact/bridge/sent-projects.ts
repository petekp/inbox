import { createHash } from 'node:crypto'
import type { Result } from '../app.contract'

type Line = Result<'loadInbox'>['projects'][number]

/** A project as it goes to a client: whole with its version, or only the version when the client has it already. */
type SentProject = string | { version: string; line: Line }

const versionOf = (line: Line): string => createHash('sha256').update(JSON.stringify(line)).digest('hex').slice(0, 16)

/** The projects of a page for a client that holds the lines of versions `known`. */
export function sentProjects(projects: readonly Line[], known: readonly string[]): SentProject[] {
  const held = new Set(known)
  return projects.map(line => {
    const version = versionOf(line)
    return held.has(version) ? version : { version, line }
  })
}

import { isGenericName, sessionDisplayName, type SessionSummary } from '../domain/session-tree'

/** What the web and iPhone list a session as when nothing names it. */
export const UNNAMED_SESSION = 'Agent session'

/** What an open row calls the session it came from: its name, or the title of its Status when the name says nothing. */
export function sessionShortName(name: string, head: SessionSummary['head']): string {
  const shown = sessionDisplayName(name)
  const isUnnamed = shown === UNNAMED_SESSION || isGenericName(shown)

  return isUnnamed ? sessionDisplayName(head?.title, shown) : shown
}

/** A home folder on macOS, Linux or Windows, whose name is its owner's. */
const HOME_FOLDER = /^(([a-z]:)?[/\\](users|home)[/\\][^/\\]+|\/root)[/\\]*$/i

/** What a session goes by when nothing names it: its folder, or its agent when it runs in the home folder or none. */
export function untitledSessionName(folder: string | null | undefined, agent: string): string {
  if (!folder || HOME_FOLDER.test(folder)) return agent
  return folder.split(/[/\\]/).findLast(part => part !== '') ?? agent
}

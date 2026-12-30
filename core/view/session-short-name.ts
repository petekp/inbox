import { isGenericName, sessionDisplayName, type SessionSummary } from '../domain/session-tree'

/** What the web and iPhone list a session as when nothing names it. */
export const UNNAMED_SESSION = 'Agent session'

/** What an open row calls the session it came from: its name, or the title of its Status when the name says nothing. */
export function sessionShortName(name: string, head: SessionSummary['head']): string {
  const shown = sessionDisplayName(name)
  const isUnnamed = shown === UNNAMED_SESSION || isGenericName(shown)

  return isUnnamed ? sessionDisplayName(head?.title, shown) : shown
}

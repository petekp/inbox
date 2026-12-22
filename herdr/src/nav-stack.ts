import {
  hasLiveNonDelegateChild,
  liveAncestorsOf,
  type SessionKey,
  type SessionTree,
} from '../../core/domain/session-tree'

/** Where the person is among the pane's pages. `pathOf` works the pages out from it and the live sessions. */
export type Stack = {
  /** `home` is the followed terminal's page with the pages above it. `all` is All, after the person went there. */
  base: 'home' | 'all'
  /** The sessions opened by a press, bottom to top. */
  opened: readonly SessionKey[]
  /** Whether Help covers the page. */
  isHelpShown: boolean
  /** The session the person came back from, which All or Group highlights until their next move. */
  leftKey: SessionKey | null
}

/** One page of the stack. `none` is a terminal with no session while no session is live anywhere. */
export type Page = { is: 'all' } | { is: 'session'; key: SessionKey } | { is: 'none' }

export const HOME: Stack = { base: 'home', opened: [], isHelpShown: false, leftKey: null }

/** The sessions as the look holds them, with the followed terminal's. */
export type LiveSessions = {
  tree: SessionTree
  followedKey: SessionKey | null
  /** Whether nothing can be shown of a session, since its file can't be read. */
  isUnreadable: (key: SessionKey) => boolean
}

const isShowable = (key: SessionKey, { tree, isUnreadable }: LiveSessions): boolean => {
  const node = tree.byKey.get(key)
  return node !== undefined && node.summary.state !== 'ended' && !isUnreadable(key)
}

/** The followed terminal's session under the sessions that run it. */
function homeKeys({ tree, followedKey }: LiveSessions): SessionKey[] {
  if (followedKey === null) return []
  return [...liveAncestorsOf(tree, followedKey).map(node => node.summary.sessionKey), followedKey]
}

/**
 * The sessions of the stack, bottom to top. One under the top is left out while it ended or can't be read. The top one
 * stays, so its page can say what happened.
 */
function sessionsOf(stack: Stack, live: LiveSessions): SessionKey[] {
  const keys = [...(stack.base === 'home' ? homeKeys(live) : []), ...stack.opened]
  return keys.filter((key, at) => at === keys.length - 1 || (keys.lastIndexOf(key) === at && isShowable(key, live)))
}

/** The pages of the stack, bottom to top. All is left out when it would show no session but the top one. */
export function pathOf(stack: Stack, live: LiveSessions): Page[] {
  const keys = sessionsOf(stack, live)
  const top = keys.at(-1)
  const hasOthers = [...live.tree.byKey].some(([key, node]) => key !== top && node.summary.state !== 'ended')
  const pages: Page[] = [
    ...(hasOthers ? [{ is: 'all' as const }] : []),
    ...keys.map(key => ({ is: 'session' as const, key })),
  ]

  return pages.length > 0 ? pages : [{ is: 'none' }]
}

/** `next`, or `HOME` when it shows the same pages, so a new session in the followed terminal takes the old one's place. */
function settled(next: Stack, live: LiveSessions): Stack {
  const isHome = JSON.stringify(pathOf(next, live)) === JSON.stringify(pathOf(HOME, live))
  return isHome ? { ...HOME, leftKey: next.leftKey } : next
}

export function openSession(stack: Stack, key: SessionKey, live: LiveSessions): Stack {
  if (sessionsOf(stack, live).at(-1) === key) return { ...stack, isHelpShown: false }
  return settled({ ...stack, opened: [...stack.opened, key], isHelpShown: false, leftKey: null }, live)
}

/** Closes Help, else leaves the top page for the one above it. */
export function goBack(stack: Stack, live: LiveSessions): Stack {
  if (stack.isHelpShown) return { ...stack, isHelpShown: false }
  const keys = sessionsOf(stack, live)
  const leftKey = keys.at(-1)
  if (leftKey === undefined || pathOf(stack, live).length < 2) return stack
  const rest = keys.slice(0, -1)
  const homeAt = stack.base === 'home' && live.followedKey !== null ? rest.indexOf(live.followedKey) : -1
  if (homeAt >= 0) return { base: 'home', opened: rest.slice(homeAt + 1), isHelpShown: false, leftKey }

  return settled({ base: 'all', opened: rest, isHelpShown: false, leftKey }, live)
}

/** `stack` once the person moved on the page they came back to, which then highlights no session. */
export const moved = (stack: Stack): Stack => (stack.leftKey === null ? stack : { ...stack, leftKey: null })

export const toggleHelp = (stack: Stack): Stack => ({ ...stack, isHelpShown: !stack.isHelpShown })

/** The person focused another terminal. All stays when they went to it, and any other page gives way to the terminal's. */
export function followTerminal(stack: Stack, live: LiveSessions): Stack {
  const isAllChosen = stack.base === 'all' && sessionsOf(stack, live).length === 0
  return isAllChosen ? stack : HOME
}

/** Whether a session runs a live one other than a delegate, so its page has a Group tab. A delegate's asks show on its own Asks. */
export function isSupervisor(tree: SessionTree, key: SessionKey): boolean {
  const node = tree.byKey.get(key)
  return node !== undefined && hasLiveNonDelegateChild(node)
}

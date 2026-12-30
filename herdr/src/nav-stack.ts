import { liveAncestorsOf, type SessionKey, type SessionTree } from '../../core/domain/session-tree'

/** The session page a press opened. */
type OpenedSession = {
  key: SessionKey
  /** The sessions above it as it opened, root first, which stay above it once it ended. */
  above: readonly SessionKey[]
}

/** Where the person is among the pane's pages. `pathOf` works the pages out from it and the live sessions. */
export type Stack = {
  /** `home` is the followed terminal's page. `all` is All, after the person went there. Else it is an opened session. */
  at: 'home' | 'all' | OpenedSession
  /** Whether Help covers the page. */
  isHelpShown: boolean
  /** The session the person came back from, which its line highlights until their next move. */
  leftKey: SessionKey | null
}

/** One page of the stack. `none` is a terminal with no session while no session is live anywhere. */
export type Page = { is: 'all' } | { is: 'session'; key: SessionKey } | { is: 'none' }

/** A page above the one that shows, as the bar names it. */
export type Level = { page: Page; label: string }

/** The bar at the top of every page. */
export type Bar = {
  title: string
  /** The pages above it, All first. */
  above: Level[]
  /** On All, the session on the terminal the look follows, or null when it has none with an inbox. */
  here: { key: SessionKey; label: string } | null
}

export const HOME: Stack = { at: 'home', isHelpShown: false, leftKey: null }

/** The sessions as the look holds them, with the followed terminal's. */
export type LiveSessions = {
  tree: SessionTree
  followedKey: SessionKey | null
  /** Whether nothing can be shown of a session, since its file can't be read. */
  isUnreadable: (key: SessionKey) => boolean
}

const isLive = (key: SessionKey, tree: SessionTree): boolean => {
  const state = tree.byKey.get(key)?.summary.state
  return state !== undefined && state !== 'ended'
}

/** Whether session `key` is live and its page has something to show. */
export const isShowable = (key: SessionKey, { tree, isUnreadable }: LiveSessions): boolean =>
  isLive(key, tree) && !isUnreadable(key)

const ancestorsOf = (key: SessionKey, tree: SessionTree): SessionKey[] =>
  liveAncestorsOf(tree, key).map(node => node.summary.sessionKey)

function topKeyOf({ at }: Stack, { followedKey }: LiveSessions): SessionKey | null {
  if (at === 'home') return followedKey
  return at === 'all' ? null : at.key
}

/**
 * The sessions of the stack, root first: the one on top under the sessions that run it. One above the top is left out
 * while it ended or can't be read. The top one stays, so its page can say what happened.
 */
function sessionsOf(stack: Stack, live: LiveSessions): SessionKey[] {
  const { at } = stack
  const top = topKeyOf(stack, live)
  if (top === null) return []
  const isEndedAfterOpen = typeof at === 'object' && !isLive(top, live.tree)
  const above = isEndedAfterOpen ? at.above : ancestorsOf(top, live.tree)

  return [...above.filter(key => isShowable(key, live)), top]
}

/** The pages of the stack, All first. All is left out when it would show no session but the top one. */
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

/** The followed terminal's own page is `HOME`, so a new session in that terminal takes the old one's place. */
export function openSession(stack: Stack, key: SessionKey, live: LiveSessions): Stack {
  if (topKeyOf(stack, live) === key) return { ...stack, isHelpShown: false }
  return key === live.followedKey ? HOME : { ...HOME, at: { key, above: ancestorsOf(key, live.tree) } }
}

/** Goes up to `page`, one of the pages above the top one, or closes Help over the top one. */
export function goUpTo(stack: Stack, page: Page, live: LiveSessions): Stack {
  const leftKey = topKeyOf(stack, live)
  const isUnderHelp = stack.isHelpShown && JSON.stringify(page) === JSON.stringify(pathOf(stack, live).at(-1))
  if (isUnderHelp) return { ...stack, isHelpShown: false }
  if (page.is === 'session') return { ...openSession(HOME, page.key, live), leftKey }

  return { ...HOME, at: live.followedKey === null ? 'home' : 'all', leftKey }
}

/** Closes Help, else leaves the top page for the one above it. */
export function goBack(stack: Stack, live: LiveSessions): Stack {
  const above = pathOf(stack, live).at(stack.isHelpShown ? -1 : -2)
  return above === undefined ? stack : goUpTo(stack, above, live)
}

/** `stack` once the person moved on the page they came back to, which then highlights no session. */
export const moved = (stack: Stack): Stack => (stack.leftKey === null ? stack : { ...stack, leftKey: null })

export const toggleHelp = (stack: Stack): Stack => ({ ...stack, isHelpShown: !stack.isHelpShown })

/** The person focused another terminal. All stays when they went to it, and any other page gives way to the terminal's. */
export const followTerminal = (stack: Stack): Stack => (stack.at === 'all' ? stack : HOME)

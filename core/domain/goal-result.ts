// What the session's work made, for the person to open once its goal is met.

import type { GoalResult, Help, SessionStatus } from '../../types'
import type { Effect } from '../view/press-reducer'
import type { Run } from './gh'
import { baseName, isShownInFinder } from './open-targets'
import { canOpenPreviews } from './option-previews'
import { isLoopbackLink, linkCopy } from './other-machine'
import type { OtherMachine } from './other-machine'
import { isPicture } from './point-pictures'
import type { PathCalls } from './record-input'
import { linkName, linkTarget } from './step-forms'

/** The id of the presses on what a met goal made. */
export const GOAL_RESULT_ID = 'goal-result'

/** The most characters an address or path may have. */
const OPEN_MAX_CHARS = 2000

const isPath = (text: string) => text.startsWith('/') || text.startsWith('~/')

const openOf = (help: Help | null | 'refused'): string | null => {
  if (help === null || help === 'refused') return null

  return help.kind === 'open' ? help.path : help.kind === 'link' ? help.url : null
}

const isOneShortLine = (text: string) => text !== '' && text.length <= OPEN_MAX_CHARS && !/[\r\n]/.test(text)

/** The link or path that `given` opens, or null when it names neither in full, such as "?scene=paint". */
export function resultTarget(given: string): string | null {
  const text = given.trim()
  if (!isOneShortLine(text)) return null
  const target = isPath(text) ? text : openOf(linkTarget(text))

  return target !== null && isOneShortLine(target) ? target : null
}

/** The path that the `open` of a `set_milestones` call names, or null for a link or anything else. */
function resultPath(raw: Readonly<Record<string, unknown>>): string | null {
  const target = typeof raw.open === 'string' ? resultTarget(raw.open) : null

  return target !== null && isPath(target) ? target : null
}

/** The path a `set_milestones` call opens, when something is there on this computer, and whether Finder shows it. */
export async function foundResultPath(
  raw: Readonly<Record<string, unknown>>,
  { exists, home, run }: PathCalls & { run: Run },
): Promise<FoundPaths> {
  const path = resultPath(raw)
  if (path === null) return NO_PATHS
  const root = path.startsWith('~/') ? await home().catch(() => null) : ''
  const full = typeof root === 'string' ? root + path.replace(/^~/, '') : null
  if (full === null || !(await exists(full).catch(() => false))) return NO_PATHS
  const paths = new Set([path])

  return { paths, inFinder: (await isShownInFinder(run, full)) ? paths : NO_PATHS.inFinder }
}

/** The paths a call names that are there on this computer, and those of them that an open only shows in Finder. */
export type FoundPaths = { paths: ReadonlySet<string>; inFinder: ReadonlySet<string> }

export const NO_PATHS: FoundPaths = { paths: new Set(), inFinder: new Set() }

/** The picture file a `set_milestones` call names, for its host to copy. */
export function resultPicturePaths(raw: Readonly<Record<string, unknown>>): string[] {
  const path = typeof raw.picture === 'string' ? raw.picture.trim() : ''

  return isPicture(path) ? [path] : []
}

/** Whether two targets open the same thing, as a page does when its server on this computer starts on another port. */
export function opensSamePage(a: string, b: string): boolean {
  const page = (target: string) => (isLoopbackLink(target) ? target.replace(/^https?:\/\/[^/?#]+/i, '') : target)

  return page(a) === page(b)
}

/** `o` with `result` on its goal, or waiting for the next goal while it has none. Null takes it away. */
export function withResultGiven(o: SessionStatus, result: GoalResult | null): SessionStatus {
  if (o.goal === null) return { ...withoutWaitingResult(o), ...(result ? { resultWaiting: result } : {}) }
  const { result: _, ...goal } = o.goal

  return { ...o, goal: { ...goal, ...(result ? { result } : {}) } }
}

/** What the agent gave for the goal `o` runs or for the next one, or null. */
export const givenResult = (o: SessionStatus): GoalResult | null => o.goal?.result ?? o.resultWaiting ?? null

export function withoutWaitingResult(o: SessionStatus): SessionStatus {
  const { resultWaiting: _, ...rest } = o

  return rest
}

/**
 * The result that the goal a Status call sets takes from the goal before it. Work often ends before the call names its
 * goal, so one first given since the last call after a reply read the Status belongs to the new goal, unless the goal
 * before it was met after it came. A goal reworded keeps its own.
 */
export function resultForNextGoal(o: SessionStatus, isRevision: boolean): GoalResult | undefined {
  const given = o.goal?.result
  const givenAt = given?.firstGivenAt ?? given?.at ?? -Infinity
  const isUnread = givenAt > (o.lastReplyCallReadAt ?? -Infinity)
  const isOfMetGoal = givenAt <= (o.goal?.metAt ?? -Infinity)

  return o.resultWaiting ?? (isRevision || (isUnread && !isOfMetGoal) ? given : undefined)
}

/**
 * `o` once a Status call that read it at `readAt`, after a reply, applied. A result it read and set no goal for waits
 * no longer.
 */
export function withReplyCallRead(o: SessionStatus, readAt: number): SessionStatus {
  const isReadWaiting = o.resultWaiting !== undefined && o.resultWaiting.at <= readAt

  return { ...(isReadWaiting ? withoutWaitingResult(o) : o), lastReplyCallReadAt: readAt }
}

/** The result on the page: the met goal's own. */
export const shownResult = (o: SessionStatus | null): GoalResult | null =>
  o?.goal && o.goal.metAt !== null ? (o.goal.result ?? null) : null

/** Every result the Status holds, also those of goals that Undo can bring back. */
export const keptResults = (o: SessionStatus | null): GoalResult[] =>
  [
    o?.goal?.result,
    o?.resultWaiting,
    o?.goalRemoved?.goal.result,
    o?.goalStarted?.goal?.result,
    o?.goalStarted?.goalRemoved?.goal.result,
  ].filter(r => r !== undefined)

/** A saved result, or null when it is missing or wrongly shaped. */
export function savedResult(saved: unknown): GoalResult | null {
  const r = saved as Partial<Record<keyof GoalResult, unknown>> | null | undefined
  const open = typeof r?.open === 'string' ? resultTarget(r.open) : null
  if (open === null || typeof r?.at !== 'number') return null
  const p = r.picture as Partial<Record<'path' | 'width' | 'height', unknown>> | null | undefined
  const picture =
    typeof p?.path === 'string' && typeof p.width === 'number' && typeof p.height === 'number'
      ? { path: p.path, width: p.width, height: p.height }
      : null

  return {
    open,
    picture,
    at: r.at,
    ...(typeof r.firstGivenAt === 'number' ? { firstGivenAt: r.firstGivenAt } : {}),
    ...(r.isShownInFinder === true ? { isShownInFinder: true } : {}),
  }
}

/** What a press on a result opens: the thing itself, or its picture where a look cannot reach the thing. */
export type ResultOpening = { is: 'thing' | 'picture'; effect: Extract<Effect, { kind: 'open' }> }

/**
 * What `result` opens in a look on `there`, the computer the session runs on, or null for a look on that computer.
 * Null when the look can reach neither the thing nor a picture of it.
 */
export function resultOpening({ open, picture }: GoalResult, there: OtherMachine | null): ResultOpening | null {
  const isReached = isPath(open) ? canOpenPreviews(there) : there === null || linkCopy(open, '') === null
  const name = isPath(open) ? baseName(open) : linkName(open)
  const needsServer = /^https?:/i.test(open) && isLoopbackLink(open)
  if (isReached)
    return { is: 'thing', effect: { kind: 'open', target: open, name, ...(needsServer ? { needsServer } : {}) } }

  return picture && { is: 'picture', effect: { kind: 'open', target: picture.path, name: 'picture' } }
}

/** What a look gives as the error of an open when no server answers at the page. Its host then has the agent start it. */
export const NOTHING_ANSWERS = 'nothing answers there'

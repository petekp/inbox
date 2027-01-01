import type { GoalResult, ResultPicture, SessionStatus } from '../../types'
import { givenResult, opensSamePage, resultPicturePaths, resultTarget, withResultGiven } from '../domain/goal-result'
import { isLoopbackLink } from '../domain/other-machine'
import type { ToolFiles } from '../domain/tool-files'

type Input = Readonly<Record<string, unknown>>

/** What a `set_milestones` call says the work made: the result to keep, or null for none, and why its picture was left out. */
type GivenResult = { result: GoalResult | null; noPicture: string | null }

/** Whether the call says what the work made. An empty string takes it away, and a field left out keeps it. */
export const namesResult = (input: Input): boolean =>
  typeof input.open === 'string' || typeof input.picture === 'string'

const isPath = (target: string) => /^[~/]/.test(target)

/** What `open` opens, or a sentence that says what to fix. */
function targetOf(open: string, files: ToolFiles): { target: string; isShownInFinder: boolean } | string {
  const target = resultTarget(open)
  if (target === null && /^http:\/\/./i.test(open) && !isLoopbackLink(open))
    return `"${open}" is not secure, and Inbox opens http only on this computer or your network. Give open as the page's https address.`
  if (target === null)
    return `"${open}" is no full address. Give open as the whole link, such as http://localhost:5173/?scene=paint, or as an absolute path.`
  if (isPath(target) && !files.paths.has(target))
    return `nothing is at ${target}. Give open as what the user can open now.`

  return { target, isShownInFinder: files.inFinder.has(target) }
}

function pictureOf(input: Input, files: ToolFiles): { picture: ResultPicture | null; problem: string | null } {
  const [path] = resultPicturePaths(input)
  if (path === undefined) return { picture: null, problem: 'it is no absolute path to a PNG, JPEG, WebP, GIF or SVG' }
  const copy = files.pictures.get(path) ?? { problem: 'it could not be copied' }
  if ('problem' in copy) return { picture: null, problem: copy.problem }

  return copy.size === null
    ? { picture: null, problem: 'its size could not be read' }
    : { picture: { path: copy.path, ...copy.size }, problem: null }
}

/**
 * What a call that `namesResult` leaves the goal with, or a sentence that says what to fix. A new address keeps the
 * picture only while it opens the same page, as when a server starts again on another port. That page is then still the
 * work the agent gave first. The same address given again, or a new picture, is new work.
 */
export function readResult(input: Input, o: SessionStatus, files: ToolFiles, now: number): GivenResult | string {
  const before = givenResult(o)
  const open = typeof input.open === 'string' ? input.open.trim() : null
  if (open === '') return { result: null, noPicture: null }
  const read = open === null ? null : targetOf(open, files)
  if (typeof read === 'string') return read
  const target = read?.target ?? before?.open
  if (target === undefined) return 'give open as well, with what the picture shows.'
  const same = before && opensSamePage(before.open, target) ? before : null
  const given = typeof input.picture === 'string' ? input.picture.trim() : null
  const { picture, problem } =
    given === null
      ? { picture: same?.picture ?? null, problem: null }
      : given === ''
        ? { picture: null, problem: null }
        : pictureOf(input, files)

  const isSameAddress = before !== null && target === before.open
  const isNewWork = read !== null && (isSameAddress || (given !== null && picture !== null))
  const firstGivenAt = same && !isNewWork ? (same.firstGivenAt ?? same.at) : undefined
  const isShownInFinder = read ? read.isShownInFinder : same?.isShownInFinder === true

  return {
    result: {
      open: target,
      picture,
      at: now,
      ...(firstGivenAt === undefined ? {} : { firstGivenAt }),
      ...(isShownInFinder ? { isShownInFinder } : {}),
    },
    noPicture: problem,
  }
}

/** What the answer tells the agent the user sees of the result `next` holds. */
function resultText(next: SessionStatus, { result, noPicture }: GivenResult): string {
  if (result === null) return 'The user has nothing to open under the goal now.'
  const picture = result.picture ? ', with the picture where the app can draw it' : ''
  const when =
    next.goal === null
      ? 'Once the next goal is met, the user sees'
      : next.goal.metAt === null
        ? 'Once the goal is met, the user sees'
        : 'Under the met goal, the user now sees'

  const does = result.isShownInFinder ? `shows ${result.open} in Finder` : `opens ${result.open}`

  return `${when} a button that ${does}${picture}.${noPicture === null ? '' : ` No picture: ${noPicture}.`}`
}

/** `o` with what the call says the work made, and the answer's line about it. */
export function withReadResult(o: SessionStatus, given: GivenResult): { next: SessionStatus; text: string } {
  const next = withResultGiven(o, given.result)

  return { next, text: resultText(next, given) }
}

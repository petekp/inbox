import type { Run } from '../../core/domain/gh'
import { openTarget } from '../../core/domain/open-targets'
import { isLoopbackLink } from '../../core/domain/other-machine'
import type { PathProbe } from '../../core/domain/open-targets'
import type { Effect } from '../../core/view/press-reducer'
import type { LocalResult } from '../../types'
import type { RanPart } from '../../core/remote/herdr-press-file'
import { isAbsolutePathOn } from '../../core/domain/local-paths'

/** An open or a copy, the effects the look can run itself. */
export type HereEffect = Extract<Effect, { kind: 'open' | 'copy' }>

/**
 * Whether the look opens a target itself: a link, a path from the root or home, or a relative path when the session
 * names its project folder. Without one, a relative path goes to the host. `appHome` is the session's app home on this
 * computer, which tells whether a Windows path is absolute here.
 */
const isOpenedHere = (target: string, projectFolder: string | null, appHome: string | null) =>
  /^https?:\/\//.test(target) || isAbsolutePathOn(appHome, target) || target.startsWith('~/') || projectFolder !== null

/**
 * Whether the look runs a press's effects itself: it has some, and each is a copy or an open it can do. For a session
 * on another machine it runs every open, so none opens on that machine's screen.
 */
export function isRunHere(
  effects: readonly Effect[],
  projectFolder: string | null,
  machine: string | null = null,
  appHome: string | null = null,
): effects is HereEffect[] {
  return (
    effects.length > 0 &&
    effects.every(
      e =>
        e.kind === 'copy' ||
        (e.kind === 'open' && (machine !== null || isOpenedHere(e.target, projectFolder, appHome))),
    )
  )
}

/**
 * Whether only the session's machine can open `target`: a path, or a loopback link. The shared plan copies these for a
 * session on another machine, so none reaches here from a step. Refusing one keeps a file of the same name here from
 * opening in its place.
 */
const isOnlyThere = (target: string) => !/^https?:\/\//i.test(target) || isLoopbackLink(target)

/**
 * What the look runs effects with: Herdr's programs, its file checks, the home folder, the folder relative paths open
 * against, the clipboard, and the machine the session's host runs on, null for this computer.
 */
export type HereIo = {
  machine: string | null
  run: Run
  probe: PathProbe
  home: string
  projectFolder: string | null
  copy: (text: string) => void
}

/**
 * Runs a press's opens and copies in order, and gives the finished result the row draws, from the `pending` result the
 * row read while they ran. Each part's `error` says why it could not run. The first failure stops the rest.
 */
export async function runHere(effects: readonly HereEffect[], pending: LocalResult, io: HereIo): Promise<LocalResult> {
  const parts = pending.parts.map(p => ({ ...p }))
  for (const [i, e] of effects.entries()) {
    if (e.kind === 'copy') {
      io.copy(e.text)
      continue
    }
    const isElsewhere = io.machine !== null && isOnlyThere(e.target)
    const error = isElsewhere
      ? `it is on ${io.machine}`
      : await openTarget(io.run, io.probe, e.target, io.projectFolder ?? '/', io.home)
    if (error === null) continue
    parts[i] = { ...parts[i]!, error }
    return { ...pending, state: 'failed', parts: parts.slice(0, i + 1) }
  }

  return { ...pending, state: 'done', parts }
}

/** The first reason a finished result gives, which the press file carries for the host, or null when all ran. */
export const firstError = (r: LocalResult): string | null => r.parts.find(p => p.error !== null)?.error ?? null

/** The opens and copies a result names, for the press file to tell the host what the look ran. */
export const ranParts = (r: LocalResult): RanPart[] =>
  r.parts.flatMap(({ kind, name, isCommand }) =>
    kind === 'open' || kind === 'copy' ? [{ kind, name, isCommand }] : [],
  )

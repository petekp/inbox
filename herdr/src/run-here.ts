import type { Run } from '../../core/domain/gh'
import { copyFileText } from '../../core/domain/file-text'
import { NOTHING_ANSWERS } from '../../core/domain/goal-result'
import { ANSWER_ARGV, isAnswered, openTarget } from '../../core/domain/open-targets'
import { isLoopbackLink } from '../../core/domain/other-machine'
import type { Effect } from '../../core/view/press-reducer'
import type { LocalPart, LocalResult } from '../../types'
import type { RanPart } from '../../core/remote/herdr-press-file'
import { isAbsolutePathOn } from '../../core/domain/local-paths'
import type { Fetched, Wanted } from './fetched-files'

/** An open or a copy, the effects the look can run itself. */
export type HereEffect = Extract<Effect, { kind: 'open' | 'copy' | 'copy-file' }>

/**
 * Whether the look opens or reads a target itself: a link, a path from the root or home, or a relative path when the session
 * names its project folder. Without one, a relative path goes to the host. `appHome` is the session's app home on this
 * computer, which tells whether a Windows path is absolute here.
 */
const isOpenedHere = (target: string, projectFolder: string | null, appHome: string | null) =>
  /^https?:\/\//.test(target) || isAbsolutePathOn(appHome, target) || target.startsWith('~/') || projectFolder !== null

/**
 * Whether the look runs a press's effects itself: it has some, and each is a copy or an open it can do. For a session
 * on another machine it runs every one, so none opens on that machine's screen or copies to its clipboard.
 */
export function isRunHere(
  effects: readonly Effect[],
  projectFolder: string | null,
  machine: string | null = null,
  appHome: string | null = null,
): effects is HereEffect[] {
  const isReachedHere = (target: string) => machine !== null || isOpenedHere(target, projectFolder, appHome)

  return (
    effects.length > 0 &&
    effects.every(
      e =>
        e.kind === 'copy' ||
        (e.kind === 'open' && isReachedHere(e.target)) ||
        (e.kind === 'copy-file' && isReachedHere(e.path)),
    )
  )
}

/** Whether any computer can open the link `target`. */
const isPublicLink = (target: string) => /^https?:\/\//i.test(target) && !isLoopbackLink(target)

const isAnyLink = (target: string) => /^[a-z][a-z0-9+.-]+:/i.test(target)

/**
 * What the look runs effects with: Herdr's programs, here and on the machine the session's host runs on, the home
 * folder, the folder relative paths open against, the clipboard, and that machine, null for this computer. `fetch` brings
 * a file from that machine, or says why not. `stillRunning` hears how long the next step of a fetch may take.
 */
export type HereIo = {
  machine: string | null
  run: Run
  runThere: Run
  home: string
  projectFolder: string | null
  fetch: (wanted: Pick<Wanted, 'path' | 'shows' | 'stillRunning'>) => Promise<Fetched>
  copy: (text: string) => void
  stillRunning?: (withinMs: number) => void
}

/** What runs the opens and copies of a press the look does itself, from the result its row reads meanwhile. */
export type RunHere = (
  effects: readonly HereEffect[],
  pending: LocalResult,
  stillRunning: HereIo['stillRunning'] & {},
) => Promise<LocalResult>

const ANSWER_TIMEOUT_MS = 5_000

/** Runs one open or copy, and gives why it could not, or null. `lacking` hears what the copy of a page lacks. */
async function runEffect(
  e: HereEffect,
  io: HereIo,
  lacking: (lacks: LocalPart['lacks']) => void,
): Promise<string | null> {
  const copy = (text: string) => {
    io.copy(text)
    return null
  }
  if (e.kind === 'copy') return copy(e.text)
  if (e.kind === 'copy-file') return copyFileText(io.runThere, e.path, io.projectFolder, copy)
  const isElsewhere = io.machine !== null && !isPublicLink(e.target)
  if (isElsewhere) {
    // The shared plan copies a link only that machine can open, so one comes here only from a mistake.
    if (isAnyLink(e.target)) return `it is on ${io.machine}`
    const stillRunning = io.stillRunning ?? (() => undefined)
    const fetched = await io.fetch({ path: e.target, shows: e.shows ?? [], stillRunning })
    if ('why' in fetched) return fetched.why
    lacking(fetched.lacks)
    return openTarget(io.run, fetched.path, '/', io.home)
  }
  const answer =
    e.needsServer === true ? await io.run(ANSWER_ARGV(e.target), { cwd: '/', timeoutMs: ANSWER_TIMEOUT_MS }) : null
  const isSilent = answer !== null && !isAnswered(answer.code, answer.stdout)

  return isSilent ? NOTHING_ANSWERS : openTarget(io.run, e.target, io.projectFolder ?? '/', io.home)
}

/**
 * Runs a press's opens and copies in order, and gives the finished result the row draws, from the `pending` result the
 * row read while they ran. Each part's `error` says why it could not run. The first failure stops the rest.
 */
export async function runHere(effects: readonly HereEffect[], pending: LocalResult, io: HereIo): Promise<LocalResult> {
  const parts = pending.parts.map(p => ({ ...p }))
  for (const [i, e] of effects.entries()) {
    const error = await runEffect(e, io, lacks => {
      const part = parts[i]
      if (part !== undefined && lacks !== undefined) parts[i] = { ...part, lacks }
    })
    if (error === null) continue
    parts[i] = { ...parts[i]!, error }
    return { ...pending, state: 'failed', parts: parts.slice(0, i + 1) }
  }

  return { ...pending, state: 'done', parts }
}

/** `pending` ended as failed for `error`. */
export const failedResult = (pending: LocalResult, error: string): LocalResult => ({
  ...pending,
  state: 'failed',
  parts: pending.parts.slice(0, 1).map(p => ({ ...p, error })),
})

/** `pending` ended as failed, since its opens and copies still ran at `until`. */
export const unfinished = (pending: LocalResult, until: number): LocalResult =>
  failedResult(pending, `it did not finish within ${Math.round((until - pending.at) / 1000)} seconds`)

/** The first reason a finished result gives, which the press file carries for the host, or null when all ran. */
export const firstError = (r: LocalResult): string | null => r.parts.find(p => p.error !== null)?.error ?? null

/** The opens and copies a result names, for the press file to tell the host what the look ran. */
export const ranParts = (r: LocalResult): RanPart[] =>
  r.parts.flatMap(({ kind, name, isCommand, lacks }) =>
    kind === 'open' || kind === 'copy' ? [{ kind, name, isCommand, ...(lacks === undefined ? {} : { lacks }) }] : [],
  )

// Reads Codex's session transcript, a JSONL file whose path every hook gets.

import { readdir, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

import { transcriptText } from '../../node-host/transcript-file'
import { bytesBefore, canReadZstd } from './rollout-file'
import { contentText, forkedFromId, isExecMeta, readSessionMeta } from './rollout-rows'
import type { TranscriptLine } from './rollout-rows'
import { promptedTurnEvents, rolloutOfLines, turnEventOf, turnOf, turnRowsOf, turnTriggers } from './rollout-turns'
import type { Rollout, TurnEvent, TurnRow, TurnRows } from './rollout-turns'

/** The names under `dir` that match `pattern`, newest first. Empty when the folder cannot be read. */
async function namesIn(dir: string, pattern: RegExp): Promise<string[]> {
  const names = await readdir(dir).catch(() => [])

  return names
    .filter(n => pattern.test(n))
    .sort()
    .reverse()
}

const ROLLOUT_NAME = canReadZstd ? /^rollout-.+\.jsonl(\.zst)?$/ : /^rollout-.+\.jsonl$/
const plainName = (name: string) => name.replace(/\.zst$/, '')

/** A plain rollout wins over its compressed copy. */
async function newestRolloutIn(folder: string, isWanted: (name: string) => boolean): Promise<string | null> {
  const names = await readdir(folder).catch(() => [])
  let newest: string | null = null
  for (const name of names) {
    if (!ROLLOUT_NAME.test(name)) continue
    const plain = plainName(name)
    if (!isWanted(plain)) continue
    if (newest === null) {
      newest = name
      continue
    }
    const order = plain.localeCompare(plainName(newest)) || newest.length - name.length
    if (order > 0 || (order === 0 && name > newest)) newest = name
  }

  return newest === null ? null : join(folder, newest)
}

/**
 * The newest rollout in a Codex home whose name `isWanted` accepts. Codex keeps a chat's rollouts under
 * `sessions/YYYY/MM/DD/`, and moves them, names kept, into the flat `archived_sessions/` when the chat is archived. A
 * chat can be unarchived, so `sessions/` is read first. Null when there is none.
 */
async function newestRollout(codexHome: string, isWanted: (name: string) => boolean): Promise<string | null> {
  const sessions = join(codexHome, 'sessions')
  for (const year of await namesIn(sessions, /^\d{4}$/))
    for (const month of await namesIn(join(sessions, year), /^\d{2}$/))
      for (const day of await namesIn(join(sessions, year, month), /^\d{2}$/)) {
        const found = await newestRolloutIn(join(sessions, year, month, day), isWanted)
        if (found !== null) return found
      }

  return newestRolloutIn(join(codexHome, 'archived_sessions'), isWanted)
}

/** The Codex home a rollout sits in, from its path under `sessions/YYYY/MM/DD/` or `archived_sessions/`. */
function codexHomeOf(path: string): string | null {
  const folder = dirname(path)
  if (basename(folder) === 'archived_sessions') return dirname(folder)
  const sessions = dirname(dirname(dirname(folder)))

  return basename(sessions) === 'sessions' ? dirname(sessions) : null
}

/**
 * A chat's rollout, found by its thread id in Codex's `rollout-<time>-<thread id>.jsonl`, under `sessions/` or, for an
 * archived chat, `archived_sessions/`. A chat Codex reverted continues in `rollout-<time>-<thread id>_<rollout
 * id>.jsonl`, and the newest file wins: `readRollout` reads the history it continues. Null when no readable file holds
 * it, or when the newest one belongs to a subagent or a run no person chats in. A rollout Codex has compressed
 * (`.jsonl.zst`) is read too, on a Node that reads zstd. `cwd` is the folder the chat runs in, from its first row.
 */
export async function rolloutFor(codexHome: string, threadId: string): Promise<{ path: string; cwd: string } | null> {
  if (threadId === '') return null
  const path = await newestRollout(
    codexHome,
    name => name.endsWith(`-${threadId}.jsonl`) || name.includes(`-${threadId}_`),
  )
  if (path === null) return null
  const meta = await readSessionMeta(path)
  const isOwnChat = meta !== null && !meta.payload?.parent_thread_id && !isExecMeta(meta)

  return isOwnChat ? { path, cwd: typeof meta.payload?.cwd === 'string' ? meta.payload.cwd : '' } : null
}

/**
 * The session with its saved rollout path found again when the file is gone, because Codex archived or unarchived the
 * chat and moved its rollout. The rollout is looked up by thread id in the Codex home the saved path was in. Unchanged
 * when the saved file is there or no rollout is found.
 */
export async function withCurrentRollout<S extends { sessionId: string; transcriptPath: string | null }>(
  s: S,
): Promise<S> {
  const saved = s.transcriptPath
  if (saved === null || (await stat(saved).catch(() => null)) !== null) return s
  const codexHome = codexHomeOf(saved)
  const found = codexHome === null ? null : await rolloutFor(codexHome, s.sessionId)

  return found === null || found.path === saved ? s : { ...s, transcriptPath: found.path }
}

/**
 * The earlier rollout a reverted chat's rollout continues, and the byte offset where its kept history ends, from
 * `history_base` in the first row. The base is named by its rollout id: a chat's first rollout has the thread id's
 * name, and a later one ends in `_<rollout id>`. Null for a rollout that continues none, or whose base is not found.
 */
async function historyBase(path: string): Promise<{ path: string; end: number } | null> {
  const base = (await readSessionMeta(path))?.payload?.history_base
  const id = base?.thread_id
  const end = base?.end_byte_offset
  const codexHome = codexHomeOf(path)
  if (typeof id !== 'string' || id === '' || typeof end !== 'number' || end <= 0 || codexHome === null) return null
  const basePath = await newestRollout(
    codexHome,
    name => name.endsWith(`-${id}.jsonl`) || name.endsWith(`_${id}.jsonl`),
  )

  return basePath === null ? null : { path: basePath, end }
}

const TAIL_BYTES = 4 * 1024 * 1024

/**
 * The last `bytes` before `end` in a file, as lines, with the offset they start at and the bytes read. A cut first line
 * is dropped.
 */
async function linesBefore(
  path: string,
  bytes: number,
  end = Infinity,
): Promise<{ lines: string[]; start: number; read: number }> {
  const window = await bytesBefore(path, bytes, end)
  const lines = transcriptText(window)?.split('\n') ?? []

  return { lines, start: window.start, read: window.buf.length }
}

const TURN_ROW_BYTES = 64 * 1024

/**
 * The end of the rollout with its turn events, as `promptedTurnEvents` gives them. `/compact` logs the history it keeps
 * in one row, which can be longer than `TURN_ROW_BYTES`, so more is read when that hides the turn before it.
 */
async function newestTurnEvents(path: string) {
  const near = await tailLines(path, TURN_ROW_BYTES)
  const { events, isCut } = promptedTurnEvents(near)
  if (!isCut) return { lines: near, events }
  const lines = await tailLines(path, TAIL_BYTES)

  return { lines, events: promptedTurnEvents(lines).events }
}

/**
 * The rollout's newest turn event. Its turn still runs when it is a start. Stop does not run for an interrupted turn,
 * and another plugin's Stop can continue a turn after the inbox's Stop ran, so only the rollout says whether the turn
 * runs. A turn no prompt started counts only when the log holds no other. Null when the end of the rollout holds no turn
 * event, and `'unread'` when the file cannot be read.
 */
export async function newestTurnEvent(path: string): Promise<TurnEvent | null | 'unread'> {
  try {
    const { lines, events } = await newestTurnEvents(path)
    const newest = events.at(-1)

    return newest
      ? { kind: newest.kind, id: newest.id }
      : turnEventOf(lines.findLast(line => turnEventOf(line) !== null) ?? '')
  } catch {
    return 'unread'
  }
}

/** How a turn started: `trigger` is as `turnTriggers` gives it, and `before` is the last prompted turn before it, or null. */
type TurnStart = {
  trigger: string | null
  before: { isStopped: boolean; startedAt: number; endedAt: number } | null
}

/** How the turn `turnId` started, by the end of the rollout, which may not hold its start yet. */
export async function turnStartIn(path: string | null, turnId: string | undefined): Promise<TurnStart> {
  if (path === null || turnId === undefined) return { trigger: null, before: null }
  const { lines, events } = await newestTurnEvents(path).catch(() => ({ lines: [], events: [] }))
  const start = events.findIndex(event => event.kind === 'started' && event.id === turnId)
  const earlier = start < 0 ? events : events.slice(0, start)
  const last = earlier.at(-1)
  const lastStart = earlier.findLast(event => event.kind === 'started')
  const before = last && {
    isStopped: last.kind === 'aborted',
    startedAt: lastStart?.at ?? 0,
    endedAt: last.kind === 'started' ? Number.POSITIVE_INFINITY : last.at,
  }

  return { trigger: turnTriggers(lines).get(turnId) ?? null, before: before ?? null }
}

/** The last `bytes` of a file as lines. A cut first line is dropped. */
async function tailLines(path: string, bytes: number): Promise<string[]> {
  return (await linesBefore(path, bytes)).lines
}

/**
 * The newest `bytes` of a chat's history, as lines. A reverted chat's rollout holds only the turns after the revert,
 * and its history goes on in the kept part of the rollout it continues, as Codex reads it in `rollout_lineage.rs`. An
 * earlier rollout that cannot be found or read, such as a compressed one, ends the history there.
 */
async function historyLines(path: string, bytes: number): Promise<string[]> {
  const first = await linesBefore(path, bytes)
  const parts = [first.lines]
  const seen = new Set([path])
  let budget = bytes - first.read
  let isWhole = first.start === 0
  let current = path
  while (isWhole && budget > 0) {
    const base = await historyBase(current).catch(() => null)
    if (base === null || seen.has(base.path)) break
    seen.add(base.path)
    const part = await linesBefore(base.path, budget, base.end).catch(() => null)
    if (part === null) break
    parts.unshift(part.lines)
    budget -= part.read
    isWhole = part.start === 0
    current = base.path
  }

  return parts.flat()
}

/**
 * What the agent did in a turn, oldest first, read from the transcript. Codex runs no hook for its dialog tool,
 * and a shell command's output reaches no hook at all when the command runs long, so both show only here.
 * The turn is the one with `turnId`, or the newest when none is given. Only the last few megabytes are read. When
 * they hold no turn start, they count as the turn. A transcript that cannot be read gives an empty turn.
 *
 * `dialogs` holds each dialog the agent opened. Its answer arrives later, as a user message.
 * `commands` holds each shell command that finished. The `CommandExecution` rows of Codex CLI 0.163 and later give
 * them. A turn with none falls back to older shell calls and their outputs.
 */
export async function turnIn(path: string | null, turnId: string | undefined): Promise<TurnRows> {
  return turnOf(await rolloutTail(path), turnId)
}

/** The last few megabytes of a rollout as lines, and whether earlier ones were left out. No lines when it cannot be read. */
export async function rolloutEnd(path: string | null): Promise<{ lines: string[]; isCut: boolean }> {
  if (path === null) return { lines: [], isCut: false }
  const { lines, start } = await linesBefore(path, TAIL_BYTES).catch(() => ({ lines: [], start: 0 }))

  return { lines, isCut: start > 0 }
}

/** The lines of `rolloutEnd`. */
export const rolloutTail = async (path: string | null): Promise<string[]> => (await rolloutEnd(path)).lines

/** The user messages the rollout's tail saved at or after `since`, in ms, with their trimmed text and time. */
export async function userMessagesSince(path: string | null, since: number): Promise<{ text: string; at: number }[]> {
  return (await rolloutTail(path)).flatMap(line => {
    let row: TranscriptLine & { timestamp?: unknown }
    try {
      row = JSON.parse(line) as typeof row
    } catch {
      return []
    }
    const p = row.payload
    const isUserMessage = row.type === 'response_item' && p?.type === 'message' && p.role === 'user'
    const at = typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : NaN

    return isUserMessage && at >= since ? [{ text: contentText(p.content).trim(), at }] : []
  })
}

const ROLLOUT_BYTES = 8 * 1024 * 1024

/** The windows at the end of a rollout that `RolloutReads.turns` reads, smallest first, before the whole history. */
const TURN_WINDOW_BYTES = [TURN_ROW_BYTES, 512 * 1024, TAIL_BYTES]

export type RolloutReads = {
  /**
   * The rollout's turns, oldest first. They come from the smallest window at the end of the rollout whose turns satisfy
   * `isEnough`, else from the whole history the catch-up reads. Null when the file cannot be read.
   */
  turns(isEnough: (turns: TurnRow[]) => boolean): Promise<TurnRow[] | null>
  /** The conversation over the whole history, as `readRollout` gives it. */
  rollout(cwd: string, currentTurnId?: string): Promise<Rollout | null>
  /** The session the chat was forked from, as `forkedFromId` gives it. */
  forkedFromId(): Promise<string | null>
}

/**
 * One hook's reads of a rollout. Each read is kept, so a check made again under the state lock reads only what the
 * state it checks newly needs. `tail` is the end of the rollout the hook has read already, from `rolloutTail`, and takes
 * the place of the windows.
 */
export function rolloutReads(path: string, tail?: string[]): RolloutReads {
  let history: Promise<string[]> | null = null
  let read: { turns: TurnRow[]; isWhole: boolean } | null = null
  const rollouts = new Map<string, Promise<Rollout | null>>()
  let forkedFrom: Promise<string | null> | null = null
  const wholeHistory = () => (history ??= historyLines(path, ROLLOUT_BYTES))

  async function windowTurns(isEnough: (turns: TurnRow[]) => boolean): Promise<TurnRow[] | null> {
    if (tail !== undefined) {
      const turns = turnRowsOf(tail, true)
      return isEnough(turns) ? turns : null
    }
    for (const bytes of TURN_WINDOW_BYTES) {
      const { lines, start } = await linesBefore(path, bytes)
      const turns = turnRowsOf(lines, true)
      if (isEnough(turns)) return turns
      if (start === 0) break
    }

    return null
  }

  return {
    async turns(isEnough) {
      try {
        if (read === null || !(read.isWhole || isEnough(read.turns))) {
          const window = history === null ? await windowTurns(isEnough) : null
          read =
            window === null
              ? { turns: turnRowsOf(await wholeHistory(), false), isWhole: true }
              : { turns: window, isWhole: false }
        }

        return read.turns
      } catch {
        return null
      }
    },
    rollout(cwd, currentTurnId) {
      const key = JSON.stringify([cwd, currentTurnId ?? null])
      const known = rollouts.get(key)
      if (known !== undefined) return known
      const rollout = wholeHistory()
        .then(lines => rolloutOfLines(lines, cwd, currentTurnId))
        .catch(() => null)
      rollouts.set(key, rollout)

      return rollout
    },
    forkedFromId() {
      return (forkedFrom ??= forkedFromId(path))
    },
  }
}

/**
 * The session's conversation, read from its rollout and, for a reverted chat, the history it continues. A history over
 * a few megabytes keeps its newest part. Codex does
 * not document the rollout, so a row of a kind not read is skipped. With `currentTurnId`, the read stops before that turn.
 * A missing boundary or unreadable transcript gives null.
 */
export async function readRollout(path: string | null, cwd: string, currentTurnId?: string): Promise<Rollout | null> {
  if (path === null) return null
  try {
    const lines = await historyLines(path, ROLLOUT_BYTES)
    if (currentTurnId !== undefined) {
      const boundary = lines.findLastIndex(line => turnEventOf(line)?.kind === 'started')
      if (boundary < 0 || turnEventOf(lines[boundary] ?? '')?.id !== currentTurnId) return null
      lines.length = boundary
    }
    return rolloutOfLines(lines, cwd, undefined)
  } catch {
    return null
  }
}

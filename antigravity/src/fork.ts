import { open, readdir, readFile, stat } from 'node:fs/promises'
import { join, sep } from 'node:path'

import { forkedFrom, hasLedger, isUnseen } from '../../core/runtime/session-status'
import { isSessionFile } from '../../core/view/session-files'
import { agyStore } from './state'
import type { AgyState } from './state'

/** The session with its parent's ledger, when it is a fork the inbox has heard nothing from yet. */
export const withParent = (s: AgyState, parent: AgyState | null): AgyState =>
  parent !== null && isUnseen(s) ? forkedFrom(s, parent) : s

/** Enough of a transcript's first step to tell two conversations apart, since a fork copies its parent's from the first byte. */
const HEAD_BYTES = 1_024

async function headOf(path: string): Promise<string | null> {
  const file = await open(path, 'r').catch(() => null)
  if (file === null) return null
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0)
    const [firstLine] = buffer.toString('latin1', 0, bytesRead).split('\n')

    return firstLine || null
  } catch {
    return null
  } finally {
    await file.close()
  }
}

/** The steps of a transcript that began by `time`, as its text. */
function stepsBy(transcript: string, time: number): string {
  const lines = transcript.split('\n')
  const end = lines.findIndex(line => {
    const createdAt = /"created_at":"([^"]+)"/.exec(line)?.[1]
    return createdAt === undefined || Date.parse(createdAt) > time
  })

  return lines.slice(0, end === -1 ? undefined : end).join('\n')
}

/**
 * Reads the parent's id as the fork's, since the app writes the fork's id over it in some of the steps it copies, such
 * as one that names a background task.
 */
const withForkId = (text: string, parentId: string, forkId: string) => text.replaceAll(parentId, forkId)

type Relative = { state: AgyState; sessionId: string; path: string; childPath: string }

/** The saved session, when its transcript and the one `id` has beside it start with the same step. */
async function relativeOf(dir: string, sessionId: string, id: string): Promise<Relative | null> {
  const state = await agyStore.readState(dir, sessionId).catch(() => null)
  const path = state?.transcriptPath ?? null
  if (state === null || path === null) return null
  const childPath = path
    .split(sep)
    .map(part => (part === sessionId ? id : part))
    .join(sep)
  if (childPath === path) return null
  const [head, childHead] = await Promise.all([headOf(path), headOf(childPath)])

  if (head === null || childHead === null) return null
  const isSameStart = withForkId(head, sessionId, id) === withForkId(childHead, sessionId, id)

  return isSameStart ? { state, sessionId, path, childPath } : null
}

/**
 * The saved session Antigravity.app forked the conversation `id` from, or null when none is certain, a saved session
 * cannot be read, or the inbox has heard from `id` already. The app names the parent nowhere a plugin can read, but it
 * creates a fork's transcript as a copy of its parent's. So the parent is a conversation that is older than `id` and held
 * the copied steps, and no more, when `id` was created. Another fork of the same parent can match too, but it was created
 * with all of those steps.
 */
export const appForkParent = (dir: string, id: string): Promise<AgyState | null> =>
  findAppParent(dir, id).catch(() => null)

async function findAppParent(dir: string, id: string): Promise<AgyState | null> {
  if (!isUnseen(await agyStore.readState(dir, id))) return null
  const names = await readdir(join(dir, 'sessions')).catch(() => [])
  const others = names.filter(isSessionFile).map(name => name.slice(0, -'.json'.length))
  const read = await Promise.all(others.filter(other => other !== id).map(other => relativeOf(dir, other, id)))
  const relatives = read.filter(r => r !== null)
  const childPath = relatives[0]?.childPath
  if (childPath === undefined) return null
  const child = await transcriptAt(childPath)
  if (child === null) return null
  const copiedSteps = stepsBy(child.text, child.createdAt)
  const matches = await Promise.all(
    relatives.map(async ({ state, sessionId, path }) => {
      const parent = await transcriptAt(path)
      if (parent === null || parent.createdAt >= child.createdAt) return null
      const copied = withForkId(copiedSteps, sessionId, id)
      const parentText = withForkId(parent.text, sessionId, id)
      const hadTheCopy = stepsBy(parentText, child.createdAt) === copied
      const wasCreatedWithIt = stepsBy(parentText, parent.createdAt) === copied

      return hadTheCopy && !wasCreatedWithIt ? state : null
    }),
  )
  const parents = matches.filter(state => state !== null)
  const [parent] = parents

  return parents.length === 1 && parent !== undefined && hasLedger(parent) ? parent : null
}

const transcriptAt = async (path: string): Promise<{ text: string; createdAt: number } | null> => {
  const [text, info] = await Promise.all([readFile(path, 'utf8').catch(() => null), stat(path).catch(() => null)])
  return text === null || info === null ? null : { text, createdAt: info.birthtimeMs }
}

const CLI_TRANSCRIPT = join('.system_generated', 'logs', 'transcript_full.jsonl')

/** The line agy CLI logs for a fork, which names its parent and then the fork. */
const FORKED = /Forked conversation (\S+) -> (\S+)/g

/**
 * The saved session agy CLI forked the conversation `id` from, by the logs in its data folder `cliDir`, or null when
 * they name none, a saved session cannot be read, or the inbox has heard from `id` already. A fork of a fork that got no
 * message takes the first one's parent. agy writes a fork's transcript at its first message.
 */
export const cliForkParent = (dir: string, cliDir: string | undefined, id: string): Promise<AgyState | null> =>
  findCliParent(dir, cliDir, id).catch(() => null)

async function findCliParent(dir: string, cliDir: string | undefined, id: string): Promise<AgyState | null> {
  if (cliDir === undefined || !isUnseen(await agyStore.readState(dir, id))) return null
  const logDir = join(cliDir, 'log')
  const names = await readdir(logDir).catch(() => [])
  const logs = await Promise.all(
    names.filter(name => name.endsWith('.log')).map(name => readFile(join(logDir, name), 'utf8').catch(() => '')),
  )
  const parents = new Map<string, string>()
  for (const [, parent, fork] of logs.flatMap(log => [...log.matchAll(FORKED)]))
    if (parent !== undefined && fork !== undefined) parents.set(fork, parent)

  let parent = parents.get(id)
  while (parent !== undefined && isSessionFile(`${parent}.json`)) {
    const state = await agyStore.readState(dir, parent)
    if (hasLedger(state)) return state
    const gotMessage = await stat(join(cliDir, 'brain', parent, CLI_TRANSCRIPT)).then(
      () => true,
      () => false,
    )
    if (gotMessage || !isUnseen(state)) return null
    const next = parents.get(parent)
    parents.delete(parent)
    parent = next
  }

  return null
}

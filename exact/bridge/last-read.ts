import { readFile, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { publishedSessionPath } from '../../core/remote/herdr'
import { isSessionFile } from '../../core/view/session-files'
import type { LastRead } from '../../core/view/degraded'
import { atomicWritePrivateFile } from '../../node-host/atomic-write'
import { runtimeRoot } from '../tools/paths'
import type { HostBinding } from './binding'

/** What a read found. `isWorking` is whether the agent's turn ran then. */
type Found = LastRead & { isWorking: boolean }

/**
 * `changedAt` is when the session's file had last changed as it was read. Null when no file here was read. `readAt` is when
 * it was last read. Once saved, it can be up to `SAVE_WORKING_MS` behind for an agent at work, and further for one at rest.
 */
type Kept = Found & { changedAt: number | null; readAt: number }

/**
 * How long a session on another computer, or a Codex chat, can go unread after its agent worked before the agent may have
 * asked something. A connection that drops for less raises no warning.
 */
export const MAY_HAVE_ASKED_MS = 2 * 60_000
/** How often a working agent's `readAt` is saved, so the helper's next start does not take its session for unread. */
const SAVE_WORKING_MS = 30_000

const path = resolve(runtimeRoot, 'last-reads.json')
const MAX_KEPT = 1024

/** Names the session that `b` reads. */
export const keyOf = (b: HostBinding): string =>
  JSON.stringify(
    b.source === 'codex' ? [b.socket, b.profile, b.session] : [b.socket, b.machineId ?? '', b.terminal, b.session],
  )

function keptOf(value: unknown): Kept | null {
  if (typeof value !== 'object' || value === null) return null
  if (!('asks' in value) || !('prs' in value) || !('changedAt' in value)) return null
  const { asks, prs, changedAt } = value
  const isTime = changedAt === null || typeof changedAt === 'number'
  const isWorking = 'isWorking' in value && value.isWorking === true
  const readAt = 'readAt' in value && typeof value.readAt === 'number' ? value.readAt : 0

  return typeof asks === 'number' && typeof prs === 'number' && isTime
    ? { asks, prs, changedAt, isWorking, readAt }
    : null
}

async function saved(): Promise<Map<string, Kept>> {
  try {
    const value: unknown = JSON.parse(await readFile(path, 'utf8'))
    if (!Array.isArray(value)) return new Map()
    return new Map(
      value.flatMap((row): [string, Kept][] => {
        const kept = Array.isArray(row) ? keptOf(row[1]) : null
        return kept !== null && typeof row[0] === 'string' ? [[row[0], kept]] : []
      }),
    )
  } catch {
    return new Map()
  }
}

const reads = await saved()
let isUnsaved = false
let savedAt = 0
let saving: Promise<void> | null = null

async function saveAll(): Promise<void> {
  while (isUnsaved) {
    isUnsaved = false
    savedAt = Date.now()
    await atomicWritePrivateFile(path, JSON.stringify([...reads])).catch(() => undefined)
  }
  saving = null
}

function save(): Promise<void> {
  isUnsaved = true
  saving ??= saveAll()

  return saving
}

const localFileOf = (b: HostBinding): string | null =>
  b.source === 'codex' || b.machine || !isSessionFile(`${b.session}.json`)
    ? null
    : publishedSessionPath(b.appHome, b.session)

/** When the file of a session on this computer last changed, to give to `noteLastRead`. Read it before the session. */
export async function fileChangedAt(binding: HostBinding): Promise<number | null> {
  const file = localFileOf(binding)

  return file === null
    ? null
    : stat(file).then(
        info => info.mtimeMs,
        () => null,
      )
}

/**
 * Keeps how much waited in a session as the list or a page read it, also for the helper's next start. With null, as when
 * the agent could not read its saved inbox, what waits there is not known.
 */
export async function noteLastRead(binding: HostBinding, found: Found | null, changedAt: number | null): Promise<void> {
  const key = keyOf(binding)
  const before = reads.get(key)
  if (found === null) {
    if (reads.delete(key)) await save()
    return
  }
  const { asks, prs, isWorking } = found
  const isSame =
    before?.asks === asks && before.prs === prs && before.isWorking === isWorking && before.changedAt === changedAt
  reads.delete(key)
  reads.set(key, { asks, prs, isWorking, changedAt, readAt: Date.now() })
  const isSaveDue = isWorking && Date.now() - savedAt >= SAVE_WORKING_MS
  if (isSame && !isSaveDue) return
  for (const oldest of reads.keys()) {
    if (reads.size <= MAX_KEPT) break
    reads.delete(oldest)
  }
  await save()
}

/**
 * Whether the agent wrote the session's file since it was read, or may have when that file is on no disk here. A file that
 * is gone was not written.
 */
async function isWrittenSince(binding: HostBinding, { changedAt, isWorking, readAt }: Kept): Promise<boolean> {
  const file = localFileOf(binding)
  if (file === null) return isWorking && Date.now() - readAt >= MAY_HAVE_ASKED_MS

  return stat(file).then(
    info => info.mtimeMs !== changedAt,
    (error: NodeJS.ErrnoException) => error.code !== 'ENOENT',
  )
}

/** What waited in a session when it was last read, or undefined when that is not known or may no longer hold. */
export async function lastReadOf(binding: HostBinding): Promise<LastRead | undefined> {
  const kept = reads.get(keyOf(binding))
  if (!kept || (await isWrittenSince(binding, kept))) return undefined

  return { asks: kept.asks, prs: kept.prs }
}

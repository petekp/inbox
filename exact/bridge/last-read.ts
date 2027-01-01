import { readFile, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { publishedSessionPath } from '../../core/remote/herdr'
import { isSessionFile } from '../../core/view/session-files'
import type { LastRead } from '../../core/view/degraded'
import { atomicWritePrivateFile } from '../../node-host/atomic-write'
import { runtimeRoot } from '../tools/paths'
import type { HostBinding } from './binding'

/** `changedAt` is when the session's file had last changed as it was read. Null when no file here was read. */
type Kept = LastRead & { changedAt: number | null }

const path = resolve(runtimeRoot, 'last-reads.json')
const MAX_KEPT = 1024

const keyOf = (b: HostBinding): string =>
  JSON.stringify(
    b.source === 'codex' ? [b.socket, b.profile, b.session] : [b.socket, b.machineId ?? '', b.terminal, b.session],
  )

function keptOf(value: unknown): Kept | null {
  if (typeof value !== 'object' || value === null) return null
  if (!('asks' in value) || !('prs' in value) || !('changedAt' in value)) return null
  const { asks, prs, changedAt } = value
  const isTime = changedAt === null || typeof changedAt === 'number'

  return typeof asks === 'number' && typeof prs === 'number' && isTime ? { asks, prs, changedAt } : null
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
let saving: Promise<void> | null = null

async function saveAll(): Promise<void> {
  while (isUnsaved) {
    isUnsaved = false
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
export async function noteLastRead(
  binding: HostBinding,
  counts: LastRead | null,
  changedAt: number | null,
): Promise<void> {
  const key = keyOf(binding)
  const before = reads.get(key)
  if (counts === null) {
    if (reads.delete(key)) await save()
    return
  }
  const { asks, prs } = counts
  if (before?.asks === asks && before.prs === prs && before.changedAt === changedAt) return
  reads.delete(key)
  reads.set(key, { asks, prs, changedAt })
  for (const oldest of reads.keys()) {
    if (reads.size <= MAX_KEPT) break
    reads.delete(oldest)
  }
  await save()
}

/** Whether the agent wrote the session's file since `changedAt`. A file that is gone was not written. */
async function isWrittenSince(binding: HostBinding, changedAt: number | null): Promise<boolean> {
  const file = localFileOf(binding)
  if (file === null) return false

  return stat(file).then(
    info => info.mtimeMs !== changedAt,
    (error: NodeJS.ErrnoException) => error.code !== 'ENOENT',
  )
}

/** What waited in a session when it was last read, or undefined when that is not known or its agent has written since. */
export async function lastReadOf(binding: HostBinding): Promise<LastRead | undefined> {
  const kept = reads.get(keyOf(binding))
  if (!kept || (await isWrittenSince(binding, kept.changedAt))) return undefined

  return { asks: kept.asks, prs: kept.prs }
}

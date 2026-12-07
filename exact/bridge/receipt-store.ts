import { randomUUID } from 'node:crypto'
import { readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { SessionKey } from '../../core/domain/session-tree'
import type { RowPress } from '../../core/domain/presses'
import { pressFile } from '../../core/remote/herdr-press-file'
import type { PrPress } from '../../core/view/pr-press'
import type { Result } from '../app.contract'
import type { HostBinding } from './binding'

export type Receipt = Result<'press'>
export type PreparedReceipt = Receipt & {
  protocol?: 2
  command?: string
  binding?: HostBinding
  localSessionKey?: SessionKey
  key: string
  text: string
  session: string
  terminal?: string
  press: RowPress | PrPress
  submittedAt?: number
  sent?: { pressId: string; rowId: string }
}
export type RefusedReceipt = Receipt & { key: string; text: string; state: 'refused' | 'stale' }
export type SavedReceipt = PreparedReceipt | RefusedReceipt

export const RECEIPT_LIFETIME_MS = 24 * 60 * 60_000
export const PRUNE_INTERVAL_MS = 5 * 60_000

const locks = new Map<string, Promise<unknown>>()

export function withReceiptLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const previous = locks.get(id) ?? Promise.resolve()
  const run = previous.catch(() => undefined).then(fn)
  const tail = run.then(
    () => undefined,
    () => undefined,
  )
  locks.set(id, tail)
  void tail.then(() => {
    if (locks.get(id) === tail) locks.delete(id)
  })
  return run
}

export const isFinalState = (state: Receipt['state']): boolean =>
  state === 'confirmed' ||
  state === 'stale' ||
  state === 'failed' ||
  state === 'cancelled' ||
  state === 'refused' ||
  state === 'expired'

export async function pruneExpiredReceipts(dir: string, now = Date.now()): Promise<void> {
  const names = await readdir(dir).catch(() => [] as string[])
  await Promise.all(
    names.map(async name => {
      if (!name.endsWith('.json')) return
      const id = name.slice(0, -'.json'.length)
      await withReceiptLock(id, async () => {
        const filePath = join(dir, name)
        try {
          const info = await stat(filePath)
          if (now - info.mtimeMs < RECEIPT_LIFETIME_MS) return
          const saved = JSON.parse(await readFile(filePath, 'utf8')) as { state?: Receipt['state'] }
          if (saved.state && isFinalState(saved.state)) await unlink(filePath).catch(() => undefined)
        } catch {}
      })
    }),
  )
}

export function commandIssuedAt(saved: PreparedReceipt): number | null {
  if (!saved.command) return saved.submittedAt ?? null
  const parsed = pressFile(saved.command)
  return parsed.ok && parsed.file.format === 2 && parsed.file.kind === 'command' ? parsed.file.issuedAt : null
}

export function publicReceipt(saved: Receipt): Receipt {
  return { ok: saved.ok, id: saved.id, state: saved.state, error: saved.error }
}

export function pendingReceipt(saved: PreparedReceipt): Receipt {
  const waitedTooLong = saved.submittedAt !== undefined && Date.now() - saved.submittedAt > 15_000
  return waitedTooLong
    ? {
        ...publicReceipt(saved),
        ok: false,
        state: 'unconfirmed',
        error: 'Delivery is not confirmed. Your reply is kept.',
      }
    : publicReceipt(saved)
}

export async function atomicWrite(path: string, text: string): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, text, { mode: 0o600 })
    await rename(temporary, path)
  } catch (error) {
    await unlink(temporary).catch(() => undefined)
    throw error
  }
}

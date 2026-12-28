import { readdir, readFile, stat, unlink } from 'node:fs/promises'
import { mapFiles } from '../../core/runtime/file-batches'
import { orderedKeys } from '../../core/runtime/session-host'
import { atomicWritePrivateFile } from '../../node-host/atomic-write'
import { join } from 'node:path'
import type { SessionKey } from '../../core/domain/session-tree'
import type { RowPress } from '../../core/domain/presses'
import { pressFile } from '../../core/remote/herdr-press-file'
import type { PrPress } from '../../core/view/pr-press'
import { isFinalState } from '../client-view'
import { isScopeId } from '../view-limits'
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

export const withReceiptLock = orderedKeys().run

export { atomicWritePrivateFile as atomicWrite }

export { isFinalState }

export async function pruneExpiredReceipts(dir: string, now = Date.now()): Promise<void> {
  const names = await readdir(dir).catch(() => [] as string[])
  await mapFiles(
    names.filter(name => name.endsWith('.json')),
    async name => {
      const id = name.slice(0, -'.json'.length)
      await withReceiptLock(id, async () => {
        const filePath = join(dir, name)
        try {
          const info = await stat(filePath)
          if (now - info.mtimeMs < RECEIPT_LIFETIME_MS) return
          const saved = JSON.parse(await readFile(filePath, 'utf8')) as SavedReceipt
          if (isFinalState(saved.state)) await unlink(filePath).catch(() => undefined)
          else await storedReceipt(filePath, saved, now, info.mtimeMs)
        } catch {
          /* Receipt removed or unreadable during cleanup sweep. */
        }
      })
    },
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

export async function storedReceipt(
  path: string,
  saved: SavedReceipt,
  now = Date.now(),
  modifiedAt?: number,
): Promise<Receipt> {
  const interruptedGroup =
    saved.state === 'unconfirmed' &&
    'press' in saved &&
    saved.press.action === 'resume' &&
    !saved.sent &&
    isScopeId(saved.session)
  if (!interruptedGroup) return publicReceipt(saved)
  const started = saved.submittedAt ?? modifiedAt ?? (await stat(path)).mtimeMs
  if (now - started < RECEIPT_LIFETIME_MS) return publicReceipt(saved)
  return saveOutcome(path, saved, { ...saved, ok: false, state: 'expired' })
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

export async function saveOutcome(path: string, previous: SavedReceipt, next: SavedReceipt): Promise<Receipt> {
  const changed = previous.state !== next.state || previous.ok !== next.ok || previous.error !== next.error
  if (changed) await atomicWritePrivateFile(path, JSON.stringify(next))
  return publicReceipt(next)
}

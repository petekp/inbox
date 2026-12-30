import { resolve } from 'node:path'
import type { PutAway } from '../../core/view/put-away'
import { atomicWritePrivateFile } from '../../node-host/atomic-write'
import { runtimeRoot } from '../tools/paths'
import { readPrivate } from './private-files'

/** How many rows are kept at most, since a session that is gone for good never says that its rows are. */
const MOST_KEPT = 200

/** A press of Not now on a row, or of the Undo that brings it back. */
export type PutAwayPress = { is: 'not-now' | 'undo'; row: Omit<PutAway, 'at'> }

const isSaved = (x: unknown): x is PutAway => {
  if (typeof x !== 'object' || x === null) return false
  const { id, sessionKey, asked, at } = x as Record<string, unknown>
  return [id, sessionKey, asked].every(text => typeof text === 'string') && typeof at === 'number'
}

/** The rows put away from the lists of projects, which every device paired with this helper shares. */
class PutAwayRows {
  private rows: readonly PutAway[] | null = null
  private saving: Promise<void> = Promise.resolve()

  constructor(private readonly file: string) {}

  async read(): Promise<readonly PutAway[]> {
    if (this.rows) return this.rows
    const saved = await readPrivate(this.file).catch(() => null)
    this.rows ??= Array.isArray(saved) ? saved.filter(isSaved) : []

    return this.rows
  }

  async press({ is, row }: PutAwayPress, now = Date.now()): Promise<void> {
    const others = (await this.read()).filter(r => r.id !== row.id)
    await this.save(is === 'undo' ? others : [...others, { ...row, at: now }])
  }

  /** Drops the rows `gone`, which their sessions no longer have. */
  async forget(gone: readonly string[]): Promise<void> {
    if (gone.length === 0) return
    await this.save((await this.read()).filter(r => !gone.includes(r.id)))
  }

  private save(rows: readonly PutAway[]): Promise<void> {
    const kept = rows.slice(-MOST_KEPT)
    this.rows = kept
    this.saving = this.saving.catch(() => undefined).then(() => atomicWritePrivateFile(this.file, JSON.stringify(kept)))

    return this.saving
  }
}

export const bridgePutAway = new PutAwayRows(resolve(runtimeRoot, 'put-away-rows.json'))

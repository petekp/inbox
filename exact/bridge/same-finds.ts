import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { SessionKey, SessionSummary } from '../../core/domain/session-tree'
import { buildSessionTree } from '../../core/domain/session-tree'
import {
  mergedSameFindings,
  sameFindingsAfter,
  sameFindingsFrom,
  sameFindingsText,
  type SameFindings,
} from '../../core/view/same-findings'
import { atomicWritePrivateFile } from '../../node-host/atomic-write'
import { runtimeRoot } from '../tools/paths'
import { isMissing } from './private-files'

type Sessions = {
  summaries: readonly SessionSummary[]
  unread: readonly SessionKey[]
  uncertain: readonly SessionKey[]
  withoutInbox?: readonly SessionKey[]
}

/** The file where the Herdr look on this computer keeps its own pairs, under the app home `appHome`. */
const herdrFileOf = (appHome: string): string => join(appHome, 'inbox', 'finds', 'same.json')

const textAt = (path: string): Promise<string | null> =>
  readFile(path, 'utf8').catch(error => {
    if (isMissing(error)) return null
    throw error
  })

/**
 * The findings of two sessions that name the same fault, for the helper's lists of several sessions. The file keeps
 * them across restarts, when the words of a pair may have changed.
 */
export class SameFinds {
  private pairs: SameFindings = []
  private savedText: string | null = null
  private isRead = false
  private saving: Promise<void> = Promise.resolve()

  constructor(private readonly file: string) {}

  /** The pairs after a read of `sessions`, with the ones the Herdr look found under `herdrHomes`. */
  async after(sessions: Sessions, herdrHomes: Iterable<string>, now: number): Promise<SameFindings> {
    await this.read()
    const texts = await Promise.all([...new Set(herdrHomes)].map(home => textAt(herdrFileOf(home)).catch(() => null)))
    const found = texts.map(text => sameFindingsFrom(text) ?? [])
    const known = found.reduce(mergedSameFindings, this.pairs)
    const { summaries, ...read } = sessions
    this.pairs = sameFindingsAfter(known, { tree: buildSessionTree(summaries), ...read }, now)
    await this.save()

    return this.pairs
  }

  /** Reads the file once. One that can't be read is tried at the next list, and one of another format stays as it is. */
  private async read(): Promise<void> {
    if (this.isRead) return
    const text = await textAt(this.file).catch(() => undefined)
    if (text === undefined || this.isRead) return
    const held = sameFindingsFrom(text)
    if (held === null) return
    this.isRead = true
    this.savedText = text
    this.pairs = mergedSameFindings(held, this.pairs)
  }

  private save(): Promise<void> {
    this.saving = this.saving.then(async () => {
      const text = sameFindingsText(this.pairs)
      const isWorthSaving = this.savedText !== null || this.pairs.length > 0
      if (!this.isRead || !isWorthSaving || text === this.savedText) return
      const isSaved = await atomicWritePrivateFile(this.file, text).then(
        () => true,
        () => false,
      )
      if (isSaved) this.savedText = text
    })

    return this.saving
  }
}

export const bridgeSameFinds = new SameFinds(resolve(runtimeRoot, 'same-finds.json'))

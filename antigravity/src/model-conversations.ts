import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { atomicWritePrivateFile } from '../../node-host/atomic-write'
import { withLock } from '../../node-host/lock'
import { isPidRunning } from '../../node-host/pid'
import { sweepConversations } from './inbox-model'
import type { ModelConversation } from './inbox-model'

/**
 * The inbox model's conversations that are not yet deleted, for every session, in `model-conversations.json` in the
 * data folder, changed under its lock. A call saves its conversation when agy makes it and drops it once deleted.
 */
export function modelConversations(dir: string) {
  const path = join(dir, 'model-conversations.json')
  const read = async (): Promise<ModelConversation[]> => {
    const text = await readFile(path, 'utf8').catch(() => '[]')
    try {
      const list: unknown = JSON.parse(text)
      return Array.isArray(list) ? list.filter(isConversation) : []
    } catch {
      return []
    }
  }
  const change = (fn: (list: ModelConversation[]) => Promise<ModelConversation[]> | ModelConversation[]) =>
    withLock(`${path}.lock`, async () => atomicWritePrivateFile(path, JSON.stringify(await fn(await read()))))

  return {
    saved: (c: ModelConversation) => change(list => [...list.filter(x => x.id !== c.id), c]),
    deleted: (id: string) => change(list => list.filter(x => x.id !== id)),
    /**
     * Deletes the saved conversations whose `agy acp` no longer runs, as after a quit cut a call off. The files go before
     * the lock is taken, so a call saving its conversation never waits on them.
     */
    sweep: async (cliDir: string) => {
      const saved = await read()
      const kept = await sweepConversations(cliDir, saved, isPidRunning)
      const swept = new Set(saved.filter(c => !kept.includes(c)).map(c => c.id))
      if (swept.size === 0) return
      await change(list => list.filter(c => !swept.has(c.id)))
    },
  }
}

const isConversation = (v: unknown): v is ModelConversation =>
  typeof v === 'object' &&
  v !== null &&
  typeof (v as ModelConversation).id === 'string' &&
  typeof (v as ModelConversation).pid === 'number'

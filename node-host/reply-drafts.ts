import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Session } from '../types'
import { rowFields } from '../core/domain/preconditions'
import { orderedKeys } from '../core/runtime/session-host'
import { applyReplyEdit, draftSave, readReplyDrafts, readReplyEdit, type ReplyDrafts } from '../core/view/reply-drafts'
import { missingAsNull, sessionFile } from '../core/view/session-files'
import { draftedRows, heldReplies, type Holds } from '../core/view/timing'
import { atomicWritePrivateFile, removeFile } from './atomic-write'
import { withLock } from './lock'
import { statePath } from './session-files'

const writes = orderedKeys()
const file = (dir: string, id: string) => join(dir, 'drafts', sessionFile(id))

export const removeReplyDrafts = (dir: string, id: string) => removeFile(file(dir, id))

type DraftFile = { generation: number; drafts: ReplyDrafts }

async function read(dir: string, id: string): Promise<DraftFile | null> {
  const data = await readFile(file(dir, id), 'utf8').catch(missingAsNull)
  if (data === null) return null
  const { generation, drafts } = JSON.parse(data) as DraftFile
  return { generation, drafts: readReplyDrafts(drafts) }
}

export async function paneDrafts(dir: string, id: string, args: Record<string, unknown>, holds: Holds, generation = 0) {
  const loaded = args.draftsFor === id && (args.draftGeneration ?? 0) === generation
  if (!id || args.demo === true || typeof args.draftsFor !== 'string' || loaded) return { holds, drafts: undefined }
  const saved = await read(dir, id).catch(() => undefined)
  if (saved === undefined) return { holds, drafts: undefined }
  const drafts = saved?.generation === generation ? saved.drafts : {}
  const replies = { ...heldReplies(null, drafts), ...holds.replies }
  const drafted = [...new Set([...draftedRows(drafts), ...(holds.drafted ?? [])])]
  return { holds: { ...holds, replies, drafted }, drafts }
}

export async function savePaneDraft(dir: string, id: string, args: Record<string, unknown>) {
  const edit = readReplyEdit(args.edit)
  const failure = { isError: true, content: [{ type: 'text', text: 'Could not save this draft.' }] }
  if (!edit || !id || args.thread !== id || args.demo === true) return failure
  const session = statePath(dir, id)
  return writes
    .run(session, () =>
      withLock(session + '.lock', async () => {
        const saved = await read(dir, id)
        const generation = args.draftGeneration ?? 0
        const drafts = saved?.drafts ?? {}
        if (saved && saved.generation !== generation) return failure
        if (edit.after && !drafts[edit.row]) {
          const state = JSON.parse(await readFile(session, 'utf8')) as Session & { draftGeneration?: number }
          const ownsRow = (state.draftGeneration ?? 0) === generation && rowFields(state, edit.row).some(Boolean)
          if (!ownsRow) return failure
        } else if (!(await stat(session)).isFile()) return failure
        const next = applyReplyEdit(drafts, edit)
        if (next !== drafts) {
          if (Object.keys(next).length)
            await atomicWritePrivateFile(file(dir, id), JSON.stringify({ generation, drafts: next }))
          else await removeReplyDrafts(dir, id)
        }
        return { content: [], structuredContent: draftSave(next, edit) }
      }),
    )
    .catch(() => failure)
}

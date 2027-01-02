import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Storage } from '../app.contract'
import { discardSavedDraft, storeDrafts } from '../client-recovery'

type Drafts = Parameters<typeof storeDrafts>[1]

export const storeDraftsNow = (storage: Storage, drafts: Drafts) => storeDrafts(storage, drafts, Date.now())
export const discardDraftNow = (storage: Storage, id: string, drafts: Drafts) =>
  discardSavedDraft(storage, id, drafts, Date.now())

const reports =
  (state: string) =>
  (...ids: string[]) =>
  async (id: string) =>
    ids.includes(id) ? state : ''
export const unconfirmed = reports('unconfirmed')
export const confirmed = reports('confirmed')

export function diskStorage(root: string): Storage {
  const path = (uri: string) => {
    if (!uri.startsWith('app:/data/') || uri.includes('..')) throw new Error('Unexpected storage path')
    return join(root, uri.slice('app:/data/'.length))
  }
  return {
    fs: {
      mkdir: (uri: string) => mkdir(path(uri)),
      readdir: (uri: string) => readdir(path(uri)),
      readFile: async (uri: string) => new Uint8Array(await readFile(path(uri))).buffer,
      atomicWriteFile: (uri: string, bytes: Uint8Array) => writeFile(path(uri), bytes),
      rm: (uri: string) => rm(path(uri)),
    },
  } as unknown as Storage
}

import { readdir, rm, rmdir } from 'node:fs/promises'
import { join } from 'node:path'

import type { ClientId } from '../core/domain/client-features'
import type { RecordFiles, StatusRecords } from '../core/runtime/status-records'
import { atomicWritePrivateFile } from './atomic-write'

/** Node's file calls for a next build's Status call records. */
export const nodeRecordFiles: RecordFiles = {
  write: (path, text) => atomicWritePrivateFile(path, text),
  list: folder => readdir(folder).catch(() => []),
  removeFiles: async paths => void (await Promise.all(paths.map(p => rm(p, { force: true })))),
  removeFolder: path => rmdir(path),
}

/** A next build's Status call records for the session, in `overview-calls` beside the host's saved sessions. */
export const nodeStatusRecords = (host: ClientId, dir: string, sessionId: string): StatusRecords => ({
  host,
  folder: join(dir, 'overview-calls'),
  session: sessionId,
  files: nodeRecordFiles,
})

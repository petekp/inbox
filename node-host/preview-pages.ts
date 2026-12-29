import { createHash } from 'node:crypto'
import { open, readdir, readFile, rename, stat } from 'node:fs/promises'

import type { ClientId } from '../core/domain/client-features'
import { NO_POINT_PICTURES } from '../core/domain/point-pictures'
import { inboxStateFolder } from '../core/domain/question-history'
import { copyPointPictures, pictureFailure, syncPointPictures } from '../core/runtime/point-pictures'
import type { PictureFiles } from '../core/runtime/point-pictures'
import { previewFailure, previewPlace, writePreviewPages } from '../core/runtime/preview-pages'
import type { PreviewPages } from '../core/runtime/preview-pages'
import { missingAsNull } from '../core/view/session-files'
import { removeFile, writePrivateFile } from './atomic-write'

const files: PictureFiles = {
  list: async folder => {
    const names = await readdir(folder).catch(() => [])
    const found = await Promise.all(
      names.map(name =>
        stat(`${folder}/${name}`).then(
          s => [{ name, mtimeMs: s.mtimeMs, size: s.size }],
          () => [],
        ),
      ),
    )
    return found.flat()
  },
  read: path => readFile(path, 'utf8').catch(missingAsNull),
  write: writePrivateFile,
  remove: removeFile,
  size: path =>
    stat(path).then(
      s => (s.isFile() ? s.size : null),
      () => null,
    ),
  copy: async (from, to) => writePrivateFile(to, await readFile(from)),
  move: rename,
  head: async (path, count) => {
    const handle = await open(path)
    try {
      const { buffer, bytesRead } = await handle.read(new Uint8Array(count), 0, count, 0)
      return buffer.subarray(0, bytesRead)
    } finally {
      await handle.close()
    }
  },
  contentId: async path =>
    createHash('sha256')
      .update(await readFile(path))
      .digest('hex')
      .slice(0, 16),
}

/** A Node host's previews pages, from the comparison page template at `template`, and its points' pictures. */
export function nodePreviewPages(
  env: Readonly<Record<string, string | undefined>>,
  host: ClientId,
  template: string,
  log: (text: string) => void,
): PreviewPages {
  const inbox = inboxStateFolder(env)

  return {
    placeOf: sessionId => previewPlace(env, host, sessionId),
    write: async (place, ledger) => {
      await writePreviewPages(files, place, ledger, template, Date.now()).catch((error: unknown) =>
        log(previewFailure(error)),
      )
      await syncPointPictures(files, place, ledger, Date.now()).catch((error: unknown) => log(pictureFailure(error)))
    },
    copyPictures: async raw =>
      inbox ? copyPointPictures(files, `${inbox}/pictures`, raw, Date.now(), log) : NO_POINT_PICTURES,
  }
}

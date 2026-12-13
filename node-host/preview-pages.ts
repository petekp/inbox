import { readdir, readFile, stat } from 'node:fs/promises'

import type { ClientId } from '../core/domain/client-features'
import { previewPages } from '../core/runtime/preview-pages'
import type { PreviewFiles, PreviewPages } from '../core/runtime/preview-pages'
import { missingAsNull } from '../core/view/session-files'
import { removeFile, writePrivateFile } from './atomic-write'

const files: PreviewFiles = {
  list: async folder => {
    const names = await readdir(folder).catch(() => [])
    const found = await Promise.all(
      names.map(name =>
        stat(`${folder}/${name}`).then(
          s => [{ name, mtimeMs: s.mtimeMs }],
          () => [],
        ),
      ),
    )
    return found.flat()
  },
  read: path => readFile(path, 'utf8').catch(missingAsNull),
  write: writePrivateFile,
  remove: removeFile,
}

/** A Node host's previews pages through `core/runtime/preview-pages.ts`. */
export function nodePreviewPages(
  env: Readonly<Record<string, string | undefined>>,
  host: ClientId,
  template: string,
  log: (text: string) => void,
): PreviewPages {
  return previewPages(files, env, host, template, log)
}

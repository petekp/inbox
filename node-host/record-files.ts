import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'

import { NO_POINT_PICTURES } from '../core/domain/point-pictures'
import { foundPathSteps } from '../core/domain/record-input'
import type { RecordFiles } from '../core/domain/record-files'
import type { PreviewPages } from '../core/runtime/preview-pages'

/**
 * What a `record` call names on this computer: its steps, written with whitespace or as "Open <path>", that are a file or
 * folder, and the copies `pages` makes of its points' pictures.
 */
export async function nodeRecordFiles(
  raw: Record<string, unknown>,
  pages: Pick<PreviewPages, 'copyPictures' | 'placeOf'> | undefined,
  sessionId: string,
): Promise<RecordFiles> {
  const place = pages?.placeOf(sessionId) ?? null
  const [paths, pictures] = await Promise.all([
    foundPathSteps(raw, { exists: path => stat(path).then(() => true), home: async () => homedir() }),
    (place && pages?.copyPictures(place, raw)) ?? NO_POINT_PICTURES,
  ])

  return { paths, pictures }
}

import { readFile, stat } from 'node:fs/promises'

import { shownResult } from '../core/domain/goal-result'
import { PICTURE_MAX_BYTES, pictureHead } from '../core/domain/point-pictures'
import type { ResultPictureReply } from '../core/view/mcp-tab'
import type { SessionStatus } from '../types'

const MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
} as const

async function dataUrl(path: string): Promise<string | null> {
  try {
    const { size } = await stat(path)
    if (size > PICTURE_MAX_BYTES) return null
    const bytes = await readFile(path)
    const head = pictureHead(bytes)

    return head && `data:${MIME[head.kind]};base64,${bytes.toString('base64')}`
  } catch {
    return null
  }
}

/**
 * The picture of what a met goal made, for a tab whose page may load no file and only pictures written into it. It reads
 * the path the session saved, never one the page names.
 */
export async function resultPicture(o: SessionStatus | null): Promise<ResultPictureReply> {
  const result = shownResult(o)
  if (!result?.picture) return { givenAt: null, src: null }

  return { givenAt: result.at, src: await dataUrl(result.picture.path) }
}

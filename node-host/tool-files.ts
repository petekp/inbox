import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'

import { NO_POINT_PICTURES } from '../core/domain/point-pictures'
import { foundToolPaths, toolPicturePaths } from '../core/domain/tool-files'
import type { ToolFiles } from '../core/domain/tool-files'
import type { PreviewPages } from '../core/runtime/preview-pages'
import type { AgentTool } from '../core/runtime/tools'
import { run } from './run'

/** What a call of `tool` names on this computer, and the copies `pages` makes of its pictures. */
export async function nodeToolFiles(
  tool: AgentTool,
  raw: Record<string, unknown>,
  pages: Pick<PreviewPages, 'copyPictures' | 'placeOf'> | undefined,
  sessionId: string,
): Promise<ToolFiles> {
  const place = pages?.placeOf(sessionId) ?? null
  const [found, pictures] = await Promise.all([
    foundToolPaths(tool, raw, { exists: path => stat(path).then(() => true), home: async () => homedir(), run }),
    (place && pages?.copyPictures(place, toolPicturePaths(tool, raw))) ?? NO_POINT_PICTURES,
  ])

  return { ...found, pictures }
}

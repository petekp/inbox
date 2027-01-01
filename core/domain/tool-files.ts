import type { ToolFields } from '../../types'
import type { Run } from './gh'
import { foundResultPath, NO_PATHS, resultPicturePaths } from './goal-result'
import type { FoundPaths } from './goal-result'
import { NO_POINT_PICTURES, pointPicturePaths } from './point-pictures'
import type { PointPictures } from './point-pictures'
import { foundPathSteps } from './record-input'
import type { PathCalls } from './record-input'
import { TOOL_FIELDS } from './tool-schemas'

/**
 * What a host found on this computer for an inbox tool call before it is applied: the paths the call names that are a file
 * or folder, and the copies of its pictures, each by the path the call gives.
 */
export type ToolFiles = FoundPaths & { pictures: PointPictures }

export const NO_TOOL_FILES: ToolFiles = { ...NO_PATHS, pictures: NO_POINT_PICTURES }

/** The paths a call of `tool` names that are a file or folder: a record's steps, or what `set_milestones` opens. */
export async function foundToolPaths(
  tool: keyof ToolFields,
  raw: Record<string, unknown>,
  calls: PathCalls & { run: Run },
): Promise<FoundPaths> {
  if (tool === 'record') return { ...NO_PATHS, paths: await foundPathSteps(raw, calls) }

  return tool === 'set_milestones' ? foundResultPath(raw, calls) : NO_PATHS
}

/** The picture files a call of `tool` names, for its host to copy. */
export function toolPicturePaths(tool: keyof ToolFields, raw: Readonly<Record<string, unknown>>): string[] {
  if (tool === 'record') return pointPicturePaths(raw, TOOL_FIELDS.record)

  return tool === 'set_milestones' ? resultPicturePaths(raw) : []
}

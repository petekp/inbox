import type { ToolFields } from '../../types'
import { foundResultPath, resultPicturePaths } from './goal-result'
import { NO_POINT_PICTURES, pointPicturePaths } from './point-pictures'
import type { PointPictures } from './point-pictures'
import { foundPathSteps, NO_FOUND_PATHS } from './record-input'
import type { PathCalls } from './record-input'
import { TOOL_FIELDS } from './tool-schemas'

/**
 * What a host found on this computer for an inbox tool call before it is applied: the paths the call names that are a file
 * or folder, and the copies of its pictures, each by the path the call gives.
 */
export type ToolFiles = { paths: ReadonlySet<string>; pictures: PointPictures }

export const NO_TOOL_FILES: ToolFiles = { paths: NO_FOUND_PATHS, pictures: NO_POINT_PICTURES }

/** The paths a call of `tool` names that are a file or folder: a record's steps, or what `set_milestones` opens. */
export async function foundToolPaths(
  tool: keyof ToolFields,
  raw: Record<string, unknown>,
  calls: PathCalls,
): Promise<ReadonlySet<string>> {
  if (tool === 'record') return foundPathSteps(raw, calls)

  return tool === 'set_milestones' ? foundResultPath(raw, calls) : NO_FOUND_PATHS
}

/** The picture files a call of `tool` names, for its host to copy. */
export function toolPicturePaths(tool: keyof ToolFields, raw: Readonly<Record<string, unknown>>): string[] {
  if (tool === 'record') return pointPicturePaths(raw, TOOL_FIELDS.record)

  return tool === 'set_milestones' ? resultPicturePaths(raw) : []
}

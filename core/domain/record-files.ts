import { NO_POINT_PICTURES } from './point-pictures'
import type { PointPictures } from './point-pictures'
import { NO_FOUND_PATHS } from './record-input'

/**
 * What a host found on this computer for a `record` call before it is applied: its steps that name a file or folder, from
 * `foundPathSteps`, and the copies of its points' pictures.
 */
export type RecordFiles = { paths: ReadonlySet<string>; pictures: PointPictures }

export const NO_RECORD_FILES: RecordFiles = { paths: NO_FOUND_PATHS, pictures: NO_POINT_PICTURES }

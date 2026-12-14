import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'

import { foundPathSteps } from '../core/domain/record-input'

/** The paths in a `record` call's steps, written with whitespace or as "Open <path>", that are a file or folder here. */
export const nodeFoundPaths = (raw: Record<string, unknown>) =>
  foundPathSteps(raw, { exists: path => stat(path).then(() => true), home: async () => homedir() })

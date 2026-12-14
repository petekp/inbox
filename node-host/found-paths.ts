import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'

import { foundPathSteps } from '../core/domain/record-input'

/** The steps of a `record` call that are a path with whitespace in it to a file or folder on this computer. */
export const nodeFoundPaths = (raw: Record<string, unknown>) =>
  foundPathSteps(raw, { exists: path => stat(path).then(() => true), home: async () => homedir() })

import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { agyCliDir, SIGN_IN_FILE } from '../antigravity/src/data-dir'

export const SIGN_IN_ASK = 'The agy agent needs a sign-in in agy: run agy and sign in.'

/** The person's agy sign-in file, which each run's home gets a copy of. */
export function personSignIn(): { path: string; error: string | null } {
  const path = join(agyCliDir(process.env), SIGN_IN_FILE)

  return existsSync(path) ? { path, error: null } : { path, error: `${SIGN_IN_ASK} ${path} does not exist.` }
}

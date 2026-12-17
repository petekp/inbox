import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { agyStart } from './agy-keychain'
import type { AgyStart } from './agy-keychain'

/** The agy program the evals run: `AGY_CLI_PATH`, or `agy` on `PATH`. */
export const agyCli = process.env.AGY_CLI_PATH || 'agy'

/** `agyStart` for `agyCli` on this host. */
export const agyStartHere = (args: string[], env: AgyStart['env']): AgyStart =>
  agyStart(agyCli, args, env, { platform: process.platform })

/** The text of every log agy wrote in `folder`. */
export function agyLogText(folder: string): string {
  const names = existsSync(folder) ? readdirSync(folder).filter(name => name.endsWith('.log')) : []

  return names.map(name => readFileSync(join(folder, name), 'utf8')).join('\n')
}

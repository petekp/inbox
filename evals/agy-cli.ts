import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { NO_KEYCHAIN_RULE } from './agy-keychain'

/** The agy program the evals run: `AGY_CLI_PATH`, or `agy` on `PATH`. */
export const agyCli = process.env.AGY_CLI_PATH || 'agy'

/** The command that starts agy with `args` under `NO_KEYCHAIN_RULE` alone. */
export const keptFromKeychain = (args: string[]): { command: string; args: string[] } => ({
  command: 'sandbox-exec',
  args: ['-p', `(version 1)(allow default)${NO_KEYCHAIN_RULE}`, agyCli, ...args],
})

/** The text of every log agy wrote in `folder`. */
export function agyLogText(folder: string): string {
  const names = existsSync(folder) ? readdirSync(folder).filter(name => name.endsWith('.log')) : []

  return names.map(name => readFileSync(join(folder, name), 'utf8')).join('\n')
}

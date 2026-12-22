/**
 * Standalone wrapper for regrading saved Status receipts. Prefer `./scripts/eval.sh --regrade status [--mode exact|migrate] <results.json>...`.
 *
 * Usage: node status-regrade.mjs [--mode exact|migrate] <results.json>...
 */
import { parseArgs } from 'node:util'

import { regradeStatus } from './regrade-status'
import type { RegradeMode } from './regrade-report'

let values: { mode?: string }
let positionals: string[]
try {
  ;({ values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: { mode: { type: 'string', default: 'exact' } },
  }))
} catch (error) {
  console.error(`not graded: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(2)
}
if (values.mode !== 'exact' && values.mode !== 'migrate') {
  console.error(`not graded: unknown --mode ${values.mode}. Use exact or migrate.`)
  process.exitCode = 2
} else {
  try {
    process.exitCode = await regradeStatus(positionals, values.mode as RegradeMode)
  } catch (error) {
    console.error(`not graded: ${error instanceof Error ? error.message : error}`)
    process.exitCode = 2
  }
}

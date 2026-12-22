/**
 * Unified offline regrader entrypoint invoked by `./scripts/eval.sh --regrade <model|agent|status> [--mode exact|migrate] <receipt...>`.
 * Runs with 0 live model calls and without auth, CLI, or preflight checks.
 */
import { parseArgs } from 'node:util'

import { regradeAgent } from './regrade-agent'
import { regradeModel } from './regrade-model'
import type { RegradeMode, RegradeSuite } from './regrade-report'
import { regradeStatus } from './regrade-status'

const ROOT = process.env.INBOX_EVAL_ROOT ?? process.cwd()

let values: { mode?: string }
let positionals: string[]
try {
  ;({ values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      mode: { type: 'string', default: 'exact' },
    },
  }))
} catch (error) {
  console.error(`not graded: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(2)
}

const [suite, ...paths] = positionals
const mode = values.mode
if (suite !== 'model' && suite !== 'agent' && suite !== 'status') {
  console.error('Usage: ./scripts/eval.sh --regrade <model|agent|status> [--mode exact|migrate] <receipt...>')
  process.exit(2)
}
if (mode !== 'exact' && mode !== 'migrate') {
  console.error(`Unknown --mode ${mode}. Use exact or migrate.`)
  process.exit(2)
}

try {
  const s = suite as RegradeSuite
  const m = mode as RegradeMode
  process.exitCode =
    s === 'model'
      ? regradeModel(paths, m, ROOT)
      : s === 'agent'
        ? regradeAgent(paths, m, ROOT)
        : await regradeStatus(paths, m)
} catch (error) {
  console.error(`not graded: ${error instanceof Error ? error.message : error}`)
  process.exitCode = 2
}

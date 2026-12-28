import { basename, resolve } from 'node:path'
import { missingCompilerTool } from './missing-tools'
import { appRoot, buildEnvironment } from './paths'
import { prepareClient } from './prepare-client'

const STALE_READ = 'analyze-read-after-assign'
const KNOWN_STALE_READ = `component App
  state saved = ""
  state shown = ""
  action save(value: string)
    saved = value
    shown = saved
  view
    button press=save("a")
      text shown
`

type Diagnostic = { id: string; severity: string; file: string; line: number; message: string }

function compile(source?: string): Diagnostic[] {
  const { stdout, stderr } = Bun.spawnSync(
    [
      process.execPath,
      resolve(appRoot, 'exact.mjs'),
      ...['contract', 'build', 'app.contract', '--json'],
      ...(source === undefined ? [] : ['--stdin']),
    ],
    { cwd: appRoot, env: buildEnvironment(), stdin: source === undefined ? 'ignore' : Buffer.from(source) },
  )
  try {
    return JSON.parse(stdout.toString())
  } catch {
    throw new Error(`The Exact compiler gave no list of warnings.\n${stderr}${stdout}`)
  }
}

async function findings(): Promise<string[]> {
  const known = compile(KNOWN_STALE_READ)
  if (!known.some(found => found.id === STALE_READ))
    return [
      `The Exact compiler did not report ${STALE_READ} on this script's known fault, so this check could miss one.`,
      ...known.map(found => `Known fault, line ${found.line}: ${found.message}`),
    ]
  await prepareClient()
  return compile()
    .filter(found => found.id === STALE_READ || found.severity === 'error')
    .map(found => `exact/${basename(found.file)}:${found.line} ${found.message}`)
}

const missing = await missingCompilerTool()
if (process.argv.includes('--missing')) {
  console.log(missing)
  process.exit(0)
}
const failures = missing ? [`Not checked: ${missing}`] : await findings()
for (const failure of failures) console.error(failure)
process.exit(failures.length > 0 ? 1 : 0)

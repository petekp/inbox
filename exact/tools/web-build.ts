import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { appRoot, buildRoot, command, sdkRoot } from './paths'
import { rewriteWebStyles } from './web-styles'

type ExactBuilds = {
  appSources: (appDir: string, dist: string) => { digest: string }
  buildFileCards: (dir: string) => { name: string; sha256: string; bytes: number }[]
  replaceBuild: (from: string, dist: string) => void
}

/** Exact refuses to drive a build whose files or sources differ from its record of them. */
async function recordRewrittenFiles(build: string, dist: string, exact: ExactBuilds): Promise<void> {
  const path = resolve(build, '.exact-build.json')
  const record = JSON.parse(await readFile(path, 'utf8'))
  record.files = exact.buildFileCards(build)
  record.sources = exact.appSources(appRoot, dist).digest
  await writeFile(path, `${JSON.stringify(record)}\n`)
}

/** Replaces the `--out` folder only once the new build has passed every check, so a failed build leaves the last one. */
export async function buildWeb(args: string[]): Promise<void> {
  const outAt = args.indexOf('--out') + 1
  const out = outAt > 0 ? args[outAt] : undefined
  if (!out) throw new Error('web-build needs --out <folder>')
  const dist = resolve(appRoot, out)
  const workFolder = await mkdtemp(resolve(buildRoot, 'web-build-'))
  try {
    const build = resolve(workFolder, 'web')
    await command([process.execPath, resolve(appRoot, 'exact.mjs'), ...args.with(outAt, build)])
    await rewriteWebStyles(build, appRoot)
    const exact: ExactBuilds = await import(resolve(sdkRoot, 'host/web/serve.mjs'))
    await recordRewrittenFiles(build, dist, exact)
    exact.replaceBuild(build, dist)
  } finally {
    await rm(workFolder, { recursive: true, force: true })
  }
  console.log(`Web build ready in ${dist}`)
}

import { existsSync, readdirSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { appRoot, buildRoot, command, sdkRoot, webDistRoot } from './paths'
import { rewriteWebMoves } from './web-moves'
import { rewriteWebStyles } from './web-styles'

const BUILD_RECORD = '.exact-build.json'

type ExactBuilds = {
  appSources: (appDir: string, dist: string) => { digest: string }
  buildFileCards: (dir: string) => { name: string; sha256: string; bytes: number }[]
  replaceBuild: (from: string, dist: string) => void
}

/** Exact refuses to drive a build whose files or sources differ from its record of them. */
async function recordRewrittenFiles(build: string, dist: string, exact: ExactBuilds): Promise<void> {
  const path = resolve(build, BUILD_RECORD)
  const record = JSON.parse(await readFile(path, 'utf8'))
  record.files = exact.buildFileCards(build)
  record.sources = exact.appSources(appRoot, dist).digest
  await writeFile(path, `${JSON.stringify(record)}\n`)
}

/** Exact checks the `--out` it is given, which is a work folder here, so the folder to replace is checked here. */
function checkedDist(out: string | undefined): string {
  if (!out || resolve(appRoot, out) !== webDistRoot)
    throw new Error(`web-build writes only to ${webDistRoot}: pass --out dist`)
  const holdsOtherFiles =
    existsSync(webDistRoot) && readdirSync(webDistRoot).length > 0 && !existsSync(resolve(webDistRoot, BUILD_RECORD))
  if (holdsOtherFiles) throw new Error(`${webDistRoot} holds files that are not a web build. Move them first.`)
  return webDistRoot
}

/** Replaces the `--out` folder only once the new build has passed every check, so a failed build leaves the last one. */
export async function buildWeb(args: string[]): Promise<void> {
  const outAt = args.indexOf('--out') + 1
  const dist = checkedDist(outAt > 0 ? args[outAt] : undefined)
  const serveModule = resolve(sdkRoot, 'host/web/serve.mjs')
  if (!existsSync(serveModule))
    throw new Error(`Exact is missing at ${sdkRoot}. Run \`bun run setup\` in exact/ first.`)
  await mkdir(buildRoot, { recursive: true })
  const workFolder = await mkdtemp(resolve(buildRoot, 'web-build-'))
  try {
    const build = resolve(workFolder, 'web')
    await command([process.execPath, resolve(appRoot, 'exact.mjs'), ...args.with(outAt, build)])
    await rewriteWebStyles(build, appRoot)
    await rewriteWebMoves(build)
    const exact: ExactBuilds = await import(serveModule)
    await recordRewrittenFiles(build, dist, exact)
    exact.replaceBuild(build, dist)
  } finally {
    await rm(workFolder, { recursive: true, force: true })
  }
  console.log(`Web build ready in ${dist}`)
}

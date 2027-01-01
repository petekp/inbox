import { readdir, stat } from 'node:fs/promises'
import { resolve } from 'node:path'

type WebDistStatus =
  | { status: 'ready'; indexFile: string }
  | { status: 'missing' }
  | { status: 'stale'; newerFile: string; indexFile: string }

/** Grace window for filesystem mtime ordering during a build. */
const MTIME_GRACE_MS = 1000

async function listSources(appDir: string, coreViewDir: string): Promise<{ path: string; label: string }[]> {
  const files: { path: string; label: string }[] = []
  const top = await readdir(appDir, { withFileTypes: true }).catch(() => [])
  for (const entry of top) {
    if (!entry.isFile()) continue
    const name = entry.name
    const isClientSource =
      name === 'app.json' ||
      (name.endsWith('.contract') && name !== 'motion.contract') ||
      (name.endsWith('.ts') && !name.endsWith('.d.ts'))
    if (isClientSource) files.push({ path: resolve(appDir, name), label: `exact/${name}` })
  }

  const toolsDir = resolve(appDir, 'tools')
  const tools = await readdir(toolsDir, { withFileTypes: true }).catch(() => [])
  for (const entry of tools) {
    if (!entry.isFile()) continue
    if (['prepare-client.ts', 'web-moves.ts', 'web-styles.ts'].includes(entry.name) || entry.name.endsWith('-rules.ts'))
      files.push({ path: resolve(toolsDir, entry.name), label: `exact/tools/${entry.name}` })
  }

  const assetsDir = resolve(appDir, 'assets')
  const assets = await readdir(assetsDir, { withFileTypes: true }).catch(() => [])
  for (const entry of assets) {
    if (entry.isFile()) files.push({ path: resolve(assetsDir, entry.name), label: `exact/assets/${entry.name}` })
  }

  const moduleDir = resolve(appDir, 'modules/web')
  const modules = await readdir(moduleDir, { withFileTypes: true }).catch(() => [])
  for (const entry of modules) {
    if (entry.isFile()) files.push({ path: resolve(moduleDir, entry.name), label: `exact/modules/web/${entry.name}` })
  }

  const coreView = await readdir(coreViewDir, { withFileTypes: true }).catch(() => [])
  for (const entry of coreView) {
    if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts'))
      files.push({ path: resolve(coreViewDir, entry.name), label: `core/view/${entry.name}` })
  }

  return files
}

/**
 * Checks once at helper startup whether the built Exact web bundle in `distDir` exists and is at least as new as the
 * client sources in `appDir` and `coreViewDir`.
 */
export async function webDistStatus(
  distDir: string,
  appDir: string,
  coreViewDir = resolve(appDir, '../core/view'),
): Promise<WebDistStatus> {
  const indexFile = resolve(distDir, 'index.html')
  let builtAt: number
  try {
    const info = await stat(indexFile)
    if (!info.isFile()) return { status: 'missing' }
    builtAt = info.mtimeMs
  } catch {
    return { status: 'missing' }
  }

  const sources = await listSources(appDir, coreViewDir)
  let newestAt = 0
  let newerFile = ''
  await Promise.all(
    sources.map(async source => {
      const info = await stat(source.path).catch(() => null)
      if (!info) return
      if (info.mtimeMs > newestAt) {
        newestAt = info.mtimeMs
        newerFile = source.label
      }
    }),
  )
  if (newestAt > builtAt + MTIME_GRACE_MS) return { status: 'stale', newerFile, indexFile }
  return { status: 'ready', indexFile }
}

function buildCommand(origin: string, isLocal: boolean): string {
  return isLocal ? 'bun run build:web' : `API_BASE_URL=${origin} bun run build:web`
}

export function webDistMissingMessage(origin: string, isLocal: boolean): string {
  return `The Exact web app is not built yet. From exact/, run:\n\n  ${buildCommand(origin, isLocal)}\n`
}

export function webDistStaleWarning(newerFile: string, origin: string, isLocal: boolean): string {
  return `Exact web bundle is older than ${newerFile}. Rebuild from exact/: ${buildCommand(origin, isLocal)}`
}

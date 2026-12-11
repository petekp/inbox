import { copyFile, mkdir, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { NEXT_BUILD_MARK } from '../../core/view/banners'
import { atomicWritePrivateFile } from '../../node-host/atomic-write'
import { hooksJson } from './hooks-registration'

declare const VERSION: string

/** Quotes `text` as one argument for `sh`, which expands nothing inside single quotes. */
const shellQuoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

/** The plugin's folder under an agy home. agy loads every plugin folder there. */
const pluginFolder = (home: string) => join(home, '.gemini', 'config', 'plugins', 'inbox')

/**
 * `install.mjs --home <folder>` copies the built programs into the agy home `<folder>` and writes the plugin's
 * manifest, hooks and MCP server. agy runs hooks and servers with their commands as written, so each holds this Node
 * and an absolute path. It changes no agy setting: the permission hook answers for the inbox tools.
 */
async function main() {
  const at = process.argv.indexOf('--home')
  const home = at === -1 ? undefined : process.argv[at + 1]
  if (!home) throw new Error('Name the agy home to install into: install.mjs --home <folder>')
  const root = pluginFolder(resolve(home))
  const built = dirname(fileURLToPath(import.meta.url))
  const dist = join(root, 'dist')
  await mkdir(dist, { recursive: true })
  // Each file is replaced by a rename, so a hook agy runs during an install finds the old file or the new one.
  for (const name of ['hook.mjs', 'approve.mjs', 'server.mjs', 'update.mjs', 'compare-page.html']) {
    const temporary = join(dist, `.${name}.${process.pid}.tmp`)
    await copyFile(join(built, name), temporary)
    await rename(temporary, join(dist, name))
  }
  // A build from the next branch carries the mark beside dist, and the version label reads it from the installed folder.
  await copyFile(join(dirname(built), NEXT_BUILD_MARK), join(root, NEXT_BUILD_MARK)).catch(() =>
    rm(join(root, NEXT_BUILD_MARK), { force: true }),
  )
  const node = (script: string) => `${shellQuoted(process.execPath)} ${shellQuoted(join(dist, script))}`
  const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`
  await atomicWritePrivateFile(join(root, 'plugin.json'), json({ name: 'inbox', version: VERSION }))
  await atomicWritePrivateFile(join(root, 'hooks.json'), json(hooksJson(node('hook.mjs'), node('approve.mjs'))))
  await atomicWritePrivateFile(
    join(root, 'mcp_config.json'),
    json({ mcpServers: { inbox: { command: process.execPath, args: [join(dist, 'server.mjs')] } } }),
  )
  console.log(`Installed inbox ${VERSION} for agy in ${root}`)
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})

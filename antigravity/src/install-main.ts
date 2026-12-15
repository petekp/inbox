import { copyFile, mkdir, rename, rm } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { NEXT_BUILD_MARK } from '../../core/view/banners'
import { atomicWritePrivateFile } from '../../node-host/atomic-write'
import { hooksJson } from './hooks-registration'

declare const VERSION: string
declare const NODE_MAJOR: number

/** Quotes `text` as one argument for `sh`, which expands nothing inside single quotes. */
const shellQuoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

/** The plugin's folder under an agy home. agy loads every plugin folder there. */
const pluginFolder = (home: string) => join(home, '.gemini', 'config', 'plugins', 'inbox')

/**
 * `install.mjs --home <folder>` copies the built programs into the agy home `<folder>` and writes the plugin's
 * manifest, hooks and MCP server. agy runs each hook and the server through `run-node.sh`, which runs the Node in
 * `dist/node-path`: this Node to begin with, and another on PATH once a version manager removed this one. It changes no
 * agy setting: the permission hook answers for the inbox tools.
 */
async function main() {
  const at = process.argv.indexOf('--home')
  const home = at === -1 ? undefined : process.argv[at + 1]
  if (!home) throw new Error('Name the agy home to install into: install.mjs --home <folder>')
  const major = Number(process.versions.node.split('.')[0])
  if (major < NODE_MAJOR)
    throw new Error(`The inbox for agy needs Node.js ${NODE_MAJOR} or later, and this is Node.js ${process.version}.`)
  const root = pluginFolder(resolve(home))
  const built = dirname(fileURLToPath(import.meta.url))
  const dist = join(root, 'dist')
  await mkdir(join(dist, 'herdr-mod'), { recursive: true })
  // Each file is replaced by a rename, so a hook agy runs during an install finds the old file or the new one.
  // The Herdr mod goes first, so a server that starts during an install finds the mod it carries.
  const files = ['herdr-mod/mod.json', 'herdr-mod/main.js', 'hook.mjs', 'approve.mjs', 'server.mjs', 'update.mjs']
  for (const name of [...files, 'run-node.sh', 'compare-page.html']) {
    const temporary = join(dist, dirname(name), `.${basename(name)}.${process.pid}.tmp`)
    await copyFile(join(built, name), temporary)
    await rename(temporary, join(dist, name))
  }
  await atomicWritePrivateFile(join(dist, 'node-path'), `${process.execPath}\n`)
  // A build from the next branch carries the mark beside dist, and the version label reads it from the installed folder.
  await copyFile(join(dirname(built), NEXT_BUILD_MARK), join(root, NEXT_BUILD_MARK)).catch(() =>
    rm(join(root, NEXT_BUILD_MARK), { force: true }),
  )
  const runNode = join(dist, 'run-node.sh')
  // agy runs a hook with `sh -c`, and `exec` keeps that shell from staying between agy and Node, as Debian's dash does.
  const command = (...args: string[]) => `exec ${['/bin/sh', runNode, ...args].map(shellQuoted).join(' ')}`
  const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`
  const hooks = hooksJson(command('--hook', join(dist, 'hook.mjs')), command(join(dist, 'approve.mjs')))
  await atomicWritePrivateFile(join(root, 'plugin.json'), json({ name: 'inbox', version: VERSION }))
  await atomicWritePrivateFile(join(root, 'hooks.json'), json(hooks))
  await atomicWritePrivateFile(
    join(root, 'mcp_config.json'),
    json({ mcpServers: { inbox: { command: '/bin/sh', args: [runNode, join(dist, 'server.mjs')] } } }),
  )
  console.log(`Installed inbox ${VERSION} for agy in ${root}`)
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})

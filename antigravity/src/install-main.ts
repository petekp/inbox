import { copyFile, mkdir, readFile, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { herdrAppHome } from '../../core/remote/herdr'
import { joinPath } from '../../core/domain/local-paths'
import { answerHerdrMod, herdrModNow, keepHerdrModCurrent, NEWER_ANSWER_TEXT } from '../../core/remote/herdr-install'
import { NEXT_BUILD_MARK } from '../../core/view/banners'
import { atomicWritePrivateFile } from '../../node-host/atomic-write'
import { startFiles } from '../../node-host/press-files'
import { hooksJson } from './hooks-registration'
import { copyBuilt } from './install-copy'

declare const VERSION: string
declare const NODE_MAJOR: number
declare const LOADER_BUILD: string

/** Quotes `text` as one argument for `sh`, which expands nothing inside single quotes. */
const shellQuoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

/** The plugin's folder under an agy home. agy loads every plugin folder there. */
const pluginFolder = (home: string) => join(home, '.gemini', 'config', 'plugins', 'inbox')

const FORCE_HERDR_MOD = '--herdr-mod'

/**
 * Installs or updates the inbox's mod in the Herdr app under `home`, and says what it did. agy shows the inbox only in
 * that mod, and agy cannot show the question other hosts ask, so running this installer is the person's yes. A no
 * that another host saved, or a mod the person removed after an install, stays unless `isForced`.
 */
async function installHerdrMod(home: string, bundledFolder: string, isForced: boolean): Promise<string> {
  const named = process.env.HERDR_APP_HOME
  const appHome = herdrAppHome({ HOME: home, HERDR_APP_HOME: named })
  if (appHome === null) throw new Error(`HERDR_APP_HOME must be an absolute path, not ${named}.`)
  const hasHerdrApp = (await startFiles.kind(joinPath(appHome, '.'))) !== null
  if (!hasHerdrApp)
    return `Found no Herdr app settings folder at ${appHome}. The inbox works natively in the Antigravity desktop app; for agy CLI in Herdr, open the Herdr app once and run this again.`
  const before = await herdrModNow(startFiles, appHome)
  // A yes saved over an installed mod would bring the mod back after the person removes it.
  const isYes = before.installed === 'missing' && (isForced || before.answer === null)
  const now = Date.now()
  const result = isYes
    ? await answerHerdrMod(startFiles, appHome, bundledFolder, true, now)
    : await keepHerdrModCurrent(startFiles, appHome, bundledFolder, now)
  const folder = join(appHome, 'mods', 'inbox')
  if (result.is === 'failed') throw new Error(result.text)
  if (result.is === 'installed') return `Installed the inbox mod in Herdr in ${folder}.`
  if (result.is === 'updated') return `Updated the inbox mod in Herdr in ${folder}.`
  const after = await herdrModNow(startFiles, appHome)
  if (after.installed === 'own') return `Left ${folder} alone: it holds a mod that is not the inbox's build.`
  if (after.installed === 'missing') {
    if (before.answer === 'newer') return NEWER_ANSWER_TEXT
    const why = before.answer === 'no' ? "you answered Don't install in another host" : 'it was removed'
    return `The inbox mod in Herdr is not installed, since ${why}. agy shows the inbox only there: run this again with ${FORCE_HERDR_MOD} to install it.`
  }

  return `The inbox mod in Herdr in ${folder} is current.`
}

/**
 * `install.mjs --home <folder> [--herdr-mod]` copies the built programs into the agy home `<folder>` and writes the
 * plugin's manifest, hooks and MCP server. agy runs each hook and the server through `run-node.sh`, which runs the Node
 * in `dist/node-path`: this Node to begin with, and another on PATH once a version manager removed this one. It changes
 * no agy setting: the permission hook answers for the inbox tools. It then installs or updates the inbox's mod in the
 * Herdr app under the same home.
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
  // A running Antigravity or agy keeps the `server.mjs` it started, which holds its loader's build from 0.11.0 on.
  const replacedServer = await readFile(join(dist, 'server.mjs'), 'utf8').catch(() => null)
  const isRestartNeeded = replacedServer !== null && !replacedServer.includes(LOADER_BUILD)
  await mkdir(root, { recursive: true })
  // A build from the next branch carries the mark beside dist, and the version label reads it from the installed folder.
  await copyFile(join(dirname(built), NEXT_BUILD_MARK), join(root, NEXT_BUILD_MARK)).catch(() =>
    rm(join(root, NEXT_BUILD_MARK), { force: true }),
  )
  await copyBuilt(built, dist)
  await atomicWritePrivateFile(join(dist, 'node-path'), `${process.execPath}\n`)
  const runNode = join(dist, 'run-node.sh')
  // agy runs a hook with `sh -c`, and `exec` keeps that shell from staying between agy and Node, as Debian's dash does.
  const command = (...args: string[]) => `exec ${['/bin/sh', runNode, ...args].map(shellQuoted).join(' ')}`
  const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`
  const hooks = hooksJson(command('--hook', join(dist, 'hook.mjs')), command('--approve', join(dist, 'approve.mjs')))
  await atomicWritePrivateFile(
    join(root, 'plugin.json'),
    json({
      name: 'inbox',
      displayName: 'Inbox',
      description: 'Questions, tasks, findings, PRs, and Status beside your Antigravity conversation.',
      version: VERSION,
      logo: 'assets/logo.svg',
    }),
  )
  await atomicWritePrivateFile(join(root, 'hooks.json'), json(hooks))
  await mkdir(join(root, 'assets'), { recursive: true })
  await copyFile(join(dist, 'assets', 'logo.svg'), join(root, 'assets', 'logo.svg'))
  // agy finds a plugin's skills in its root's `skills` folder.
  for (const skill of ['inbox', 'report']) {
    await mkdir(join(root, 'skills', skill), { recursive: true })
    await copyFile(join(dist, 'skills', skill, 'SKILL.md'), join(root, 'skills', skill, 'SKILL.md'))
  }
  // Before 0.11.0 the `inbox` skill was named `open`.
  for (const folder of [root, dist]) await rm(join(folder, 'skills', 'open'), { recursive: true, force: true })
  await atomicWritePrivateFile(
    join(root, 'mcp_config.json'),
    json({ mcpServers: { inbox: { command: '/bin/sh', args: [runNode, join(dist, 'server.mjs')] } } }),
  )
  console.log(`Installed inbox ${VERSION} for agy in ${root}`)
  if (isRestartNeeded)
    console.log(
      'Quit and reopen Antigravity, and each running agy, once. This update changes a part of the inbox that only a restart loads.',
    )
  console.log(await installHerdrMod(resolve(home), join(built, 'herdr-mod'), process.argv.includes(FORCE_HERDR_MOD)))
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})

// Bundles the agy host's four programs, with the shared modules they import, into plugin/dist:
// hook.mjs (every hook but the permission hook), approve.mjs (the permission hook), server.mjs (the MCP server's loader,
// which imports server-handler.mjs) and update.mjs (the inbox model's calls), and install.mjs, which copies them into an
// agy home. run-node.sh starts each program agy runs with a Node of NODE_MAJOR or later. plugin/dist is committed, since an install runs no build.
//
//   node build.mjs          writes plugin/dist, and removes a file there that the build no longer makes
//   node build.mjs --check  exits 1 when plugin/dist does not match the sources
//   node plugin/dist/install.mjs --home <agy home>
//
// The build copies the Herdr mod from herdr/mods/inbox, so build herdr/ first after a change to it.

import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import * as esbuild from 'esbuild'

import { buildMcpTab } from '../scripts/build-mcp-tab.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = dirname(here)
const dist = join(here, 'plugin', 'dist')
const isCheck = process.argv[2] === '--check'
const { version } = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'))
/** The oldest Node.js release the programs run on. */
const NODE_MAJOR = 22
const ENTRIES = {
  hook: 'src/hook-main.ts',
  approve: 'src/approve-main.ts',
  server: 'src/server-main.ts',
  'server-handler': 'src/server-handler.ts',
  update: 'src/update-main.ts',
  install: 'src/install-main.ts',
}

async function serverBuild() {
  const result = await esbuild.build({
    absWorkingDir: here,
    tsconfig: 'tsconfig.json',
    entryPoints: ['src/server-handler.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: `node${NODE_MAJOR}`,
    plugins: [
      {
        name: 'stub-tab',
        setup(build) {
          build.onLoad({ filter: /[/\\]tab-page\.ts$/ }, () => ({
            contents: "export const TAB_HTML = ''\n",
            loader: 'ts',
          }))
        },
      },
    ],
    metafile: true,
    write: false,
    logLevel: 'silent',
  })
  const hash = createHash('sha256')
  for (const path of Object.keys(result.metafile.inputs)
    .filter(p => !p.endsWith('tab.html'))
    .sort())
    hash.update(path).update(readFileSync(join(here, path)))
  hash.update(version)

  return hash.digest('hex').slice(0, 12)
}

/** A hash of the loader's code without its comments, so a server that runs an earlier loader can tell. */
async function loaderBuild() {
  const { outputFiles } = await esbuild.build({
    absWorkingDir: here,
    tsconfig: 'tsconfig.json',
    entryPoints: [ENTRIES.server],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: `node${NODE_MAJOR}`,
    minify: true,
    write: false,
  })

  return createHash('sha256').update(outputFiles[0].contents).digest('hex').slice(0, 12)
}

const build = await serverBuild()
const isDemoRecording = process.env.INBOX_DEMO_RECORDING === '1'
const isDemoButton = process.env.INBOX_DEMO_BUTTON === '1' || isDemoRecording
const tabHtml = await buildMcpTab({
  root,
  esbuild,
  host: 'antigravity',
  version,
  serverBuild: build,
  isDemoButton,
  isDemoRecording,
})

const programs = await esbuild.build({
  absWorkingDir: here,
  // The root tsconfig extends a file Claude Code writes, which a fresh clone lacks.
  tsconfig: 'tsconfig.json',
  entryPoints: Object.entries(ENTRIES).map(([out, src]) => ({ in: src, out })),
  outdir: 'plugin/dist',
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: `node${NODE_MAJOR}`,
  define: {
    VERSION: JSON.stringify(version),
    SERVER_BUILD: JSON.stringify(build),
    LOADER_BUILD: JSON.stringify(await loaderBuild()),
    NODE_MAJOR: String(NODE_MAJOR),
  },
  plugins: [
    {
      name: 'inline-tab',
      setup(build) {
        build.onLoad({ filter: /[/\\]tab-page\.ts$/ }, () => ({
          contents: `export const TAB_HTML = ${JSON.stringify(tabHtml)}\n`,
          loader: 'ts',
        }))
      },
    },
  ],
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  logLevel: 'warning',
  write: false,
})

/** The path under `folder` of each file in it. */
const filesIn = folder =>
  existsSync(folder)
    ? readdirSync(folder, { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile())
        .map(entry => relative(folder, join(entry.parentPath, entry.name)))
    : []

/** Each built file's bytes, by its path under plugin/dist. */
const built = new Map(programs.outputFiles.map(file => [relative(dist, file.path), Buffer.from(file.contents)]))
const addFolder = (folder, name) => {
  for (const file of filesIn(folder)) built.set(join(name, file), readFileSync(join(folder, file)))
}
built.set('compare-page.html', readFileSync(join(root, 'hooks', 'compare-page.html')))
const runNode = readFileSync(join(here, 'src', 'run-node.sh'), 'utf8').replaceAll('@NODE_MAJOR@', String(NODE_MAJOR))
built.set('run-node.sh', Buffer.from(runNode))
// install.mjs installs the Herdr mod from this copy, since agy shows the inbox only in it. It also copies it into the
// plugin, where the server keeps the mod current from it, as the other hosts do from theirs.
// It names the files, since the Herdr app writes its own type files beside the mod.
for (const file of ['main.js', 'mod.json'])
  built.set(join('herdr-mod', file), readFileSync(join(root, 'herdr', 'mods', 'inbox', file)))
// install.mjs copies the skills to the plugin's root, where agy's `/` menu lists each as `/inbox:<skill>`.
addFolder(join(here, 'skills'), 'skills')
// install.mjs copies assets/logo.svg to the plugin's root for plugin.json's "logo" field.
addFolder(join(here, 'assets'), 'assets')

const removed = filesIn(dist).filter(name => !built.has(name))
if (isCheck) {
  const isStale = ([name, bytes]) => !existsSync(join(dist, name)) || !readFileSync(join(dist, name)).equals(bytes)
  const stale = [...[...built].filter(isStale).map(([name]) => name), ...removed]
  if (stale.length > 0) {
    console.error(
      `Out of date in antigravity/plugin/dist: ${stale.join(', ')}. Run: npm --prefix antigravity run build`,
    )
    process.exit(1)
  }
} else {
  for (const name of removed) rmSync(join(dist, name))
  for (const [name, bytes] of built) {
    mkdirSync(dirname(join(dist, name)), { recursive: true })
    writeFileSync(join(dist, name), bytes)
  }
  // A checkout that follows next holds .next-build in its root, which Git ignores. The build carries it, and
  // install.mjs copies it.
  const checkoutMark = join(root, '.next-build')
  const builtMark = join(here, 'plugin', '.next-build')
  if (existsSync(checkoutMark)) copyFileSync(checkoutMark, builtMark)
  else rmSync(builtMark, { force: true })
  console.log(`Built antigravity/plugin/dist for inbox ${version}.`)
}

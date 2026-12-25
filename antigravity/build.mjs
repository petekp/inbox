// Bundles the agy host's four programs, with the shared modules they import, into plugin/dist:
// hook.mjs (every hook but the permission hook), approve.mjs (the permission hook), server.mjs (the MCP server) and
// update.mjs (the inbox model's calls), and install.mjs, which copies them into an agy home. run-node.sh starts each
// program agy runs with a Node of NODE_MAJOR or later.
//
//   node build.mjs
//   node plugin/dist/install.mjs --home <agy home>

import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import * as esbuild from 'esbuild'

import { buildMcpTab } from '../scripts/build-mcp-tab.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = dirname(here)
const { version } = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'))
/** The oldest Node.js release the programs run on. */
const NODE_MAJOR = 22
const ENTRIES = {
  hook: 'src/hook-main.ts',
  approve: 'src/approve-main.ts',
  server: 'src/server-main.ts',
  update: 'src/update-main.ts',
  install: 'src/install-main.ts',
}

async function serverBuild() {
  const result = await esbuild.build({
    absWorkingDir: here,
    tsconfig: 'tsconfig.json',
    entryPoints: ['src/server-main.ts'],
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

await esbuild.build({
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
  define: { VERSION: JSON.stringify(version), SERVER_BUILD: JSON.stringify(build), NODE_MAJOR: String(NODE_MAJOR) },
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
})
copyFileSync(join(here, '..', 'hooks', 'compare-page.html'), join(here, 'plugin', 'dist', 'compare-page.html'))
const runNode = readFileSync(join(here, 'src', 'run-node.sh'), 'utf8').replaceAll('@NODE_MAJOR@', String(NODE_MAJOR))
writeFileSync(join(here, 'plugin', 'dist', 'run-node.sh'), runNode)
// install.mjs installs the Herdr mod from this copy, since agy shows the inbox only in it. It also copies it into the
// plugin, where the server keeps the mod current from it, as the other hosts do from theirs.
cpSync(join(here, '..', 'herdr', 'mods', 'inbox'), join(here, 'plugin', 'dist', 'herdr-mod'), { recursive: true })
// install.mjs copies the skills to the plugin's root, where agy's `/` menu lists each as `/inbox:<skill>`.
cpSync(join(here, 'skills'), join(here, 'plugin', 'dist', 'skills'), { recursive: true })
// install.mjs copies assets/logo.svg to the plugin's root for plugin.json's "logo" field.
cpSync(join(here, 'assets'), join(here, 'plugin', 'dist', 'assets'), { recursive: true })
// A checkout that follows next holds .next-build in its root; the build carries it, and install.mjs copies it.
const checkoutMark = join(here, '..', '.next-build')
const builtMark = join(here, 'plugin', '.next-build')
if (existsSync(checkoutMark)) copyFileSync(checkoutMark, builtMark)
else rmSync(builtMark, { force: true })
console.log(`Built antigravity/plugin/dist for inbox ${version}.`)

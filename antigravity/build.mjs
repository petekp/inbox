// Bundles the agy host's four programs, with the shared modules they import, into plugin/dist:
// hook.mjs (every hook but the permission hook), approve.mjs (the permission hook), server.mjs (the MCP server) and
// update.mjs (the inbox model's calls), and install.mjs, which copies them into an agy home.
//
//   node build.mjs
//   node plugin/dist/install.mjs --home <agy home>

import { copyFileSync, cpSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import * as esbuild from 'esbuild'

const here = dirname(fileURLToPath(import.meta.url))
const { version } = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'))
const ENTRIES = {
  hook: 'src/hook-main.ts',
  approve: 'src/approve-main.ts',
  server: 'src/server-main.ts',
  update: 'src/update-main.ts',
  install: 'src/install-main.ts',
}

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
  target: 'node22',
  define: { VERSION: JSON.stringify(version) },
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  logLevel: 'warning',
})
copyFileSync(join(here, '..', 'hooks', 'compare-page.html'), join(here, 'plugin', 'dist', 'compare-page.html'))
// install.mjs installs the Herdr mod from this copy, since agy shows the inbox only in it.
cpSync(join(here, '..', 'herdr', 'mods', 'inbox'), join(here, 'plugin', 'dist', 'herdr-mod'), { recursive: true })
// A checkout that follows next holds .next-build in its root; the build carries it, and install.mjs copies it.
const checkoutMark = join(here, '..', '.next-build')
const builtMark = join(here, 'plugin', '.next-build')
if (existsSync(checkoutMark)) copyFileSync(checkoutMark, builtMark)
else rmSync(builtMark, { force: true })
console.log(`Built antigravity/plugin/dist for inbox ${version}.`)

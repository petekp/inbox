import { copyFile, mkdir, rename } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

/**
 * The built files the install copies into the plugin's `dist`. The Herdr mod goes first, so a server that starts during
 * an install finds the mod it carries. `server-handler.mjs` goes near the end: a running server loads it as soon as it changes, so
 * the files it uses are already there. `server.mjs` goes last, since it cannot start without the handler.
 */
export const BUILT_FILES = [
  'herdr-mod/mod.json',
  'herdr-mod/main.js',
  'hook.mjs',
  'approve.mjs',
  'update.mjs',
  'run-node.sh',
  'compare-page.html',
  'skills/inbox/SKILL.md',
  'skills/report/SKILL.md',
  'assets/logo.svg',
  'server-handler.mjs',
  'server.mjs',
] as const

/**
 * Copies `BUILT_FILES` from `built` into `dist`. Each file is replaced by a rename, so a hook agy runs during an install
 * finds the old file or the new one.
 */
export async function copyBuilt(built: string, dist: string): Promise<void> {
  await mkdir(join(dist, 'herdr-mod'), { recursive: true })
  await mkdir(join(dist, 'skills', 'inbox'), { recursive: true })
  await mkdir(join(dist, 'skills', 'report'), { recursive: true })
  await mkdir(join(dist, 'assets'), { recursive: true })
  for (const name of BUILT_FILES) {
    const temporary = join(dist, dirname(name), `.${basename(name)}.${process.pid}.tmp`)
    await copyFile(join(built, name), temporary)
    await rename(temporary, join(dist, name))
  }
}

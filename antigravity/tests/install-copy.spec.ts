import { expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { keepHerdrModCurrent } from '../../core/remote/herdr-install'
import { startFiles } from '../../node-host/press-files'
import { BUILT_FILES, copyBuilt } from '../src/install-copy'

const MOD_MAIN = '// Built by herdr/build.ts \n// Built at 2026-12-10T00:00:00.000Z. 3 characters follow.\n{}\n'

test("an install copies each program agy runs, and the Herdr mod the server's start installs from", async () => {
  const root = mkdtempSync(join(tmpdir(), 'inbox-agy-install-'))
  try {
    const built = join(root, 'built')
    for (const name of BUILT_FILES) {
      mkdirSync(dirname(join(built, name)), { recursive: true })
      writeFileSync(join(built, name), name === 'herdr-mod/main.js' ? MOD_MAIN : '{}\n')
    }
    const dist = join(root, 'dist')
    const appHome = join(root, 'herdr-app')
    mkdirSync(join(appHome, 'inbox'), { recursive: true })
    writeFileSync(join(appHome, 'inbox', 'herdr-mod.json'), JSON.stringify({ format: 1, answer: 'yes', at: 1 }))

    await copyBuilt(built, dist)

    for (const program of [
      'run-node.sh',
      'hook.mjs',
      'approve.mjs',
      'server.mjs',
      'server-handler.mjs',
      'update.mjs',
      'assets/logo.svg',
      'skills/report/SKILL.md',
    ])
      expect(existsSync(join(dist, program))).toBe(true)
    expect(await keepHerdrModCurrent(startFiles, appHome, join(dist, 'herdr-mod'), Date.now())).toMatchObject({
      is: 'installed',
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

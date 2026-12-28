import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { filesUnder } from './imports.mjs'

const SOURCE_DIRS = ['core', 'hooks', 'codex/src', 'omp/src', 'herdr/src', 'antigravity/src', 'exact/bridge']
const OTHER_CHEVRONS = /[▸▾▴▿▹⌄˅]/

function exactTopTsFiles(root) {
  if (!existsSync(join(root, 'exact'))) return []
  return readdirSync(join(root, 'exact'), { withFileTypes: true }).flatMap(entry =>
    entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [`exact/${entry.name}`] : [],
  )
}

/** Every fold draws one chevron, so a source file names no other disclosure glyph. `core/view/fold-chevron.ts` owns the text looks' glyphs. */
export function checkChevrons(root, errors) {
  const files = [
    ...SOURCE_DIRS.filter(dir => existsSync(join(root, dir))).flatMap(dir =>
      filesUnder(root, dir).filter(path => /\.tsx?$/.test(path) && !path.endsWith('.d.ts')),
    ),
    ...exactTopTsFiles(root),
  ]
  for (const path of files)
    readFileSync(join(root, path), 'utf8')
      .split('\n')
      .forEach((line, n) => {
        if (OTHER_CHEVRONS.test(line))
          errors.push(
            `${path}:${n + 1} draws a disclosure glyph. Folds draw \`foldGlyph\` in the text looks and the chevron icon elsewhere.`,
          )
      })
}

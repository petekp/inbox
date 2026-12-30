import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const paths = [
  'core',
  'hooks',
  'codex/src',
  'herdr/src',
  'omp/src',
  'node-host',
  '.claude-plugin/plugin.json',
  'tools/inbox-ui-studio/src',
  'tools/inbox-ui-studio/desktop/Pane.swift',
  'tools/inbox-ui-studio/desktop/capture.py',
  'tools/inbox-ui-studio/preview',
  'tools/inbox-ui-studio/stills',
  'tools/inbox-ui-studio/*.mjs',
  'tools/inbox-ui-studio/settings.json',
  'tools/inbox-ui-studio/package*.json',
  'tools/videos/public/fonts',
  'package-lock.json',
]

export function revision(root, plugin) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' })
  const commit = git('rev-parse', 'HEAD').trim()
  const files = git('ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...paths)
  const hash = createHash('sha256')
  for (const path of files.split('\0').filter(Boolean).sort()) {
    if (!/\.(tsx?|jsx?|mjs|html|json|css|swift|py|txt|woff2|png)$/.test(path)) continue
    const file = join(root, path)
    const info = lstatSync(file, { throwIfNoEntry: false })
    if (!info) continue
    if (!info.isFile()) throw Error('Expected a regular source file at ' + path)
    const bytes = readFileSync(file)
    const modSource = /^(core|hooks)\/.*\.tsx?$/.test(path)
    const resource = ['hooks/hooks.json', 'hooks/compare-page.html', '.claude-plugin/plugin.json'].includes(path)
    if (modSource || resource) plugin?.set(path, bytes)
    hash.update(path + '\0' + bytes.length + '\0').update(bytes)
  }
  return commit + ':' + hash.digest('hex')
}

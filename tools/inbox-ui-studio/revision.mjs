import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const clientPaths = [
  'core',
  'hooks',
  'codex/src',
  'herdr/src',
  'omp/src',
  'node-host',
  '.claude-plugin/plugin.json',
  'package-lock.json',
]
const studioPaths = [
  'tools/inbox-ui-studio/src',
  'tools/inbox-ui-studio/desktop/Pane.swift',
  'tools/inbox-ui-studio/desktop/capture.py',
  'tools/inbox-ui-studio/preview',
  'tools/inbox-ui-studio/stills',
  'tools/inbox-ui-studio/*.mjs',
  'tools/inbox-ui-studio/settings.json',
  'tools/inbox-ui-studio/package*.json',
  'tools/videos/public/fonts',
]

export const checkout = join(import.meta.dir, '../..')

export function revision(root, plugin, ref) {
  const git = (...args) => execFileSync('git', args, { cwd: checkout, encoding: 'utf8' }).split('\0').filter(Boolean)
  const commit = ref ?? execFileSync('git', ['rev-parse', 'HEAD'], { cwd: checkout, encoding: 'utf8' }).trim()
  const local = paths => git('ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...paths)
  const clientFiles = ref ? git('ls-tree', '-rz', '--name-only', ref, '--', ...clientPaths) : local(clientPaths)
  const files = [...clientFiles, ...local(studioPaths)]
  const hash = createHash('sha256')
  for (const path of files.sort()) {
    if (!/\.(tsx?|jsx?|mjs|html|json|css|swift|py|txt|woff2|png)$/.test(path)) continue
    const file = join(path.startsWith('tools/') ? checkout : root, path)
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

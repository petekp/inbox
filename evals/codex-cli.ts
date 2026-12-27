import { accessSync, constants, existsSync, realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

import { programPath } from './agent-path'

const APP_CLI = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex'

function isExecutableFile(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return statSync(path).isFile()
  } catch {
    return false
  }
}

function nativeCodexCli(cli: string): string {
  if (process.platform !== 'darwin') return cli
  const cpu = process.arch === 'arm64' ? 'aarch64' : process.arch === 'x64' ? 'x86_64' : null
  if (!cpu) return cli

  let launcher: string
  try {
    launcher = realpathSync(programPath(cli))
  } catch {
    return cli
  }
  const isNpmLauncher = launcher.endsWith('/@openai/codex/bin/codex.js') && isExecutableFile(launcher)
  if (!isNpmLauncher) return cli

  let root: string
  try {
    const manifest = createRequire(launcher).resolve(`@openai/codex-darwin-${process.arch}/package.json`)
    root = dirname(manifest)
  } catch {
    root = dirname(dirname(launcher))
  }

  const vendor = join(root, 'vendor', `${cpu}-apple-darwin`)
  return [join(vendor, 'bin', 'codex'), join(vendor, 'codex', 'codex')].find(isExecutableFile) ?? cli
}

export const codexCli = nativeCodexCli(process.env.CODEX_CLI_PATH || (existsSync(APP_CLI) ? APP_CLI : 'codex'))

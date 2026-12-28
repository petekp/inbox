import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { appRoot, buildEnvironment, sdkRoot } from './paths'

type RustTools = { rustMissing: (env: NodeJS.ProcessEnv) => boolean }

export async function missingCompilerTool(): Promise<string> {
  if (!existsSync(resolve(sdkRoot, 'scripts/agent-launch.mjs')))
    return 'the Exact framework is not installed here. Set it up once: bun run --cwd exact setup'
  if (!existsSync(resolve(appRoot, 'node_modules/@exact')))
    return 'the packages of exact/ are not installed here. Install them: bun install --cwd exact --frozen-lockfile'
  if (!['playwright-core', 'rolldown'].every(name => existsSync(resolve(sdkRoot, 'node_modules', name))))
    return `the packages of the Exact framework are not installed here. Install them: bun install --cwd ${sdkRoot} --frozen-lockfile`
  const { rustMissing }: RustTools = await import(resolve(sdkRoot, 'scripts/tools.mjs'))
  if (rustMissing(buildEnvironment()))
    return 'the Rust 1.99.1 toolchain is not installed here. Install it: rustup toolchain install 1.99.1 --profile minimal'
  return ''
}

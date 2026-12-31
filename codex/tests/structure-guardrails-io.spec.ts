import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { fixture } from './structure-fixtures'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

const CORE_TSCONFIG = JSON.stringify({
  compilerOptions: {
    target: 'es2023',
    lib: ['es2023'],
    module: 'esnext',
    moduleResolution: 'bundler',
    strict: true,
    noEmit: true,
  },
  include: ['core/**/*.ts', 'node-host/**/*.ts'],
})

test('io-and-shell catches spreads, as const, computed keys, dynamic SpawnOptions, and allows override to false', t => {
  const f = fixture(t)
  f.write('tsconfig.core.json', CORE_TSCONFIG)
  f.write(
    'core/domain/shell-spreads.ts',
    `import { spawn } from 'node:child_process'
type SpawnOpts = { shell?: boolean | string }

export function bad(dyn: SpawnOpts): void {
  const on = { shell: true } as const
  spawn('echo', [], { ...on })
  spawn('echo', [], { ['shell']: true })
  spawn('echo', [], { ...dyn })
}

export function good(): void {
  const on = { shell: true } as const
  const off = { shell: false } as const
  spawn('echo', [], { ...on, ...off })
}
`,
  )
  const result = f.check()
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.equal((result.stdout.match(/passes `shell: true`/g) ?? []).length, 2, result.stdout)
  assert.equal((result.stdout.match(/passes `shell` option/g) ?? []).length, 1, result.stdout)
  assert.ok(!result.stdout.includes('shell-spreads.ts:14'), result.stdout)
})

test('io-and-shell rejects mutated const wx objects and computed key overrides while allowing immutable wx', t => {
  const f = fixture(t)
  f.write('tsconfig.core.json', CORE_TSCONFIG)
  f.write(
    'core/domain/wx-mutate.ts',
    `import { writeFileSync } from 'node:fs'

export function badMutated(): void {
  const opts = { flag: 'wx' }
  opts.flag = 'w'
  writeFileSync('/tmp/a', 'x', opts)
}

export function badComputed(): void {
  writeFileSync('/tmp/b', 'x', { flag: 'wx', ['flag']: 'w' })
}

export function good(): void {
  const ok = { flag: 'wx' } as const
  writeFileSync('/tmp/c', 'x', ok)
}
`,
  )
  const result = f.check()
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.equal((result.stdout.match(/calls `writeFileSync\(\)` directly/g) ?? []).length, 2, result.stdout)
})

test('io-and-shell resolves identifiers by symbol identity across shadowed parameters', t => {
  const f = fixture(t)
  f.write('tsconfig.core.json', CORE_TSCONFIG)
  f.write(
    'core/domain/shadow-check.ts',
    `import cp from 'node:child_process'
import { writeFileSync } from 'node:fs'

const opts = { flag: 'wx' } as const
const execSync = cp.execSync

export function badWrite(opts: { flag?: string }): void {
  writeFileSync('/tmp/a', 'x', opts)
}

export function goodParam(fn: (execSync: () => void) => void): void {
  fn(() => undefined)
}

export function realExec(): void {
  execSync('echo hi')
}
`,
  )
  const result = f.check()
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.equal((result.stdout.match(/calls `writeFileSync\(\)` directly/g) ?? []).length, 1, result.stdout)
  assert.equal((result.stdout.match(/calls `execSync\(\)`/g) ?? []).length, 1, result.stdout)
})

test('io-and-shell catches dynamic import() bindings for child_process and fs/promises', t => {
  const f = fixture(t)
  f.write('tsconfig.core.json', CORE_TSCONFIG)
  f.write(
    'core/domain/dyn-import.ts',
    `export async function bad(): Promise<void> {
  const { execSync } = await import('node:child_process')
  execSync('echo hi')
  const { writeFile } = await import('node:fs/promises')
  await writeFile('/tmp/a', 'x')
}
`,
  )
  const result = f.check()
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.ok(result.stdout.includes('calls `execSync()`'), result.stdout)
  assert.ok(result.stdout.includes('calls `writeFile()` directly'), result.stdout)
})

test('io-and-shell reads each object of a diamond of spreads once and handles cyclic spreads', t => {
  const f = fixture(t)
  f.write('tsconfig.core.json', CORE_TSCONFIG)
  const levels = ['const o0 = { shell: false } as const']
  for (let i = 1; i <= 15; i++) {
    levels.push(`const o${i} = { ...o${i - 1}, ...o${i - 1} } as const`)
  }
  f.write(
    'core/domain/diamond.ts',
    `import { spawn } from 'node:child_process'
${levels.join('\n')}
const self: Record<string, unknown> = { ...self }
export function run(): void {
  spawn('echo', [], o15)
  spawn('echo', [], self)
}
`,
  )
  const counter = f.write(
    'codex/count-lookups.mjs',
    `import { Checker } from 'typescript/unstable/sync'
const lookUp = Checker.prototype.getSymbolAtLocation
let count = 0
Checker.prototype.getSymbolAtLocation = function (node) {
  if (node.text === 'o0') count++
  return lookUp.call(this, node)
}
process.on('exit', () => console.log('o0 looked up ' + count + ' times'))
`,
  )
  const result = f.check({ nodeArgs: ['--import', counter] })
  const lookups = Number(result.stdout.match(/o0 looked up (\d+) times/)?.[1])
  assert.ok(lookups > 0 && lookups < 100, `o0 looked up ${lookups} times`)
  assert.ok(!result.stderr.includes('Maximum call stack'), result.stderr)
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.equal((result.stdout.match(/passes `shell` option/g) ?? []).length, 1, result.stdout)
})

test('check-tick-waits stale-entry check fires on deleted exempted files in full-repo mode', t => {
  const dir = mkdtempSync(join(tmpdir(), 'inbox-tick-stale-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, 'scripts'), { recursive: true })
  cpSync(join(ROOT, 'scripts/check-tick-waits.mjs'), join(dir, 'scripts/check-tick-waits.mjs'))
  mkdirSync(join(dir, 'codex/tests'), { recursive: true })
  mkdirSync(join(dir, 'omp/tests'), { recursive: true })
  mkdirSync(join(dir, 'antigravity/tests'), { recursive: true })
  const result = spawnSync(process.execPath, [join(dir, 'scripts/check-tick-waits.mjs')], {
    cwd: dir,
    encoding: 'utf8',
  })
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.ok(result.stderr.includes('matched no tick-wait hit; remove stale entry'), result.stderr)
})

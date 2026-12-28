import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { tempDir } from './helpers'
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

test('type-safety resolves named const and finite-union cases inside exhaustive switch checking', t => {
  const f = fixture(t)
  f.write('tsconfig.core.json', CORE_TSCONFIG)
  f.write(
    'core/domain/switch-check.ts',
    `type Mode = 'a' | 'b' | 'c'
const A = 'a' as const

export function badLiteral(mode: Mode): number {
  switch (mode) {
    case 'a':
      return 1
    case 'b':
      return 2
  }
  return 0
}

export function badConst(mode: Mode): number {
  switch (mode) {
    case A:
      return 1
    case 'b':
      return 2
  }
  return 0
}

export function badUnionCase(mode: Mode, key: 'a' | 'b'): number {
  switch (mode) {
    case key:
      return 1
  }
  return 0
}

export function good(mode: Mode): number {
  switch (mode) {
    case A:
      return 1
    case ('b'):
      return 2
    case 'c':
      return 3
  }
}
`,
  )
  const result = f.check()
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.equal((result.stdout.match(/non-exhaustive switch missing: "c"/g) ?? []).length, 3, result.stdout)
})

test('error-handling loads tsconfig.core.json rather than falling back to tsconfig.json', t => {
  const f = fixture(t)
  f.write(
    'tsconfig.json',
    JSON.stringify({
      compilerOptions: { module: 'esnext', moduleResolution: 'bundler', allowJs: false },
      include: ['core'],
    }),
  )
  f.write('tsconfig.core.json', CORE_TSCONFIG)
  f.write(
    'node-host/core-only.ts',
    `async function save(): Promise<void> {}
export function run(): void {
  save()
}
`,
  )
  const result = f.check()
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.ok(result.stdout.includes('node-host/core-only.ts:3 drops a Promise'), result.stdout)
})

test('error-handling catches PromiseLike, custom thenables, unhandled chains, comma, and void callbacks', t => {
  const f = fixture(t)
  f.write('tsconfig.core.json', CORE_TSCONFIG)
  f.write(
    'core/domain/promise-check.ts',
    `async function work(): Promise<void> {}
declare function likeWork(): PromiseLike<void>
declare function customThenable(): { then(cb: () => void): void }
declare function nonThenable(): { then(text: string): void }
function cleanup(): void {}
function report(_err: unknown): void {}

export async function sample(ready: boolean, ids: string[]): Promise<void> {
  work()
  likeWork()
  customThenable()
  work().finally(cleanup)
  work().catch()
  work().then(cleanup, undefined)
  ids.forEach(_id => work())
  work(), cleanup()
  ready && work().catch(report)
  nonThenable()
  await work()
  await work().finally(cleanup)
  void work()
  work().catch(report)
  work().finally(cleanup).catch(report)
  const m = new Map<string, Promise<void>>()
  m.set('k', work())
}
`,
  )
  const result = f.check()
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.equal((result.stdout.match(/drops a Promise/g) ?? []).length, 8, result.stdout)
})

test('tool-descriptions checks DESKTOP_TOOLS in addition to HERDR_TOOLS', t => {
  const f = fixture(t)
  f.write(
    'core/domain/model-text.ts',
    'export const MAX_TOOL_DESCRIPTION = 100\nexport const CLAUDE_CODE = {}\nexport const guidedCloseDescription = (_h: unknown, d: string) => d\n',
  )
  f.write('core/runtime/tools.ts', 'export const agentTools = () => [{ name: "record", description: "ok" }]\n')
  f.write('codex/src/server-tools.ts', 'export const TOOLS = [{ name: "record", description: "ok" }]\n')
  f.write('omp/src/texts.ts', 'export const OMP = {}\n')
  f.write(
    'antigravity/src/server-tools.ts',
    `export const HERDR_TOOLS = [{ name: 'record', description: 'short' }]
export const DESKTOP_TOOLS = [{ name: 'inbox_view', description: '${'x'.repeat(120)}' }]
`,
  )
  const result = f.check()
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.ok(
    result.stdout.includes("Antigravity (Desktop)'s inbox_view tool description is 120 characters"),
    result.stdout,
  )
})

test('check-tick-waits enforces exact match and count on Antigravity exemptions', t => {
  const dir = tempDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const agyTests = join(dir, 'antigravity/tests')
  mkdirSync(agyTests, { recursive: true })
  const original = readFileSync(join(ROOT, 'antigravity/tests/reload.spec.ts'), 'utf8')
  const permitted = 'while (!s.server.isIdle() && performance.now() < startupDeadline) await Bun.sleep(5)'
  writeFileSync(join(agyTests, 'reload.spec.ts'), original)
  const ok = spawnSync(process.execPath, [join(ROOT, 'scripts/check-tick-waits.mjs'), dir], { encoding: 'utf8' })
  assert.equal(ok.status, 0, ok.stdout + ok.stderr)

  writeFileSync(
    join(agyTests, 'reload.spec.ts'),
    `${original}\nasync function dup(s: any, startupDeadline: number) {\n  ${permitted}\n  ${permitted}\n}\n`,
  )
  const dup = spawnSync(process.execPath, [join(ROOT, 'scripts/check-tick-waits.mjs'), dir], { encoding: 'utf8' })
  assert.equal(dup.status, 1, dup.stdout + dup.stderr)
  assert.ok(dup.stderr.includes('exceeds ALLOWED'), dup.stderr)

  writeFileSync(
    join(agyTests, 'reload.spec.ts'),
    `${original}\nasync function extra() {\n  for (let i = 0; i < 1; i++) { ${permitted} }\n}\n`,
  )
  const modified = spawnSync(process.execPath, [join(ROOT, 'scripts/check-tick-waits.mjs'), dir], { encoding: 'utf8' })
  assert.equal(modified.status, 1, modified.stdout + modified.stderr)
  assert.ok(modified.stderr.includes('antigravity/tests/reload.spec.ts'), modified.stderr)
})

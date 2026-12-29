import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zstdCompressSync } from 'node:zlib'

import type { HookDeps } from '../src/hook-deps'
import type { HookInput } from '../src/hook-input'
import type { Run } from '../../core/domain/gh'
import { PARTS_STATUS_SYSTEM } from '../../core/domain/status-prompt'
import type { Ask } from '../../core/runtime/session-host'

const madeDirs: string[] = []

process.on('exit', () => {
  for (const dir of madeDirs) rmSync(dir, { recursive: true, force: true })
})

export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'inbox-codex-'))
  madeDirs.push(dir)

  return dir
}

export function ranHere([command = '', ...args]: string[]) {
  const r = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 })

  return { code: r.status ?? -1, stdout: r.stdout, stderr: r.stderr }
}

export function fakeRunner(answer: (args: string[]) => { code: number; stdout: string; stderr: string }) {
  const calls: string[][] = []
  const exec: Run = args => {
    calls.push(args)
    return Promise.resolve(answer(args))
  }

  return { exec, calls }
}

export function hookDeps(dir: string, now = () => 1000): HookDeps & { updates: string[]; refreshes: string[] } {
  const updates: string[] = []
  const refreshes: string[] = []

  return {
    dir,
    env: { CODEX_CLI_PATH: '/apps/codex' },
    now,
    startUpdate: id => updates.push(id),
    startStatusRefresh: id => refreshes.push(id),
    run: async () => ({ code: 1, stdout: '', stderr: 'not in Herdr' }),
    parentPid: 2,
    updates,
    refreshes,
  }
}

export function turnRow(type: 'task_started' | 'task_complete' | 'turn_aborted', turnId: string): string {
  return JSON.stringify({ type: 'event_msg', payload: { type, turn_id: turnId } })
}

let emptyTranscript: string | undefined

export function input(event: string, fields: Partial<HookInput> = {}): HookInput {
  emptyTranscript ??= join(tempDir(), 'rollout.jsonl')
  return { hook_event_name: event, session_id: 's1', transcript_path: emptyTranscript, ...fields }
}

export const ROLLOUT_FIXTURE = join(dirname(fileURLToPath(import.meta.url)), '..', 'tests', 'fixtures', 'rollout.jsonl')

export function rolloutCopy(): string {
  const path = join(tempDir(), 'rollout.jsonl')
  copyFileSync(ROLLOUT_FIXTURE, path)

  return path
}

export function rolloutAt(
  home: string,
  threadId: string,
  meta: Record<string, unknown> = {},
  { day = '2026/10/20', ext = 'jsonl', rolloutId }: { day?: string; ext?: string; rolloutId?: string } = {},
): string {
  const [first = '', ...rest] = readFileSync(ROLLOUT_FIXTURE, 'utf8').split('\n')
  const row = JSON.parse(first)
  const payload = { ...row.payload, id: threadId, originator: 'Codex Desktop', source: 'vscode', ...meta }
  const folder = join(home, 'sessions', day)
  mkdirSync(folder, { recursive: true })
  const path = join(
    folder,
    `rollout-${day.replaceAll('/', '-')}T05-01-10-${threadId}${rolloutId ? `_${rolloutId}` : ''}.${ext}`,
  )
  const text = [JSON.stringify({ ...row, payload }), ...rest].join('\n')
  writeFileSync(path, ext === 'jsonl.zst' ? zstdCompressSync(text) : text)

  return path
}

export function movedRollout(path: string, home: string, folder: 'archived_sessions' | `sessions/${string}`): string {
  const to = join(home, folder, basename(path))
  mkdirSync(dirname(to), { recursive: true })
  renameSync(path, to)

  return to
}

export function ledgerOnly(ask: (prompt: string) => Promise<string | null>): Ask {
  return (prompt, system) => (system === PARTS_STATUS_SYSTEM ? Promise.resolve('NO CHANGE') : ask(prompt))
}

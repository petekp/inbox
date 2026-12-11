import { execFile } from 'node:child_process'
import type { ExecFileException } from 'node:child_process'

import { TIMED_OUT_CODE, UNSTARTABLE_CODE } from '../core/domain/gh'
import type { Run } from '../core/domain/gh'

/** A `Run` that also writes `input` to the command's stdin, and ends the command when `signal` aborts. */
export type RunWithInput = (
  args: string[],
  opts: Parameters<Run>[1] & { input?: string; signal?: AbortSignal },
) => ReturnType<Run>

/**
 * Runs a command, never throwing: a command still running at `timeoutMs` ends with code -2, and one that can't start
 * or is ended by a signal with code -1. A command that can't start gives its error's message as `stderr`.
 */
export const run: RunWithInput = (args, { cwd, timeoutMs, env, input, signal }) =>
  new Promise(resolve => {
    const [file = '', ...rest] = args
    try {
      const child = execFile(
        file,
        rest,
        {
          cwd,
          env: { ...process.env, ...env },
          timeout: timeoutMs,
          maxBuffer: 32 * 1024 * 1024,
          encoding: 'utf8',
          signal,
        },
        (err, stdout, stderr) => {
          const signal = err?.killed ? undefined : (err?.signal ?? undefined)
          const errorCode = typeof err?.code === 'string' ? err.code : undefined
          const error = errorCode && !stderr ? err!.message : String(stderr)
          resolve({
            code: exitCodeOf(err),
            stdout: String(stdout),
            stderr: error,
            ...(signal ? { signal } : {}),
            ...(errorCode ? { errorCode } : {}),
          })
        },
      )
      // A command that exits before reading all its input fails the write with EPIPE, which Node throws when nothing listens.
      child.stdin?.on('error', () => {})
      child.stdin?.end(input)
    } catch (err) {
      // execFile throws, instead of calling back, for an argument it rejects, such as one holding a NUL byte.
      const errorCode = (err as { code?: unknown }).code
      resolve({
        code: UNSTARTABLE_CODE,
        stdout: '',
        stderr: err instanceof Error ? err.message : String(err),
        ...(typeof errorCode === 'string' ? { errorCode } : {}),
      })
    }
  })

/** execFile sets `killed` when the timeout ended the command. An output overflow sets a string `code` instead. */
function exitCodeOf(err: ExecFileException | null): number {
  if (!err) return 0
  if (err.killed) return TIMED_OUT_CODE

  return typeof err.code === 'number' ? err.code : UNSTARTABLE_CODE
}

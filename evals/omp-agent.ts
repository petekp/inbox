import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

import type { Case, Outcome } from './agent-checks'
import {
  assertOmpSawNoHarness,
  assertOmpUsedOnlyProbe,
  assertOnlyOmpProbe,
  exec,
  ompClaudeToken,
  ompSandboxProfile,
  PROBE,
  TIMEOUT_MS,
} from './agent-cli'
import { programPath } from './agent-path'
import { writeSkill } from './agent-skill'
import { callsStreamMismatch } from './eval-calls-check'
import { IsolationError } from './eval-errors'
import { isAuthOrQuotaError, parseStrictJsonl } from './eval-isolation'

/** omp's print mode with only its `bash` tool and none of its sessions, extensions or rules, and no skills unless `hasSkill`. */
const ompFlags = (model: string, hasSkill: boolean): string[] => [
  '-p',
  '--mode',
  'json',
  '--no-session',
  '--no-extensions',
  '--tools=bash',
  '--approval-mode=yolo',
  '--no-lsp',
  ...(hasSkill ? [] : ['--no-skills']),
  '--no-rules',
  '--no-title',
  '--model',
  model,
]

type RunFolder = {
  dir: string
  work: string
  path: string | undefined
  state: string
  finalState?: string
  log: string
}

/**
 * Runs omp in print mode with its `bash` tool and the probe extension, in a fresh HOME that holds nothing of the
 * person's omp config. Like Codex, it has a shell that can write only in the case's folder and reach no local server.
 * The sign-in token reaches omp through the environment of this one command.
 */
export async function ompIn(
  c: Case,
  s: RunFolder & { calls: () => Outcome['calls'] },
  opts: { model: string; isGuided: boolean; probe: string },
): Promise<Outcome> {
  const signIn = await ompClaudeToken()
  if (signIn.error) return { reply: '', calls: s.calls(), error: signIn.error, model: null, raw: '' }
  const home = join(s.dir, 'omp-home')
  const tmp = join(s.dir, 'tmp')
  mkdirSync(home)
  if (c.skill) writeSkill('omp', join(home, '.omp', 'agent', 'skills', 'inbox-report'))
  mkdirSync(tmp, { recursive: true })
  const toolsFile = join(s.dir, 'tools.json')
  const ompBin = programPath('omp')
  const r = await exec(
    [
      'sandbox-exec',
      '-p',
      ompSandboxProfile(s.dir, ompBin),
      ompBin,
      ...ompFlags(opts.model, c.skill === true),
      '-e',
      opts.probe,
      c.prompt,
    ],
    {
      cwd: s.work,
      env: {
        PATH: s.path,
        HOME: home,
        TMPDIR: tmp,
        ANTHROPIC_OAUTH_TOKEN: signIn.token,
        INBOX_EVAL_STATE: s.state,
        INBOX_EVAL_LOG: s.log,
        INBOX_EVAL_TOOLS: toolsFile,
        ...(s.finalState ? { INBOX_EVAL_FINAL_STATE: s.finalState } : {}),
        ...(opts.isGuided ? {} : { INBOX_EVAL_NO_GUIDANCE: '1' }),
      },
    },
  )
  const { events, invalid } = parseStrictJsonl(r.stdout)
  if (!existsSync(toolsFile) && r.code !== 0) {
    const why = r.code === -1 ? `timed out after ${TIMEOUT_MS / 1000}s or was killed` : `exited ${r.code}`
    const error = `omp ${why} before it listed its tools: ${r.stderr.slice(0, 300)}`
    return {
      reply: '',
      calls: s.calls(),
      error,
      ...(isAuthOrQuotaError(r.stderr) ? { isOutage: true } : {}),
      model: null,
      raw: r.stdout,
    }
  }
  if (!existsSync(toolsFile))
    return { reply: '', calls: s.calls(), error: 'omp did not load the probe extension', model: null, raw: r.stdout }
  assertOnlyOmpProbe(toolsFile)
  assertOmpSawNoHarness(events)
  assertOmpUsedOnlyProbe(events)
  const loggedCalls = s.calls()
  const streamErr = callsStreamMismatch('omp', PROBE, loggedCalls, events)
  if (streamErr?.kind === 'tampered') throw new IsolationError(streamErr.message)
  if (streamErr?.kind === 'incomplete')
    return { reply: '', calls: loggedCalls, error: streamErr.message, model: null, raw: r.stdout }
  if (invalid.length > 0)
    return {
      reply: '',
      calls: loggedCalls,
      error: `omp emitted ${invalid.length} non-JSONL stdout line(s): ${invalid[0]!.slice(0, 200)}`,
      model: null,
      raw: r.stdout,
    }
  // Like the Claude run, the reply is every assistant message's text, since the text after a tool call is not the whole reply.
  const reply = events
    .filter(e => e.type === 'message_end' && e.message?.role === 'assistant')
    .flatMap(e => e.message.content as { type: string; text?: string }[])
    .filter(b => b.type === 'text')
    .map(b => b.text)
    .join('\n')
  const end = events.findLast(e => e.type === 'agent_end')
  const lastAssistant = end?.messages?.findLast((m: { role: string }) => m.role === 'assistant')
  const failed =
    r.code !== 0 || !end || lastAssistant?.stopReason === 'error' || lastAssistant?.stopReason === 'aborted'
  // omp runs the nearest model its catalog has when it lacks the one named, and says so only in each message.
  const models = events
    .filter(e => e.type === 'message_end' && e.message?.role === 'assistant')
    .map(e => e.message.model as string)
  const otherModel = models.find(m => m !== opts.model.split('/').at(-1))
  const hostErrorText = failed ? String(lastAssistant?.errorMessage || r.stderr) : ''
  const error = failed
    ? `omp ${r.code === -1 ? 'timed out or was killed' : `exited ${r.code}`}${end ? '' : ' without agent_end'}: ${hostErrorText.slice(0, 300)}`
    : otherModel !== undefined
      ? `omp ran ${otherModel}, not ${opts.model}`
      : null

  return {
    reply,
    calls: loggedCalls,
    error,
    ...(failed && isAuthOrQuotaError(hostErrorText) ? { isOutage: true } : {}),
    model: models[0] ?? null,
    raw: r.stdout,
  }
}

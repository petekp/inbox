import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const CLAUDE_MODEL = 'sonnet'

export type Answer = {
  text: string | null
  model: string | null
  outputTokens: number | null
  /** Input tokens the call read, cached ones included, and how many of them came from the cache. Codex and agy report none. */
  inputTokens?: number | null
  cachedTokens?: number | null
  /** What the call cost in US dollars, from the CLI's `total_cost_usd`. */
  costUsd?: number | null
}

const INBOX_MODEL_EFFORT = 'low'

/**
 * Settings that bring the request of `claude -p` closer to the mod's inbox-model call (`askInboxModel` in
 * `hooks/mod/mod-host.ts`). A capture of the mod's call on CLI 2.1.353 shows `max_tokens` 3648 for the 1,600 it asks,
 * no `thinking` field and no environment message. `claude -p` alone sends adaptive thinking, 128,000 tokens and an
 * environment message. The request still differs by an identity line, streaming, an empty tool list and a cache mark
 * on the user message.
 */
const INBOX_MODEL_ENV: Record<string, string> = {
  CLAUDE_CODE_DISABLE_THINKING: '1',
  CLAUDE_CODE_MAX_OUTPUT_TOKENS: '3648',
  CLAUDE_CODE_DISABLE_ENVIRONMENT_INFO: '1',
  CLAUDE_CODE_DISABLE_CURRENT_DATE: '1',
  CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1',
}

/** Variables that change the request of any call when the runner's own shell sets them. */
const INHERITED_REQUEST_ENV = ['CLAUDE_CODE_EFFORT_LEVEL', 'CLAUDE_CODE_EXTRA_BODY', 'ANTHROPIC_BETAS']

/**
 * `model` through `claude -p` with the CLI's own request, at `effort`, for a call that does not stand in for the
 * mod's, such as the judge. It runs with no settings or MCP servers, so neither the runner's own CLAUDE.md nor its
 * account's connectors reach it.
 */
export function claude(prompt: string, system: string, model: string, effort: string): Promise<Answer> {
  return ask(prompt, system, model, effort, {})
}

/**
 * Sonnet, or `model`, at low effort with `INBOX_MODEL_ENV`'s settings. The ledger and Status calls that stand in for
 * the mod use it.
 */
export function claudeAsInboxModel(prompt: string, system: string, model = CLAUDE_MODEL): Promise<Answer> {
  return ask(prompt, system, model, INBOX_MODEL_EFFORT, INBOX_MODEL_ENV)
}

function ask(prompt: string, system: string, model: string, effort: string, request: Record<string, string>) {
  const cwd = mkdtempSync(join(tmpdir(), 'inbox-eval-claude-'))
  const env = { ...process.env }
  for (const name of [...Object.keys(INBOX_MODEL_ENV), ...INHERITED_REQUEST_ENV]) delete env[name]
  Object.assign(env, request)

  return new Promise<Answer>(resolve => {
    const child = execFile(
      'claude',
      [
        '-p',
        '--no-session-persistence',
        '--model',
        model,
        '--effort',
        effort,
        '--strict-mcp-config',
        '--setting-sources',
        '',
        '--tools',
        '',
        '--output-format',
        'json',
        '--system-prompt',
        system,
      ],
      { maxBuffer: 1 << 22, timeout: 300_000, cwd, env },
      (err, out) => {
        if (err) return resolve({ text: null, model: null, outputTokens: null })
        try {
          const parsed: unknown = JSON.parse(out)
          const events = (Array.isArray(parsed) ? parsed : [parsed]) as Record<string, any>[]
          const result = events.find(e => e.type === 'result')
          const model = events.find(e => e.type === 'system' && e.subtype === 'init')?.model ?? null
          const usage = result?.usage
          const outputTokens = usage?.output_tokens ?? null
          const cachedTokens = usage ? (usage.cache_read_input_tokens ?? 0) : null
          const inputTokens = usage
            ? (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (cachedTokens ?? 0)
            : null
          resolve({
            text: result && !result.is_error ? String(result.result) : null,
            model,
            outputTokens,
            inputTokens,
            cachedTokens,
            costUsd: typeof result?.total_cost_usd === 'number' ? result.total_cost_usd : null,
          })
        } catch {
          resolve({ text: null, model: null, outputTokens: null })
        }
      },
    )
    child.stdin?.end(prompt)
  }).finally(() => rmSync(cwd, { recursive: true, force: true }))
}

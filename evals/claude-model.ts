import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const CLAUDE_MODEL = 'sonnet'

/** The `max_tokens` that a capture of the mod's inbox-model call shows on CLI 2.1.353, for the 1,600 the mod asks. */
export const INBOX_MODEL_MAX_TOKENS = 3648

export type Answer = {
  text: string | null
  /** The model or models that answered, from the CLI's `modelUsage`. */
  model: string | null
  outputTokens: number | null
  /** The output tokens the model spent thinking, from the CLI's usage. Codex and agy report none. */
  thinkingTokens?: number | null
  /** Input tokens the call read, cached ones included, and how many of them came from the cache. Codex and agy report none. */
  inputTokens?: number | null
  cachedTokens?: number | null
  /** What the call cost in US dollars, from the CLI's `total_cost_usd`. */
  costUsd?: number | null
  /** Why `text` is null, when the call can say. */
  error?: string | null
  /** The reply ran into the call's output-token cap. The mod applies such a reply and `claude -p` returns none, so asking again fails the same way. */
  isCut?: boolean
}

const INBOX_MODEL_EFFORT = 'low'
const MESSAGE_MAX = 300

/**
 * Settings that bring the request of `claude -p` closer to the mod's inbox-model call (`askInboxModel` in
 * `hooks/mod/mod-host.ts`). A capture of the mod's call shows `max_tokens` 3648 for the 1,600 it asks, no `thinking`
 * field and no environment message. `claude -p` alone sends adaptive thinking, 128,000 tokens and an environment
 * message. The request still differs by an identity line, streaming, an empty tool list, a cache mark on the user
 * message, `cc_entrypoint=sdk-cli` where the mod sends `cli`, and 3 of the mod's 5 betas: it lacks `context-management`
 * and `redact-thinking`.
 */
const INBOX_MODEL_ENV: Record<string, string> = {
  CLAUDE_CODE_DISABLE_THINKING: '1',
  CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(INBOX_MODEL_MAX_TOKENS),
  CLAUDE_CODE_DISABLE_ENVIRONMENT_INFO: '1',
  CLAUDE_CODE_DISABLE_CURRENT_DATE: '1',
  CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1',
}

const INBOX_MODEL_ENV_THINKING = Object.fromEntries(
  Object.entries(INBOX_MODEL_ENV).filter(([name]) => name !== 'CLAUDE_CODE_DISABLE_THINKING'),
)

/** The settings of the stand-in's request, for a results file to state. */
export const INBOX_MODEL_SETTINGS = {
  effort: INBOX_MODEL_EFFORT,
  maxTokens: INBOX_MODEL_MAX_TOKENS,
  env: INBOX_MODEL_ENV,
}

/**
 * The only variables of the runner's own that reach the CLI: its path, home, sign-in, API address, certificates and
 * proxies. No other variable does, so `CLAUDE_CODE_EFFORT_LEVEL`, `CLAUDE_CODE_EXTRA_BODY` or `ANTHROPIC_BETAS` set in
 * the runner's shell cannot change the request, as each does when the CLI inherits it. A runner that signs in another
 * way needs its variables added.
 */
const PASSED_ENV = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'TMPDIR',
  'TERM',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'CLAUDE_CONFIG_DIR',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'SSL_CERT_FILE',
  'NODE_EXTRA_CA_CERTS',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'no_proxy',
]

type Environment = Record<string, string | undefined>
type CallOptions = {
  /** Where the CLI's variables come from: the runner's own unless a check gives it another. */
  source?: Environment
  /** Stops the call and its CLI process. */
  signal?: AbortSignal
}

/**
 * `model` through `claude -p` with the CLI's own request, at `effort`, for a call that does not stand in for the
 * mod's, such as the judge. It runs with no settings or MCP servers, and a CLAUDE.md in the runner's config or home
 * folder did not reach its request.
 */
export function claude(
  prompt: string,
  system: string,
  model: string,
  effort: string,
  options: CallOptions = {},
): Promise<Answer> {
  return ask(prompt, system, model, effort, {}, options)
}

/**
 * Sonnet, or `model`, at low effort with `INBOX_MODEL_ENV`'s settings. The ledger and Status calls that stand in for
 * the mod use it. `isThinking` keeps the adaptive thinking `claude -p` sends, at the same effort, in place of the mod's
 * request, which has none. It stands in for the mod's call with `thinking: true`.
 */
export function claudeAsInboxModel(
  prompt: string,
  system: string,
  model = CLAUDE_MODEL,
  { isThinking = false, ...options }: CallOptions & { isThinking?: boolean } = {},
): Promise<Answer> {
  const request = isThinking ? INBOX_MODEL_ENV_THINKING : INBOX_MODEL_ENV

  return ask(prompt, system, model, INBOX_MODEL_EFFORT, request, options)
}

function ask(
  prompt: string,
  system: string,
  model: string,
  effort: string,
  request: Record<string, string>,
  { source = process.env, signal }: CallOptions,
) {
  const cwd = mkdtempSync(join(tmpdir(), 'inbox-eval-claude-'))
  const passed = PASSED_ENV.flatMap((name): [string, string][] => {
    const value = source[name]

    return value === undefined ? [] : [[name, value]]
  })
  const env = { ...Object.fromEntries(passed), ...request }
  const hasCap = 'CLAUDE_CODE_MAX_OUTPUT_TOKENS' in request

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
      { maxBuffer: 1 << 22, timeout: 300_000, cwd, env, signal },
      (err, out, stderr) => {
        const failed: Answer = { text: null, model: null, outputTokens: null }
        const exitError = `claude exited ${err?.code ?? 'with no answer'}: ${stderr.trim().slice(0, MESSAGE_MAX)}`
        try {
          const parsed: unknown = JSON.parse(out)
          const events = (Array.isArray(parsed) ? parsed : [parsed]) as Record<string, any>[]
          const result = events.find(e => e.type === 'result')
          const answered = Object.keys(result?.modelUsage ?? {})
          const model = answered.length > 0 ? answered.join(', ') : null
          const usage = result?.usage
          const outputTokens = usage?.output_tokens ?? null
          const thinkingTokens = usage?.output_tokens_details?.thinking_tokens ?? null
          const cachedTokens = usage ? (usage.cache_read_input_tokens ?? 0) : null
          const inputTokens = usage
            ? (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (cachedTokens ?? 0)
            : null
          const costUsd = typeof result?.total_cost_usd === 'number' ? result.total_cost_usd : null
          const turns = typeof result?.num_turns === 'number' ? result.num_turns : 1
          if (hasCap && turns > 1) {
            const cost = costUsd === null ? 'unknown cost' : `$${costUsd.toFixed(3)}`
            const spent = `${outputTokens ?? 'unknown'} output tokens, ${cost}`
            const error = `claude -p made ${turns} requests for one prompt (${spent}), as it does when a reply is cut at the ${INBOX_MODEL_MAX_TOKENS}-token cap. The mod applies a cut reply. claude -p returns none.`

            return resolve({ ...failed, model, outputTokens, costUsd, error, isCut: true })
          }
          const cliError = result?.is_error ? String(result.result).slice(0, MESSAGE_MAX) : null
          if (err) return resolve({ ...failed, error: cliError ?? exitError })
          resolve({
            text: result && cliError === null ? String(result.result) : null,
            model,
            outputTokens,
            thinkingTokens,
            inputTokens,
            cachedTokens,
            costUsd,
            ...(cliError === null ? {} : { error: cliError }),
          })
        } catch {
          resolve({ ...failed, error: exitError })
        }
      },
    )
    child.stdin?.end(prompt)
  }).finally(() => rmSync(cwd, { recursive: true, force: true }))
}

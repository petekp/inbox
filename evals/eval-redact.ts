/** Pure secret redaction for eval receipts, logs, diffs, and errors. */

const SECRET_PATTERNS: [RegExp, string][] = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '[REDACTED]'],
  [/sk-ant-[A-Za-z0-9_-]{12,}/g, '[REDACTED]'],
  [/\bsk-[A-Za-z0-9_-]{20,}/g, '[REDACTED]'],
  [/\bgh[pousr]_[A-Za-z0-9_]{20,}/g, '[REDACTED]'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, '[REDACTED]'],
  [/\bglpat-[A-Za-z0-9_-]{16,}/g, '[REDACTED]'],
  [/\bya29\.[A-Za-z0-9._-]{20,}/g, '[REDACTED]'],
  [/\b1\/\/[A-Za-z0-9._-]{20,}/g, '[REDACTED]'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED]'],
  [/(\bBearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi, '$1[REDACTED]'],
  [/("(?:refresh_token|access_token|id_token|api_key|client_secret|password)"\s*:\s*")[^"]{8,}(")/gi, '$1[REDACTED]$2'],
  [
    /(\b(?:ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|ANTHROPIC_OAUTH_TOKEN|CLAUDE_CODE_OAUTH_TOKEN|OPENAI_API_KEY|GITHUB_TOKEN|GH_TOKEN|GITLAB_TOKEN)\s*[=:]\s*['"]?)[^\s'",;}]+/g,
    '$1[REDACTED]',
  ],
]

/** Replaces known credential, private-key, and token shapes in `text` with `[REDACTED]`. */
export function redactSecrets(text: string): string {
  let out = text
  for (const [pattern, replacement] of SECRET_PATTERNS) out = out.replace(pattern, replacement)

  return out
}

/** Recursively redacts strings inside JSON-like values without mutating the input. */
export function redactValue<T>(value: T): T {
  if (typeof value === 'string') return redactSecrets(value) as T
  if (Array.isArray(value)) return value.map(item => redactValue(item)) as T
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactValue(v)])) as T

  return value
}

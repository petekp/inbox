import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { claude, claudeAsInboxModel, CLAUDE_MODEL, INBOX_MODEL_MAX_TOKENS, INBOX_MODEL_SETTINGS } from './claude-model'

/** The fields of a Messages API request that the stand-in's settings change, read from what the CLI sends. */
type RequestShape = {
  model: string | null
  maxTokens: number | null
  effort: string | null
  hasThinking: boolean
  hasContextManagement: boolean
  isStreamed: boolean
  toolCount: number
  messageCount: number
  /** The text of the first message when it is a user message made only of text, else null. */
  userText: string | null
  systemBlockCount: number
  /** The text of the last system block, which holds `--system-prompt`. */
  systemTail: string | null
  betas: string[]
  entrypoint: string | null
}

/** The model and effort the judge's calls run at. */
type JudgeSettings = { model: string; effort: string }

type RequestShapes = {
  inboxModel: RequestShape | null
  /** The judge's settings and the request the CLI sent at them, or null when no judge's request was asked for. */
  judge: (JudgeSettings & { request: RequestShape | null }) | null
  problems: string[]
}

const INBOX_MARKER = 'REQUEST-SHAPE-INBOX-MODEL'
const CLI_MARKER = 'REQUEST-SHAPE-CLI-OWN'
const PROMPT = 'shape'
const CAPTURE_LIMIT_MS = 90_000

/**
 * What the stand-in sends where it differs from the mod, as `docs/reference/claude-code-mods/costs.md` lists it: 3 of
 * the mod's 5 betas plus `fallback-credit-2026-06-01` (which `claude -p` sends and the mod does not), and the CLI's
 * own two system blocks ahead of `--system-prompt`. The check fails on any other set, so a CLI update that changes
 * either gets that page read again.
 */
const STAND_IN_BETAS = [
  'claude-code-20250219',
  'effort-2025-11-24',
  'fallback-credit-2026-06-01',
  'interleaved-thinking-2025-05-14',
]
const STAND_IN_SYSTEM_BLOCKS = 3

/** How the request was captured, for a results file to state. A subscription sign-in may send other headers or betas. */
const CAPTURED_WITH = 'a throwaway API key, an empty home folder and a local server that answers "ok"'

type Captured = { beta: string; body: Record<string, any> }

function userTextOf(body: Record<string, any>): string | null {
  const first: unknown = Array.isArray(body.messages) ? body.messages[0] : undefined
  if (typeof first !== 'object' || first === null || !('role' in first) || first.role !== 'user') return null
  const content: unknown = 'content' in first ? first.content : undefined
  if (typeof content === 'string') return content
  const isAllText = Array.isArray(content) && content.every(block => block?.type === 'text')

  return isAllText ? content.map(block => String(block.text ?? '')).join('') : null
}

function shapeOf({ beta, body }: Captured): RequestShape {
  const entrypoint: unknown = (() => {
    try {
      return JSON.parse(body.metadata?.user_id ?? '{}').cc_entrypoint
    } catch {
      return null
    }
  })()
  const system: unknown[] = Array.isArray(body.system) ? body.system : []
  const tail: any = system[system.length - 1]

  return {
    model: typeof body.model === 'string' ? body.model : null,
    maxTokens: typeof body.max_tokens === 'number' ? body.max_tokens : null,
    effort: typeof body.output_config?.effort === 'string' ? body.output_config.effort : null,
    hasThinking: body.thinking !== undefined,
    hasContextManagement: body.context_management !== undefined,
    isStreamed: body.stream === true,
    toolCount: Array.isArray(body.tools) ? body.tools.length : 0,
    messageCount: Array.isArray(body.messages) ? body.messages.length : 0,
    userText: userTextOf(body),
    systemBlockCount: system.length,
    systemTail: typeof tail?.text === 'string' ? tail.text : null,
    betas: beta
      .split(',')
      .map(b => b.trim())
      .filter(Boolean)
      .sort(),
    entrypoint: typeof entrypoint === 'string' ? entrypoint : null,
  }
}

const systemText = (body: Record<string, any>) =>
  Array.isArray(body.system) ? body.system.map(b => String(b?.text ?? '')).join('\n') : String(body.system ?? '')

function reply(request: IncomingMessage, response: ServerResponse, captured: Captured[]) {
  const chunks: Buffer[] = []
  request.on('data', chunk => chunks.push(chunk))
  request.on('end', () => {
    const body: Record<string, any> = (() => {
      try {
        return JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        return {}
      }
    })()
    captured.push({ beta: String(request.headers['anthropic-beta'] ?? ''), body })
    const send = (event: string, data: object) => response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    const message = {
      id: 'msg_shape',
      type: 'message',
      role: 'assistant',
      model: String(body.model ?? ''),
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    }
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'close' })
    send('message_start', { type: 'message_start', message })
    send('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
    send('content_block_delta', {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text: 'ok' },
    })
    send('content_block_stop', { type: 'content_block_stop', index: 0 })
    send('message_delta', {
      type: 'message_delta',
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      usage: { output_tokens: 1 },
    })
    send('message_stop', { type: 'message_stop' })
    response.end()
  })
}

function problemsOf(shape: RequestShape | null, whyMissing: string): string[] {
  if (shape === null) return [`the CLI sent no request for the stand-in call (${whyMissing})`]
  const problems: string[] = []
  if (shape.maxTokens !== INBOX_MODEL_MAX_TOKENS)
    problems.push(`max_tokens is ${shape.maxTokens}, not the mod's ${INBOX_MODEL_MAX_TOKENS}`)
  if (shape.hasThinking) problems.push('the request has a thinking field, which the mod does not send')
  if (shape.hasContextManagement) problems.push('the request has context_management, which the mod does not send')
  if (shape.effort !== 'low') problems.push(`the effort is ${shape.effort}, not low`)
  if (shape.messageCount !== 1) problems.push(`the request has ${shape.messageCount} messages, not the mod's 1`)
  if (shape.userText !== PROMPT) problems.push('the first message is not a user message that holds only the prompt')
  if (shape.systemBlockCount !== STAND_IN_SYSTEM_BLOCKS)
    problems.push(`the request has ${shape.systemBlockCount} system blocks, not the expected ${STAND_IN_SYSTEM_BLOCKS}`)
  if (shape.systemTail !== INBOX_MARKER) problems.push('the last system block is not the --system-prompt text')
  if (shape.betas.join(',') !== STAND_IN_BETAS.join(','))
    problems.push(`the betas are ${shape.betas.join(', ')}, not the expected ${STAND_IN_BETAS.join(', ')}`)

  return problems
}

/**
 * Sends the stand-in's call, and the CLI's own call at the judge's model and effort when `judge` is given, to a local
 * server that answers "ok", and reads the first request of each. No model is reached. A problem means a CLI update
 * ignores a setting `INBOX_MODEL_ENV` relies on, or changes what the stand-in sends beyond it. The server is reached
 * with a throwaway API key and an empty home, so the runner's sign-in is not used. Each CLI process stops when the
 * check ends or passes `CAPTURE_LIMIT_MS`.
 */
export async function requestShapes(judge: JudgeSettings | null): Promise<RequestShapes> {
  const home = mkdtempSync(join(tmpdir(), 'inbox-eval-shape-'))
  const captured: Captured[] = []
  const server: Server = createServer((request, response) => reply(request, response, captured))
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), CAPTURE_LIMIT_MS)
  try {
    const listenError = await new Promise<string | null>(resolve => {
      server.once('error', error => resolve(error.message))
      server.listen(0, '127.0.0.1', () => resolve(null))
    })
    const address = server.address()
    const port = typeof address === 'object' && address !== null ? address.port : null
    if (listenError !== null || port === null) {
      const why = listenError ?? 'it has no port'

      return {
        inboxModel: null,
        judge: judge === null ? null : { ...judge, request: null },
        problems: [`the local server for the request check did not start: ${why}`],
      }
    }
    const source = {
      PATH: process.env.PATH,
      TERM: process.env.TERM,
      HOME: home,
      ANTHROPIC_API_KEY: 'sk-ant-shape-check',
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`,
    }
    const options = { source, signal: controller.signal }
    const [inboxAnswer] = await Promise.all([
      claudeAsInboxModel(PROMPT, INBOX_MARKER, CLAUDE_MODEL, options),
      ...(judge === null ? [] : [claude(PROMPT, CLI_MARKER, judge.model, judge.effort, options)]),
    ])
    const firstOf = (marker: string) => captured.find(c => systemText(c.body).includes(marker))
    const inbox = firstOf(INBOX_MARKER)
    const own = firstOf(CLI_MARKER)
    const inboxModel = inbox === undefined ? null : shapeOf(inbox)
    const whyMissing = inboxAnswer.error ?? 'it answered without reaching the server'

    return {
      inboxModel,
      judge: judge === null ? null : { ...judge, request: own === undefined ? null : shapeOf(own) },
      problems: problemsOf(inboxModel, whyMissing),
    }
  } finally {
    clearTimeout(timer)
    controller.abort()
    server.close()
    server.closeAllConnections()
    rmSync(home, { recursive: true, force: true })
  }
}

/**
 * What a results file states about the Claude calls it ran: the stand-in's settings and request when `isStandIn`, the
 * judge's model, effort and the request captured at them when `shapes` holds one, and how the requests were captured.
 * Null when no request was captured.
 */
export function claudeCallRecord(shapes: RequestShapes | null, isStandIn: boolean) {
  if (shapes === null) return null

  return {
    capturedWith: CAPTURED_WITH,
    standIn: isStandIn ? { ...INBOX_MODEL_SETTINGS, request: shapes.inboxModel } : null,
    judge: shapes.judge,
  }
}

export const shapeLine = (shapes: RequestShapes) =>
  shapes.problems.length === 0
    ? `request shape passed: claude stand-in sends max_tokens ${shapes.inboxModel?.maxTokens}, effort ${shapes.inboxModel?.effort}, no thinking field`
    : `request shape failed: ${shapes.problems.join('; ')}`

import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { claude, claudeAsInboxModel, CLAUDE_MODEL } from './claude-model'
import { INBOX_MODEL_MAX_TOKENS } from './inbox-model-cap'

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
  systemBlockCount: number
  betas: string[]
  entrypoint: string | null
}

type RequestShapes = { inboxModel: RequestShape | null; cliOwn: RequestShape | null; problems: string[] }

const INBOX_MARKER = 'REQUEST-SHAPE-INBOX-MODEL'
const CLI_MARKER = 'REQUEST-SHAPE-CLI-OWN'
const CAPTURE_LIMIT_MS = 90_000

type Captured = { beta: string; body: Record<string, any> }

function shapeOf({ beta, body }: Captured): RequestShape {
  const entrypoint: unknown = (() => {
    try {
      return JSON.parse(body.metadata?.user_id ?? '{}').cc_entrypoint
    } catch {
      return null
    }
  })()

  return {
    model: typeof body.model === 'string' ? body.model : null,
    maxTokens: typeof body.max_tokens === 'number' ? body.max_tokens : null,
    effort: typeof body.output_config?.effort === 'string' ? body.output_config.effort : null,
    hasThinking: body.thinking !== undefined,
    hasContextManagement: body.context_management !== undefined,
    isStreamed: body.stream === true,
    toolCount: Array.isArray(body.tools) ? body.tools.length : 0,
    messageCount: Array.isArray(body.messages) ? body.messages.length : 0,
    systemBlockCount: Array.isArray(body.system) ? body.system.length : 0,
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

function problemsOf(shape: RequestShape | null): string[] {
  if (shape === null) return ['the CLI sent no request for the stand-in call']
  const problems: string[] = []
  if (shape.maxTokens !== INBOX_MODEL_MAX_TOKENS)
    problems.push(`max_tokens is ${shape.maxTokens}, not the mod's ${INBOX_MODEL_MAX_TOKENS}`)
  if (shape.hasThinking) problems.push('the request has a thinking field, which the mod does not send')
  if (shape.hasContextManagement) problems.push('the request has context_management, which the mod does not send')
  if (shape.effort !== 'low') problems.push(`the effort is ${shape.effort}, not low`)
  if (shape.messageCount !== 1) problems.push(`the request has ${shape.messageCount} messages, not the mod's 1`)

  return problems
}

/**
 * Sends the stand-in's call and the CLI's own call to a local server that answers "ok", and reads the first request of
 * each. No model is reached. A problem means a CLI update ignores a setting `INBOX_MODEL_ENV` relies on. The server is
 * reached with a throwaway API key and an empty home, so the runner's sign-in is not used.
 */
export async function requestShapes(): Promise<RequestShapes> {
  const home = mkdtempSync(join(tmpdir(), 'inbox-eval-shape-'))
  const captured: Captured[] = []
  const server: Server = createServer((request, response) => reply(request, response, captured))
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    const port = typeof address === 'object' && address !== null ? address.port : null
    if (port === null) return { inboxModel: null, cliOwn: null, problems: ['the local server has no port'] }
    const source = {
      PATH: process.env.PATH,
      TERM: process.env.TERM,
      HOME: home,
      ANTHROPIC_API_KEY: 'sk-ant-shape-check',
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`,
    }
    const limit = new Promise<null>(resolve => setTimeout(() => resolve(null), CAPTURE_LIMIT_MS).unref())
    await Promise.race([
      Promise.all([
        claudeAsInboxModel('shape', INBOX_MARKER, CLAUDE_MODEL, source),
        claude('shape', CLI_MARKER, CLAUDE_MODEL, 'high', source),
      ]),
      limit,
    ])
    const firstOf = (marker: string) => captured.find(c => systemText(c.body).includes(marker))
    const inbox = firstOf(INBOX_MARKER)
    const own = firstOf(CLI_MARKER)
    const inboxModel = inbox === undefined ? null : shapeOf(inbox)

    return { inboxModel, cliOwn: own === undefined ? null : shapeOf(own), problems: problemsOf(inboxModel) }
  } finally {
    server.close()
    server.closeAllConnections()
    rmSync(home, { recursive: true, force: true })
  }
}

export const shapeLine = (shapes: RequestShapes) =>
  shapes.problems.length === 0
    ? `request shape passed: claude stand-in sends max_tokens ${shapes.inboxModel?.maxTokens}, effort ${shapes.inboxModel?.effort}, no thinking field`
    : `request shape failed: ${shapes.problems.join('; ')}`

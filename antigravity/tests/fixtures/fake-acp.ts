import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, readdirSync, readlinkSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const mode = process.env.FAKE_ACP_MODE ?? 'answer'
const log = (entry: unknown) => {
  if (process.env.FAKE_ACP_LOG) appendFileSync(process.env.FAKE_ACP_LOG, `${JSON.stringify(entry)}\n`)
}
const send = (m: Record<string, unknown>) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`)
const chunk = (text: string) =>
  send({
    method: 'session/update',
    params: {
      sessionId: 'fake-session',
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } },
    },
  })

const argv = process.argv.slice(2)
const geminiDir = argv[argv.indexOf('--gemini-dir') + 1] ?? ''
const cli = join(geminiDir, 'antigravity-cli')

log({
  argv,
  osc: process.env.AGY_CLI_OSC7501 ?? null,
  terminal: process.env.HC_TERMINAL_ID ?? null,
  folder: {
    config: readdirSync(join(geminiDir, 'config')),
    data: readdirSync(cli),
    signIn: readlinkSync(join(cli, 'antigravity-oauth-token')),
    mode: (statSync(geminiDir).mode & 0o777).toString(8),
  },
})

if (mode === 'leaves-helper') {
  const helper = spawn('sleep', ['60'], { stdio: ['ignore', 'inherit', 'inherit'] })
  process.send?.({ helper: helper.pid })
}

if (mode === 'ignores-sigterm') process.on('SIGTERM', () => process.send?.('ignored'))

let promptId: unknown = null
/** What a new agy session runs on: agy 1.5.31 leaves `thought_level` at `high` after the model is set. */
const settings: Record<string, string> = { model: 'gemini-4-neon', thought_level: 'high' }
let buffer = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (data: string) => {
  buffer += data
  for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
    const m = JSON.parse(buffer.slice(0, at))
    buffer = buffer.slice(at + 1)
    log(m)
    if (m.id === 'perm-1') {
      chunk('NEW: decide | 1 | Use Node or Python? ')
      chunk('| Node / Python | Node')
      send({ id: promptId, result: { stopReason: 'end_turn', usage: {} } })
      continue
    }
    switch (m.method) {
      case 'initialize':
        send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: {} } })
        break
      case 'session/new': {
        mkdirSync(join(cli, 'log'), { recursive: true })
        writeFileSync(join(cli, 'log', `acp-server-20261210-${process.pid}.log`), 'session fake-session\n')
        if (mode === 'sign-in') {
          send({ id: m.id, error: { code: -32000, message: 'Authentication required' } })
          break
        }
        mkdirSync(join(cli, 'brain', 'fake-session'), { recursive: true })
        mkdirSync(join(cli, 'conversations'), { recursive: true })
        writeFileSync(join(cli, 'conversations', 'fake-session.db'), '')
        mkdirSync(join(cli, 'annotations'), { recursive: true })
        writeFileSync(join(cli, 'annotations', 'fake-session.pbtxt'), 'title:"Choosing a license"')
        writeFileSync(join(cli, 'conversation_summaries.db'), '')
        send({ id: m.id, result: { sessionId: 'fake-session', models: {} } })
        break
      }
      case 'session/set_config_option':
        if (mode === 'refuses-thought-level' && m.params.configId === 'thought_level') {
          send({ id: m.id, error: { code: -32602, message: 'Invalid value for thought_level' } })
          break
        }
        settings[m.params.configId] = m.params.value
        send({
          id: m.id,
          result: {
            configOptions: Object.entries(settings).map(([id, currentValue]) => ({ id, type: 'select', currentValue })),
          },
        })
        break
      case 'session/prompt':
        promptId = m.id
        if (mode === 'hang' || mode === 'ignores-sigterm') process.send?.('waiting')
        if (mode === 'answer' || mode === 'refuses-thought-level' || mode === 'leaves-helper')
          send({
            id: 'perm-1',
            method: 'session/request_permission',
            params: {
              options: [
                { optionId: 'allow', kind: 'allow_once', name: 'Allow' },
                { optionId: 'reject', kind: 'reject_once', name: 'Reject' },
              ],
            },
          })
        else if (mode === 'error') send({ id: m.id, error: { code: -32603, message: 'model overloaded' } })
        else if (mode === 'empty') send({ id: m.id, result: { stopReason: 'end_turn' } })
        else if (mode === 'crash') {
          process.stderr.write('panic: lost the model connection\n')
          process.exit(3)
        }
        break
    }
  }
})
process.stdin.on('end', () => {
  if (mode !== 'ignores-sigterm') process.exit(0)
})
